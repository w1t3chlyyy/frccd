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
