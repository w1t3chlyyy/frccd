/** Parse only explicit amounts and explicit @usernames; never guess money or identities. */
export function parseMarketCreditCommand(text: string): {username:string; amountKopecks:number} | null {
  const m=text.trim().match(/^\+\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*(?:₽|р(?:уб(?:лей|ля|ль)?\.?)?)\s+api\s+(@[A-Za-z0-9_]{5,32})$/iu);
  if (!m) return null;
  const amountKopecks=Number(m[1])*100+Number((m[2]||'').padEnd(2,'0'));
  if (!Number.isSafeInteger(amountKopecks) || amountKopecks < 100 || amountKopecks > 100_000_000) return null;
  return {username:m[3],amountKopecks};
}
