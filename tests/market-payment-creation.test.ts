import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('xRocket top-up stores its exact quote before invoice creation; failed storage blocks the invoice',async()=>{
 const writes:any[]=[];let failQuote=false,providerCalls=0;
 const db=http.createServer((req,res)=>{
  let body='';req.on('data',c=>body+=c);req.on('end',()=>{
   const path=req.url||'';
   if(req.method==='POST'&&path.startsWith('/rest/v1/payments')){writes.push({table:'payments',body:JSON.parse(body)});res.writeHead(201,{'content-type':'application/json'}).end('[]');return}
   if(req.method==='POST'&&path.startsWith('/rest/v1/market_payment_quotes')){writes.push({table:'quotes',body:JSON.parse(body)});if(failQuote){res.writeHead(500,{'content-type':'application/json'}).end('{"message":"offline"}');return}res.writeHead(201,{'content-type':'application/json'}).end('[]');return}
   if(req.method==='PATCH'&&path.startsWith('/rest/v1/payments')){res.writeHead(204).end();return}
   res.writeHead(404,{'content-type':'application/json'}).end('{}');
  });
 });
 await new Promise<void>(r=>db.listen(0,'127.0.0.1',r));const address=db.address();assert.ok(address&&typeof address==='object');
 process.env.SUPABASE_URL=`http://127.0.0.1:${address.port}`;process.env.SUPABASE_SERVICE_ROLE_KEY='test-key';process.env.ADMIN_TG_ID='123456789';process.env.XROCKET_API_KEY='test-key';process.env.XROCKET_API_VERSION='pay';
 const original=globalThis.fetch;
 globalThis.fetch=(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.toString():input.url;
  if(url.startsWith('https://api.coinbase.com/'))return Response.json({data:{rates:{RUB:'100'}}});
  if(url.startsWith('https://pay.api.xrocket.exchange/')){
   providerCalls++;assert.equal(writes.at(-1)?.table,'quotes');
   const b=JSON.parse(String(init?.body));assert.equal(b.priceAmount,'3.00');assert.equal(b.priceCurrency,'USDT');
   return Response.json({id:'invoice-test',links:{telegramBotLink:'https://t.me/test'}});
  }
  return original(input,init);
 }) as typeof fetch;
 try {
  const {createPayment}=await import('../server/payments.ts');const user={id:'00000000-0000-0000-0000-000000000001',tgId:123456789} as any;
  const payment=await createPayment(user,'market_topup_300','xrocket');
  assert.equal(payment.confirmationUrl,'https://t.me/test');assert.equal(providerCalls,1);
  const quote=writes.find(w=>w.table==='quotes').body;assert.equal(quote.amount_minor,300);assert.equal(quote.currency,'USDT');assert.equal(quote.provider_mode,'pay');assert.equal(quote.payment_id,payment.paymentId);
  failQuote=true;await assert.rejects(()=>createPayment(user,'market_topup_300','xrocket'),/quote unavailable/);assert.equal(providerCalls,1);
 }finally{globalThis.fetch=original;await new Promise<void>(r=>db.close(()=>r()))}
});
