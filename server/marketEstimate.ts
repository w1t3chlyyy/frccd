// Retail price calculation in microrubles (4x upstream per-million token rate).
export type TokenRates = { inputMicrorubPerMillion: number; outputMicrorubPerMillion: number };
const safeRate = (v: unknown): number | null => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1_000_000) return null;
  const result = Math.round(v * 1_000_000);
  return Number.isSafeInteger(result) ? result : null;
};
export function parseTokenRates(input: unknown, output: unknown): TokenRates | null {
  const a=safeRate(input), b=safeRate(output);
  return a===null || b===null ? null : {inputMicrorubPerMillion:a, outputMicrorubPerMillion:b};
}
export function estimateRetailMicrorub(usage: any, rates: TokenRates | null): number | null {
  const a=usage?.prompt_tokens ?? usage?.input_tokens, b=usage?.completion_tokens ?? usage?.output_tokens;
  if (!rates || !Number.isSafeInteger(a) || a<0 || a>100_000_000 || !Number.isSafeInteger(b) || b<0 || b>100_000_000) return null;
  if (!Number.isSafeInteger(rates.inputMicrorubPerMillion) || rates.inputMicrorubPerMillion < 0 || !Number.isSafeInteger(rates.outputMicrorubPerMillion) || rates.outputMicrorubPerMillion < 0) return null;
  const numerator=(BigInt(a)*BigInt(rates.inputMicrorubPerMillion)+BigInt(b)*BigInt(rates.outputMicrorubPerMillion))*4n;
  const rounded=(numerator+999_999n)/1_000_000n;
  return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : null;
}
