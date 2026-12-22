import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import tls from 'node:tls';
import {createClamdScanner} from '../server/clamdScanner.ts';

test('scanner validates TLS and rejects threats, incomplete results and connection errors',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fracs-scanner-'));
 try {
  const key=join(dir,'key.pem'),cert=join(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'],{stdio:'ignore'});
  const ca=readFileSync(cert,'utf8');let verdict='stream: OK\0';const chunks:Buffer[]=[];
  const server=tls.createServer({key:readFileSync(key),cert:ca},socket=>{
   let input=Buffer.alloc(0);
   socket.on('data',chunk=>{input=Buffer.concat([input,chunk]);if(input.length>=14){const length=input.readUInt32BE(10);if(input.length>=18+length){chunks.push(input.subarray(14,14+length));socket.end(verdict)}}});
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const address=server.address();assert.ok(address&&typeof address==='object');
  const make=(serverName='localhost')=>createClamdScanner({host:'127.0.0.1',port:address.port,serverName,ca});
  try {
   await make().scan('ok.txt',Buffer.from('hello'),new AbortController().signal);assert.equal(chunks[0].toString(),'hello');
   verdict='stream: Test-Signature FOUND\0';await assert.rejects(()=>make().scan('bad.txt',Buffer.from('x'),new AbortController().signal));
   verdict='stream: size limit ERROR\0';await assert.rejects(()=>make().scan('error.txt',Buffer.from('x'),new AbortController().signal));
   verdict='stream: OK';await assert.rejects(()=>make().scan('incomplete.txt',Buffer.from('x'),new AbortController().signal));
   await assert.rejects(()=>make('wrong.example').scan('x',Buffer.from('x'),new AbortController().signal));
   const controller=new AbortController();controller.abort();await assert.rejects(()=>make().scan('x',Buffer.from('x'),controller.signal));
  }finally{await new Promise<void>(r=>server.close(()=>r()))}
 }finally{rmSync(dir,{recursive:true,force:true})}
});
