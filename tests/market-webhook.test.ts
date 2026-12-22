import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

test('market webhook retries provider failures and refuses mismatched invoices', async()=>{
 process.env.SUPABASE_URL='';process.env.SUPABASE_SERVICE_ROLE_KEY='';process.env.CRYPTOBOT_API_TOKEN='test-token';
 const {insertPayment,findPaymentByProviderId}=await import('../server/db.ts');
 const {handleCryptoBotWebhook}=await import('../server/payments.ts');
 const payment={id:'test-payment',userId:'test-user',planId:'market_topup_300',amountRub:300,status:'pending' as const,provider:'cryptobot',providerId:'987',createdAt:new Date().toISOString(),paidAt:null};
 await insertPayment(payment);
 const body={update_type:'invoice_paid',payload:{invoice_id:987}};const raw=Buffer.from(JSON.stringify(body));
 const secret=crypto.createHash('sha256').update('test-token').digest();
 const signature=crypto.createHmac('sha256',secret).update(raw).digest('hex');
 const invoice={invoice_id:987,status:'paid',payload:payment.id,currency_type:'fiat',fiat:'RUB',amount:'300.00'};
 const original=globalThis.fetch;
 try {
  globalThis.fetch=(async()=>new Response('',{status:503})) as typeof fetch;
  await assert.rejects(()=>handleCryptoBotWebhook(body,raw,signature),/verification unavailable/);
  globalThis.fetch=(async()=>Response.json({ok:true,result:{items:[]}})) as typeof fetch;
  await assert.rejects(()=>handleCryptoBotWebhook(body,raw,signature),/verification missing/);
  globalThis.fetch=(async()=>Response.json({ok:true,result:{items:[{...invoice,amount:'299.99'}]}})) as typeof fetch;
  const reviews:any[]=[];
  await handleCryptoBotWebhook(body,raw,signature,async (...args)=>{reviews.push(args)});
  assert.deepEqual(reviews,[[payment.id,'cryptobot','invoice_mismatch']]);
  globalThis.fetch=(async()=>Response.json({ok:true,result:{items:[{...invoice,payload:'wrong'}]}})) as typeof fetch;
  await handleCryptoBotWebhook(body,raw,signature,async (...args)=>{reviews.push(args)});
  assert.deepEqual(reviews.at(-1),[payment.id,'cryptobot','invoice_mismatch']);
  assert.equal(reviews.length,2);
  assert.equal((await findPaymentByProviderId('987'))?.status,'pending');
  globalThis.fetch=(async()=>Response.json({ok:true,result:{items:[invoice]}})) as typeof fetch;
  await assert.rejects(()=>handleCryptoBotWebhook(body,raw,signature),/market storage unavailable/);
  await handleCryptoBotWebhook(body,raw,'invalid signature');
 } finally {globalThis.fetch=original}
});
