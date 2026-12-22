import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createBetaKey,hashBetaKey,parseBetaKey,betaRequestError,createPrivateGateway} from '../server/marketGateway.ts';
const models=[{id:'openai/test',title:'Test',averageRub:1,lessThan:false,vision:false}];

test('keys are random, parsed strictly and stored as hashes',()=>{
 const a=createBetaKey(),b=createBetaKey();assert.notEqual(a,b);assert.equal(parseBetaKey(`Bearer ${a}`),a);assert.equal(parseBetaKey(`Bearer ${a} `),null);assert.equal(parseBetaKey('Bearer wrong'),null);assert.match(hashBetaKey(a),/^[a-f0-9]{64}$/);
});
test('test request caps cost-amplifying parameters',()=>{
 const b={model:'openai/test',messages:[{role:'user',content:'test'}]};assert.equal(betaRequestError(b,models),null);
 for(const patch of [{n:2},{best_of:2},{max_tokens:16385},{max_output_tokens:9999},{max_tokens:5,max_completion_tokens:5},{model:'fake'},{messages:[]},{messages:[{role:'user',content:'x'.repeat(100001)}]}])assert.ok(betaRequestError({...b,...patch},models));
});
test('owner-only gateway forwards limited requests, tracks results and hides upstream errors',async()=>{
 const key=createBetaKey(), keyHash=hashBetaKey(key);let seen:any, allow=true, status='ok'; const completed:any[]=[];
 const app=express();app.use(express.json());app.use('/v1',createPrivateGateway({
  authorize:async hash=>hash===keyHash?{userId:'owner',keyId:'one'}:null,models:async()=>models,allowed:async()=>allow,begin:async()=> 'run',finish:async(...args)=>{completed.push(args)},baseUrl:'https://upstream.invalid/v1',upstreamKey:'secret',
  upstreamFetch:(async (_url:any, init:any)=>{seen=JSON.parse(init.body);if(status==='error')return new Response('private provider error',{status:500});if(seen.stream)return new Response('data: {"choices":[],"usage":{"prompt_tokens":2,"completion_tokens":3}}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});return Response.json({id:'result',choices:[],usage:{prompt_tokens:2,completion_tokens:3}})}) as typeof fetch,
 }));
 const server=app.listen(0);await new Promise<void>(resolve=>server.once('listening',resolve));const addr=server.address();assert.ok(addr&&typeof addr==='object');const url=`http://127.0.0.1:${addr.port}/v1`;const headers={Authorization:`Bearer ${key}`,'Content-Type':'application/json'};const body={model:'openai/test',messages:[{role:'user',content:'hello'}]};
 try{
  assert.equal((await fetch(`${url}/models`)).status,401);assert.equal((await fetch(`${url}/models`,{headers:{Authorization:`Bearer ${createBetaKey()}`}})).status,401);
  const list=await fetch(`${url}/models`,{headers});assert.equal(list.status,200);assert.equal((await list.json()).data[0].id,'openai/test');
  const good=await fetch(`${url}/chat/completions`,{method:'POST',headers,body:JSON.stringify(body)});assert.equal(good.status,200);assert.equal(seen.max_tokens,4096);assert.equal(completed.at(-1)[1],'completed');assert.equal(completed.at(-1)[2].prompt_tokens,2);
  const capped=await fetch(`${url}/chat/completions`,{method:'POST',headers,body:JSON.stringify({...body,max_tokens:16384})});assert.equal(capped.status,200);assert.equal(seen.max_tokens,4096);assert.equal(capped.headers.get('X-Fracs-Max-Output-Tokens'),'4096');
  const stream=await fetch(`${url}/chat/completions`,{method:'POST',headers,body:JSON.stringify({...body,stream:true,max_tokens:100})});assert.equal(stream.status,200);assert.match(await stream.text(),/\[DONE\]/);assert.equal(completed.at(-1)[2].completion_tokens,3);
  const bad=await fetch(`${url}/chat/completions`,{method:'POST',headers,body:JSON.stringify({...body,max_tokens:16385})});assert.equal(bad.status,400);
  allow=false;assert.equal((await fetch(`${url}/chat/completions`,{method:'POST',headers,body:JSON.stringify(body)})).status,429);allow=true;status='error';const failed=await fetch(`${url}/chat/completions`,{method:'POST',headers,body:JSON.stringify(body)});assert.equal(failed.status,502);assert.doesNotMatch(await failed.text(),/private provider|secret/);assert.equal(completed.at(-1)[1],'failed');
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
});
