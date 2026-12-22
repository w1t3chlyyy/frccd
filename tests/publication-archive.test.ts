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
 const r=spawnSync('python3',['-c',script],{input:JSON.stringify(files),maxBuffer:4*1024*1024}); if(r.status!==0) throw new Error(String(r.stderr)); return r.stdout;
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
