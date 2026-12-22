import test from 'node:test';
import assert from 'node:assert/strict';
import { needsInvoiceCorrelationRetry } from '../server/paymentCorrelation.ts';
test('only a signed event for a known pending unlinked invoice needs retry',async()=>{
 const id='a51f3e6f-a792-4eca-bfdc-83d73f3e43ba';let lookups=0;
 const lookup=async (candidate:string,provider:'cryptobot'|'xrocket')=>{lookups++;return candidate===id&&provider==='cryptobot'};
 assert.equal(await needsInvoiceCorrelationRetry(id,'cryptobot',lookup),true);
 assert.equal(await needsInvoiceCorrelationRetry(id,'xrocket',lookup),false);
 assert.equal(await needsInvoiceCorrelationRetry('not-a-uuid','cryptobot',lookup),false);
 assert.equal(await needsInvoiceCorrelationRetry(null,'cryptobot',lookup),false);
 assert.equal(lookups,2);
 await assert.rejects(()=>needsInvoiceCorrelationRetry(id,'cryptobot',async()=>{throw new Error('unavailable')}));
});
