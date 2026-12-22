/** Check the authoritative Crypto Pay invoice, not the webhook payload.
 * A mismatch must never credit a wallet. Amounts are compared as decimal integers.
 */
export function matchesCryptoMarketInvoice(invoice: any, expected: { invoiceId: string; paymentId: string; amountRub: number }): boolean {
  if (!invoice || invoice.status !== 'paid' || String(invoice.invoice_id ?? '') !== expected.invoiceId ||
      invoice.payload !== expected.paymentId || invoice.currency_type !== 'fiat' || invoice.fiat !== 'RUB' ||
      typeof invoice.amount !== 'string' || !Number.isSafeInteger(expected.amountRub) || expected.amountRub < 1) return false;
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(invoice.amount);
  if (!match) return false;
  const kopecks = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
  return kopecks === BigInt(expected.amountRub) * 100n;
}

/** Compare the immutable quote to an authoritative xRocket invoice. */
export function matchesXrocketMarketInvoice(invoice:any,expected:{invoiceId:string;paymentId:string;mode:'pay'|'legacy';amountMinor:number}):boolean {
 if(!invoice || invoice.status!=='paid' || String(invoice.id??'')!==expected.invoiceId ||
    !Number.isSafeInteger(expected.amountMinor) || expected.amountMinor<1) return false;
 const isPay=expected.mode==='pay';
 if((isPay?invoice.clientInvoiceId:invoice.payload)!==expected.paymentId || (isPay?invoice.priceCurrency:invoice.currency)!=='USDT')return false;
 const amount=isPay?invoice.priceAmount:invoice.amount;
 if(typeof amount!=='string' && (typeof amount!=='number'||!Number.isFinite(amount)))return false;
 const match=/^(\d{1,9})(?:\.(\d{1,8}))?$/.exec(String(amount));if(!match)return false;
 const fraction=(match[2]||'').padEnd(2,'0');if(/[^0]/.test(fraction.slice(2)))return false;
 return BigInt(match[1])*100n+BigInt(fraction.slice(0,2))===BigInt(expected.amountMinor);
}
