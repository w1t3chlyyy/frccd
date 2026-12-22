import test from 'node:test';
import assert from 'node:assert/strict';
import {isMarketTopupAmount,parseRubles} from '../shared/marketTopup.ts';

test('minimum top-up is 300 rubles for integer and fractional payments',()=>{
 for(const amount of [0,1,29900,29999,NaN,Infinity,100000001,-1,30000.1]) assert.equal(isMarketTopupAmount(amount),false);
 for(const amount of [30000,30001,100000000]) assert.equal(isMarketTopupAmount(amount),true);
 for(const amount of ['0','299','299,99','-300','300.001','abc','1000001']) assert.equal(parseRubles(amount),null);
 assert.equal(parseRubles('300'),30000);assert.equal(parseRubles('300,50'),30050);assert.equal(parseRubles('1000000'),100000000);
});

test('payment API rejects low top-ups before creating an invoice', async()=>{
 process.env.ADMIN_TG_ID='123456789';
 const {createPayment}=await import('../server/payments.ts');
 const user={id:'test-owner',tgId:123456789} as any;
 for(const method of ['cryptobot','xrocket'] as const) for(const amount of [1,299]) {
   await assert.rejects(()=>createPayment(user,`market_topup_${amount}`,method),(e:any)=>e.status===400 && /300/.test(e.message));
 }
});
