/** Catalog prices are per million tokens, in rubles. No upstream data is exposed wholesale. */
export type MarketModel = { id: string; title: string; priceIn: number; priceOut: number; vision: boolean };
const roundPrice = (n: number) => Math.round(n * 3 * 10_000) / 10_000;
export function marketModels(body: unknown): MarketModel[] {
  if (!body || typeof body !== 'object' || !Array.isArray((body as any).data) || (body as any).unit !== '₽ за 1 млн токенов') throw new Error('invalid catalog');
  return (body as any).data.flatMap((m: any) => {
    if (!m || m.available !== true || m.down === true || typeof m.id !== 'string' || !/^[a-zA-Z0-9._:/-]{1,120}$/.test(m.id) || typeof m.title !== 'string' || !m.title.trim() || m.title.length > 100 || typeof m.price_in !== 'number' || !Number.isFinite(m.price_in) || m.price_in < 0 || m.price_in > 1_000_000 || typeof m.price_out !== 'number' || !Number.isFinite(m.price_out) || m.price_out < 0 || m.price_out > 1_000_000) return [];
    return [{ id: m.id, title: m.title.trim(), priceIn: roundPrice(m.price_in), priceOut: roundPrice(m.price_out), vision: m.vision === true }];
  });
}
let cache: { expires: number; models: MarketModel[] } | null = null;
export async function loadMarketCatalog(): Promise<MarketModel[]> {
  if (cache && cache.expires > Date.now()) return cache.models;
  const response = await fetch('https://rusapix.ru/api/models', { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('catalog unavailable');
  const models = marketModels(await response.json());
  if (!models.length) throw new Error('empty catalog');
  cache = { expires: Date.now() + 5 * 60_000, models };
  return models;
}
