import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

test('xRocket paid top-up is verified against quote; retries cannot double-credit',async()=>{
 const id='a51f3e6f-a792-4eca-bfdc-83d73f3e43ba';let status='pending',activations=0,reviews=0;let quotePresent=true;
 const db=http.createServer((req,res)=>{
  const path=req.url||'';req.resume();req.on('end',()=>{
   const send=(data:any)=>{res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data))};
   if(req.method==='GET'&&path.startsWith('/rest/v1/payments'))return send({id,user_id:'00000000-0000-0000-0000-000000000001',plan_id:'market_topup_300',amount_rub:300,status,provider:'xrocket',provider_id:'inv_1',created_at:new Date().toISOString(),paid_at:null});
   if(req.method==='GET'&&path.startsWith('/rest/v1/market_payment_quotes'))return send(quotePresent?{provider_mode:'pay',currency:'USDT',amount_minor:300}:null);
   if(req.method==='POST'&&path.startsWith('/rest/v1/market_payment_reviews')){reviews++;res.writeHead(201,{'content-type':'application/json'}).end('[]');return}
   if(req.method==='POST'&&path.startsWith('/rest/v1/rpc/fracs_market_activate_payment')){activations++;status='succeeded';return send({credited:true})}
   res.writeHead(404,{'content-type':'application/json'}).end('{}');
  });
 });
 await new Promise<void>(r=>db.listen(0,'127.0.0.1',r));const address=db.address();assert.ok(address&&typeof address==='object');
 process.env.SUPABASE_URL=`http://127.0.0.1:${address.port}`;process.env.SUPABASE_SERVICE_ROLE_KEY='test-key';process.env.XROCKET_API_KEY='test-api-key';process.env.XROCKET_WEBHOOK_TOKEN='test-webhook-key';process.env.XROCKET_API_VERSION='pay';
 const body={type:'invoice',data:{invoice:{id:'inv_1',clientInvoiceId:id}}};const raw=Buffer.from(JSON.stringify(body));const timestamp=String(Math.floor(Date.now()/1000));const signature=crypto.createHmac('sha256','test-webhook-key').update(`${timestamp}.${raw.toString('utf8')}`).digest('hex');const headers={signature,timestamp};
 let amount='2.99',providerStatus=200;const original=globalThis.fetch;
 globalThis.fetch=(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.toString():input.url;
  if(url.startsWith('https://pay.api.xrocket.exchange/'))return providerStatus===200?Response.json({id:'inv_1',status:'paid',clientInvoiceId:id,priceCurrency:'USDT',priceAmount:amount}):new Response('',{status:providerStatus});
  return original(input,init);
 }) as typeof fetch;
 try {
  const {handleXRocketWebhook}=await import('../server/payments.ts');
  providerStatus=503;await assert.rejects(()=>handleXRocketWebhook(body,raw,headers),/verification unavailable/);assert.equal(activations,0);
  providerStatus=200;await handleXRocketWebhook(body,raw,headers);assert.equal(reviews,1);assert.equal(activations,0);
  amount='3.00';quotePresent=false;await handleXRocketWebhook(body,raw,headers);assert.equal(reviews,2);assert.equal(activations,0);
  quotePresent=true;await handleXRocketWebhook(body,raw,headers);assert.equal(activations,1);
  await handleXRocketWebhook(body,raw,headers);assert.equal(activations,1);
  await handleXRocketWebhook(body,raw,{signature:'invalid',timestamp});assert.equal(activations,1);
 }finally{globalThis.fetch=original;await new Promise<void>(r=>db.close(()=>r()))}
});
