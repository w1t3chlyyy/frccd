import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { inspectStaticArchive, inspectScannedArchive, collectScannedArchive, collectStaticArchive } from '../server/publicationArchive.ts';
const html='<!doctype html><html><body><h1>Website</h1></body></html>';
async function archive(files: Record<string,string>) {
 const script = `import sys,json,zipfile,io
b=io.BytesIO()
with zipfile.ZipFile(b,'w',compression=zipfile.ZIP_DEFLATED) as z:
 for k,v in json.load(sys.stdin).items(): z.writestr(k,v)
sys.stdout.buffer.write(b.getvalue())`;
 const r=spawnSync(process.env.PYTHON || 'python3',['-c',script],{input:JSON.stringify(files),maxBuffer:4*1024*1024}); if(r.status!==0) throw new Error(String(r.stderr)); return r.stdout;
}

test('preflight reads a valid multi-file site without publishing it', async()=>{
 const result=await inspectStaticArchive(await archive({'index.html':html,'assets/site.css':'body{}','assets/app.js':'console.log(1)'}));
 assert.equal(result.files,3); assert.ok(result.expandedBytes>html.length);
});
test('rejects non-sites, invalid ZIPs, server code, paths, duplicates, and malformed index',async()=>{
 for(const input of [Buffer.from('not a zip'),await archive({'readme.txt':'hello'}),await archive({'index.html':'plain text not a website plain text'}),await archive({'index.html':html,'server.php':'<?php die();'}),await archive({'index.html':html,'../bad.js':'bad'}),await archive({'index.html':html,'a.js':'1','A.js':'2'}),await archive({'index.html':html,'.env':'secret'})]) await assert.rejects(()=>inspectStaticArchive(input));
});
test('rejects a zip bomb and too many entries',async()=>{
 await assert.rejects(inspectStaticArchive(await archive({'index.html':html,'big.txt':'a'.repeat(300000)}))); 
 const files:Record<string,string>={'index.html':html}; for(let i=0;i<201;i++)files[`f${i}.txt`]='x';
 const bigArchive=await archive(files); await assert.rejects(()=>inspectStaticArchive(bigArchive));
});


test('publication scan gate checks each decompressed file and fails closed',async()=>{
 const zip=await archive({'index.html':html,'assets/site.css':'body{}','assets/app.js':'console.log(1)'});
 const seen:string[]=[];
 const result=await inspectScannedArchive(zip,{scan:async(name,bytes,signal)=>{assert.equal(signal.aborted,false);assert.ok(Buffer.isBuffer(bytes));seen.push(name)}});
 assert.equal(result.files,3);assert.deepEqual(seen,['index.html','assets/site.css','assets/app.js']);
 await assert.rejects(()=>inspectScannedArchive(zip,null as any),/недоступна/);
 await assert.rejects(()=>inspectScannedArchive(zip,{scan:async(name)=>{if(name.endsWith('.js'))throw new Error('blocked')}}),/отклонён/);
 await assert.rejects(()=>inspectScannedArchive(zip,{scan:async()=>{throw new Error('scanner offline')}}),/отклонён/);
});

test('a hung scanner times out and fails closed',async t=>{
 const zip=await archive({'index.html':html});let enteredResolve!:()=>void;let seenSignal:AbortSignal|undefined;
 const entered=new Promise<void>(resolve=>{enteredResolve=resolve});
 t.mock.timers.enable({apis:['setTimeout']});
 const result=inspectScannedArchive(zip,{scan:async(_name,_content,signal)=>{seenSignal=signal;enteredResolve();return new Promise<void>(()=>{})}});
 await entered;t.mock.timers.tick(15_000);
 await assert.rejects(result,/недоступна/);assert.equal(seenSignal?.aborted,true);
});


test('collects complete static files only after every scan succeeds', async()=>{
 const zip=await archive({'index.html':html,'assets/site.css':'body{}','assets/app.js':'console.log(1)'});
 const scanned:string[]=[];
 const result=await collectScannedArchive(zip,{scan:async(name,bytes)=>{scanned.push(name); assert.ok(bytes.length>0)}});
 assert.deepEqual(scanned,['index.html','assets/site.css','assets/app.js']);
 assert.equal(result.report.files,3);
 assert.deepEqual(result.files.map(f=>f.path),scanned);
 assert.equal(result.files[0].content.toString('utf8'),html);
 assert.equal(result.files[1].content.toString('utf8'),'body{}');
 await assert.rejects(()=>collectScannedArchive(zip,{scan:async name=>{if(name.endsWith('.js'))throw new Error('malware')}}),/отклонён/);
 await assert.rejects(()=>collectScannedArchive(zip,null as any),/недоступна/);
});

test('static collect without a scanner keeps every file content for publication', async()=>{
 const zip=await archive({'index.html':html,'assets/site.css':'body{}','assets/app.js':'console.log(1)','README.md':'# site'});
 const result=await collectStaticArchive(zip);
 assert.equal(result.report.files,4);
 assert.deepEqual(result.files.map(f=>f.path),['index.html','assets/site.css','assets/app.js','README.md']);
 assert.equal(result.files[0].content.toString('utf8'),html);
 assert.equal(result.files[1].content.toString('utf8'),'body{}');
 assert.equal(result.files[2].content.toString('utf8'),'console.log(1)');
 assert.equal(result.files[3].content.toString('utf8'),'# site');
 for(const f of result.files) assert.ok(f.content.length>0,`${f.path} must not be empty`);
});

import { preparePublication, decodeArchive } from '../server/preparePublication.ts';

test('prepared site resolves nested exports independently of ZIP order',async()=>{
 const zip=await archive({'project/dist/js/app.js':'ok','project/dist/index.html':'<main>Example</main><script src="/dist/js/App.js?v=2"></script>','project/readme.md':'source'});
 const result=await preparePublication(zip);
 assert.equal(result.report.fixes,1);
 assert.equal(result.report.excluded,1);
 assert.deepEqual(result.files.map(f=>f.path),['js/app.js','index.html']);
 assert.match(result.files[1].content.toString(),/src="\/js\/app.js\?v=2"/);
});
test('AI selects only a listed page, publish repeats its verified transformation',async()=>{
 const zip=await archive({'site/home.html':html,'site/shop.html':html,'site/assets/a.css':'body{}'});
 const result=await preparePublication(zip,{ai:true},async(pages,assets)=>{
   assert.deepEqual(pages,['site/home.html','site/shop.html']);
   assert.deepEqual(assets,['site/assets/a.css']);
   return {entry:1,repair:true};
 });
 assert.equal(result.report.entry,'site/shop.html');
 assert.deepEqual((await preparePublication(zip,{entry:result.report.entry,repair:true})).files,result.files);
 await assert.rejects(preparePublication(zip,{entry:'outside.html'}));
 await assert.rejects(preparePublication(zip,{ai:true},async()=>({entry:5,repair:true})));
});
test('preflight and publishing reject invalid input before billing',async()=>{
 for(const input of ['=', 'AA==AA==','a'.repeat(12),null]) assert.throws(()=>decodeArchive(input,4));
 const cases:Record<string,string>[] = [{'index.html':html,'index.htm':html},{'index.html':html,'a.php':'server'},{'index.html':html,'.env':'secret'},{'index.html':'<div></div><script src="main.tsx"></script>'},{'index.html':'not html'}];
 for(const files of cases)
   await assert.rejects(preparePublication(await archive(files)));
});

test('accepts a project containing a build without publishing development sources',async()=>{
 const result=await preparePublication(await archive({'app/src/App.tsx':'not executable','app/package.json':'{}','app/index.html':'<script src="/src/main.tsx"></script>','app/dist/index.html':'<div id="app"></div><script type="module" src="/old/assets/site.js"></script>','app/dist/assets/site.js':'document.title="Ready"'}));
 assert.deepEqual(result.files.map(f=>f.path),['index.html','assets/site.js']);
 assert.match(result.files[0].content.toString(),/<html>.*src="\/assets\/site.js"/);
});
test('missing local scripts or invalid CRC stop publication',async()=>{
 await assert.rejects(preparePublication(await archive({'index.html':'<main>Test</main><script src="missing.js"></script>'})),/ресурс/);
 const broken=await archive({'index.html':html});
 const central=broken.indexOf(Buffer.from([80,75,1,2]));
 assert.ok(central>=0);
 broken[central+16]^=1;
 await assert.rejects(preparePublication(broken),/Повреждены/);
});
test('external URLs stay untouched, manual homepage overrides default',async()=>{
 const page='<main>Home</main><a href="https://fracs.pro/">Fracs</a>';
 const result=await preparePublication(await archive({'index.html':html,'home.html':page}),{entry:'home.html'});
 assert.equal(result.files.find(f=>f.path==='index.html')?.content.toString(),page);
});

test('the public root cannot include server files',async()=>{
 await assert.rejects(preparePublication(await archive({'index.html':html,'server.js':'backend'})),/серверные/);
});
test('required scanner cannot silently fall back to structural checks',async()=>{
 const old=process.env.FRACS_CLAMD_REQUIRED, host=process.env.FRACS_CLAMD_HOST;
 try {
  delete process.env.FRACS_CLAMD_HOST;
  process.env.FRACS_CLAMD_REQUIRED='true';
  await assert.rejects(preparePublication(await archive({'index.html':html})),/Антивирусная/);
 } finally {
  if(old===undefined) delete process.env.FRACS_CLAMD_REQUIRED; else process.env.FRACS_CLAMD_REQUIRED=old;
  if(host!==undefined) process.env.FRACS_CLAMD_HOST=host;
 }
});
