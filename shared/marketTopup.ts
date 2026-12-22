export const MARKET_TOPUP_MIN_KOPECKS = 30_000;
export const MARKET_TOPUP_MAX_KOPECKS = 100_000_000;
export function isMarketTopupAmount(amount: unknown): amount is number {
  return typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= MARKET_TOPUP_MIN_KOPECKS && amount <= MARKET_TOPUP_MAX_KOPECKS;
}
export function parseRubles(value: string): number | null {
  const match = value.trim().match(/^(\d{1,7})(?:[.,](\d{1,2}))?$/);
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return isMarketTopupAmount(amount) ? amount : null;
}
