import { parseTokenRates, type TokenRates } from './marketEstimate.ts';
/** Only the approximate retail price per request is exposed to the cabinet. */
export type MarketModel = { id: string; title: string; averageRub: number; lessThan: boolean; vision: boolean };
export function marketModels(body: unknown): MarketModel[] {
  if (!body || typeof body !== 'object' || !Array.isArray((body as any).data) || (body as any).unit !== '₽ за 1 млн токенов') throw new Error('invalid catalog');
  return (body as any).data.flatMap((m: any) => {
    if (!m || m.available !== true || m.down === true || typeof m.id !== 'string' || !/^[a-zA-Z0-9._:/-]{1,120}$/.test(m.id) || typeof m.title !== 'string' || !m.title.trim() || m.title.length > 100 || typeof m.approx_msg !== 'number' || !Number.isFinite(m.approx_msg) || m.approx_msg < 0 || m.approx_msg > 1_000_000) return [];
    // The provider rounds its estimate to kopecks, reporting zero for <0.01 ₽.
    const lessThan = m.approx_msg === 0;
    const averageRub = lessThan ? 0.04 : Math.round(m.approx_msg * 4 * 100) / 100;
    return [{ id:m.id, title:m.title.trim(), averageRub, lessThan, vision:m.vision === true }];
  });
}
let cache: { expires: number; models: MarketModel[]; rates: Map<string,TokenRates> } | null = null;
export async function loadMarketCatalog(): Promise<MarketModel[]> {
  if (cache && cache.expires > Date.now()) return cache.models;
  const response = await fetch('https://rusapix.ru/api/models', { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('catalog unavailable');
  const body:any = await response.json();
  const models = marketModels(body);
  if (!models.length) throw new Error('empty catalog');
  const allowed = new Set(models.map(m=>m.id));
  const rates = new Map<string,TokenRates>();
  for (const item of body.data) {
    if (!allowed.has(item?.id)) continue;
    const price = parseTokenRates(item.price_in, item.price_out);
    if (price) rates.set(item.id,price);
  }
  cache = { expires: Date.now() + 5 * 60_000, models, rates };
  return models;
}

/** Price data remains server-side and is never included in the public catalogue. */
export async function loadMarketRates(model:string):Promise<TokenRates|null> {
  await loadMarketCatalog();
  return cache?.rates.get(model) ?? null;
}
