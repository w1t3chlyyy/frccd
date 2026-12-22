import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesCryptoMarketInvoice, matchesXrocketMarketInvoice } from '../server/marketInvoice.ts';

test('wallet credit requires the paid invoice, its ID, payload, currency and exact amount',()=>{
 const expected={invoiceId:'987',paymentId:'payment-1',amountRub:300};
 const invoice={invoice_id:987,status:'paid',payload:'payment-1',currency_type:'fiat',fiat:'RUB',amount:'300.00'};
 assert.equal(matchesCryptoMarketInvoice(invoice,expected),true);
 assert.equal(matchesCryptoMarketInvoice({...invoice,amount:'300'},expected),true);
 for(const patch of [{invoice_id:988},{status:'active'},{payload:'other'},{currency_type:'crypto'},{fiat:'USD'},{amount:'299.99'},{amount:'300.001'},{amount:'3e2'},{amount:300},{amount:''}]) {
   assert.equal(matchesCryptoMarketInvoice({...invoice,...patch},expected),false,JSON.stringify(patch));
 }
});


test('xRocket invoice must match the immutable amount quote',()=>{
 const expected={invoiceId:'inv_1',paymentId:'payment-1',amountMinor:314,mode:'pay' as const};
 const invoice={id:'inv_1',status:'paid',clientInvoiceId:'payment-1',priceCurrency:'USDT',priceAmount:'3.14000000'};
 assert.equal(matchesXrocketMarketInvoice(invoice,expected),true);
 for(const patch of [{id:'wrong'},{status:'active'},{clientInvoiceId:'wrong'},{priceCurrency:'BTC'},{priceAmount:'3.15'},{priceAmount:'3.14000001'},{priceAmount:'3e0'}])assert.equal(matchesXrocketMarketInvoice({...invoice,...patch},expected),false);
 const legacy={id:'inv_1',status:'paid',payload:'payment-1',currency:'USDT',amount:3.14};
 assert.equal(matchesXrocketMarketInvoice(legacy,{...expected,mode:'legacy'}),true);
});
