import { sb, useSupabase } from './db.ts';
export type MarketQuote={mode:'legacy'|'pay';amountMinor:number};
export async function saveMarketQuote(paymentId:string,quote:MarketQuote):Promise<void> {
 if(!useSupabase || !Number.isSafeInteger(quote.amountMinor) || quote.amountMinor<1 || quote.amountMinor>1_000_000_000) throw new Error('payment quote unavailable');
 const r=await sb().from('market_payment_quotes').insert({payment_id:paymentId,provider_mode:quote.mode,currency:'USDT',amount_minor:quote.amountMinor});
 if(r.error)throw new Error('payment quote unavailable');
}
export async function getMarketQuote(paymentId:string):Promise<MarketQuote|null> {
 if(!useSupabase)throw new Error('payment quote unavailable');
 const r=await sb().from('market_payment_quotes').select('provider_mode,currency,amount_minor').eq('payment_id',paymentId).maybeSingle();
 if(r.error)throw new Error('payment quote unavailable');
 const q=r.data;if(!q)return null;
 if(q.currency!=='USDT'||(q.provider_mode!=='pay'&&q.provider_mode!=='legacy')||!Number.isSafeInteger(q.amount_minor)||q.amount_minor<1)return null;
 return {mode:q.provider_mode,amountMinor:q.amount_minor};
}

export async function recordMarketPaymentReview(paymentId:string,provider:'cryptobot'|'xrocket',reason:'invoice_mismatch'|'quote_missing'):Promise<void> {
 if(!useSupabase)throw new Error('payment review unavailable');
 const r=await sb().from('market_payment_reviews').upsert({payment_id:paymentId,provider,reason},{onConflict:'payment_id',ignoreDuplicates:true});
 if(r.error)throw new Error('payment review unavailable');
}
