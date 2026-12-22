import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react';
import { api } from './api';
import type { DuckId, RoulettePrize, RouletteState, SpinResult } from './types';

/** Десять символов одинакового размера. ID совпадают с сервером. */
const SYMBOL: Record<DuckId, string> = {
  shrug: '/assets/roulette/fox-heart.webp',
  thinking: '/assets/roulette/fox-fire.webp',
  surprised: '/assets/roulette/fox-coin.webp',
  nod: '/assets/roulette/fox-star.webp',
  detective: '/assets/roulette/fox-gem.webp',
  snow: '/assets/roulette/fox-snow.webp',
  clover: '/assets/roulette/fox-clover.webp',
  bolt: '/assets/roulette/fox-bolt.webp',
  gift: '/assets/roulette/fox-gift.webp',
  drop: '/assets/roulette/fox-drop.webp',
};
const ALL: DuckId[] = ['shrug', 'thinking', 'surprised', 'nod', 'detective', 'snow', 'clover', 'bolt', 'gift', 'drop'];
const SYMBOL_ALT: Record<DuckId, string> = { shrug: 'Лисёнок с сердцем', thinking: 'Лисёнок с огнём', surprised: 'Лисёнок с монетой', nod: 'Лисёнок со звездой', detective: 'Лисёнок с кристаллом', snow: 'Лисёнок со снежинкой', clover: 'Лисёнок с клевером', bolt: 'Лисёнок с молнией', gift: 'Лисёнок с подарком', drop: 'Лисёнок с каплей' };
const IDLE: [DuckId, DuckId, DuckId] = ['nod', 'thinking', 'detective'];

const REEL_MS = [1900, 2400, 2900];
const FILLER = [12, 16, 20];

const rand = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

interface ReelState { strip: DuckId[]; run: boolean; ms: number }

function fmtCountdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}
const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('ru-RU') : '—');

const STATUS: Record<RoulettePrize['status'], { label: string; cls: string }> = {
  active: { label: 'Активен', cls: 'text-[#ff6b00]' },
  queued: { label: 'В очереди', cls: 'text-[#f0bf75]' },
  activated: { label: 'Начислено', cls: 'text-[#8fd1a8]' },
  used: { label: 'Использован', cls: 'text-[#a3a3a3]' },
  expired: { label: 'Истёк', cls: 'text-[#a3a3a3]' },
};

export default function Roulette({ onSubscriptionChanged, onUsePromo }: { onSubscriptionChanged: () => void; onUsePromo: (code: string) => void }) {
  const [state, setState] = useState<RouletteState | null>(null);
  const [reels, setReels] = useState<ReelState[]>(IDLE.map((s) => ({ strip: [s], run: false, ms: 0 })));
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<SpinResult | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState('');
  const timers = useRef<number[]>([]);

  const load = useCallback(async () => {
    try { setState(await api.roulette()); } catch (e: any) { setError(e.message || 'Не удалось загрузить рулетку'); }
  }, []);

  useEffect(() => { load(); return () => { timers.current.forEach(clearTimeout); }; }, [load]);

  useEffect(() => {
    if (!state?.nextSpinAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state?.nextSpinAt]);
  useEffect(() => {
    if (state?.nextSpinAt && !spinning && Date.parse(state.nextSpinAt) <= now) load();
  }, [now, state?.nextSpinAt, spinning, load]);

  const leftMs = state?.nextSpinAt ? Date.parse(state.nextSpinAt) - now : 0;
  const locked = !!state && (!state.canSpin || leftMs > 0) && !!state.nextSpinAt;

  const spin = async () => {
    if (spinning || !state || locked) return;
    setSpinning(true); setError(''); setResult(null);
    let r: SpinResult;
    try {
      r = await api.rouletteSpin();
    } catch (e: any) {
      if (e?.code === 'cooldown') await load(); else setError(e.message || 'Не удалось прокрутить рулетку');
      setSpinning(false);
      return;
    }
    const res: SpinResult = r;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const prepared: ReelState[] = reels.map((cur, i) => ({
      strip: [cur.strip[cur.strip.length - 1], ...Array.from({ length: FILLER[i] }, () => rand(ALL)), res.reels[i]],
      run: false,
      ms: reduce ? 0 : REEL_MS[i],
    }));
    setReels(prepared);
    requestAnimationFrame(() => requestAnimationFrame(() => setReels((rs) => rs.map((x) => ({ ...x, run: true })))));
    const total = reduce ? 50 : Math.max(...REEL_MS) + 200;
    timers.current.push(window.setTimeout(async () => {
      setReels(res.reels.map((s) => ({ strip: [s], run: false, ms: 0 })));
      setResult(res);
      setState((s) => (s ? { ...s, canSpin: false, nextSpinAt: res.nextSpinAt } : s));
      setNow(Date.now());
      setSpinning(false);
      await load();
      if (res.win && res.prize?.kind === 'tariff') onSubscriptionChanged();
    }, total));
  };

  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(code); setTimeout(() => setCopied(''), 1600); } catch { /* ignore */ }
  };

  const prizes = state?.prizes ?? [];

  return (
    <div className="max-w-6xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.1] pb-5">
        <div className="min-w-0">
          <h1 className="font-heading text-[28px] sm:text-4xl font-medium tracking-[-0.02em] text-white">Бонусы</h1>
          <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-[#a3a3a3]">
            Одна попытка раз в 24 часа. Соберите три одинаковых символа — получите бонус к подписке или промокод.
          </p>
        </div>
        <button
          type="button"
          onClick={spin}
          disabled={spinning || !state || locked}
          className="inline-flex min-h-11 items-center justify-center gap-2 px-5 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] disabled:opacity-50 disabled:hover:bg-[#F26522] text-white text-[14px] font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed tabular-nums whitespace-nowrap max-sm:w-full"
        >
          {spinning || !state ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          {locked && !spinning ? `Через ${fmtCountdown(leftMs)}` : spinning ? 'Крутим…' : 'Крутить рулетку'}
        </button>
      </header>

      {/* Барабаны — чистый чёрный и тонкая обводка */}
      <div className="grid grid-cols-3 rounded-xl border border-white/[0.1] bg-black overflow-hidden max-w-4xl">
        {reels.map((reel, i) => {
          const n = reel.strip.length;
          return (
            <div
              key={i}
              className={`relative aspect-square overflow-hidden ${i > 0 ? 'border-l border-white/[0.1]' : ''}`}
              style={{ WebkitMaskImage: 'linear-gradient(to bottom, transparent, #000 12%, #000 88%, transparent)', maskImage: 'linear-gradient(to bottom, transparent, #000 12%, #000 88%, transparent)' }}
            >
              <div
                className="absolute inset-x-0 top-0 will-change-transform"
                style={{
                  height: `${n * 100}%`,
                  transform: reel.run ? `translateY(-${((n - 1) / n) * 100}%)` : 'translateY(0)',
                  transition: reel.run && reel.ms ? `transform ${reel.ms}ms cubic-bezier(0.12, 0.62, 0.12, 1)` : 'none',
                }}
              >
                {reel.strip.map((s, k) => (
                  <div key={k} className="relative flex items-center justify-center" style={{ height: `${100 / n}%` }}>
                    <img src={SYMBOL[s]} alt={SYMBOL_ALT[s]} draggable={false} className="h-[74%] w-[74%] object-contain select-none" />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {error && <p role="alert" className="mt-4 text-[13.5px] text-[#f08a80]">{error}</p>}

      {result && !spinning && (
        <div className={`mt-5 max-w-4xl rounded-xl border p-4 sm:p-5 ${result.win ? 'border-[#ff6b00]/55 bg-[#ff6b00]/[.04]' : 'border-white/[0.1] bg-black'}`}>
          {result.win && result.prize ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[15px] font-semibold text-white">Три в ряд · <span className="text-[#ff6b00]">{result.prize.title}</span></p>
                <p className="mt-1 text-[13px] text-[#d4d4d4]">
                  {result.prize.kind === 'tariff'
                    ? 'Дни начислены: при активной подписке они включатся после её окончания.'
                    : <>Промокод <span className="font-mono text-white">{result.prize.code}</span> действует до <span className="tabular-nums">{fmtDate(result.prize.expiresAt)}</span> — один раз при оплате.</>}
                </p>
              </div>
              {result.prize.kind === 'discount' && result.prize.code && (
                <button type="button" onClick={() => onUsePromo(result.prize!.code!)} className="min-h-10 px-4 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap">
                  Применить к подписке
                </button>
              )}
            </div>
          ) : (
            <p className="text-[14px] text-[#c4c4c4]">В этот раз не совпало. Новая попытка будет доступна через 24 часа.</p>
          )}
        </div>
      )}

      {/* Мои бонусы */}
      <div className="mt-8 max-w-4xl border-t border-white/[0.1] pt-6">
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-white">Мои бонусы</h2>
            <p className="mt-1 text-[13px] text-[#a3a3a3]">Полученные призы и сроки их действия.</p>
          </div>
          {prizes.length === 0 && (
            <span className="shrink-0 text-[13px] text-[#a3a3a3]">Пока пусто</span>
          )}
        </div>
        {prizes.length > 0 && (
          <ul className="mt-4 divide-y divide-white/[0.08] border-t border-white/[0.08]">
            {prizes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5">
                <div className="min-w-0">
                  <p className="text-[14px] font-medium text-white">{p.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] tabular-nums text-[#a3a3a3]">
                    <span>{p.kind === 'discount' ? `до ${fmtDate(p.expiresAt)}` : `получено ${fmtDate(p.createdAt)}`}</span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-medium ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {p.kind === 'discount' && p.code && (
                    <button type="button" onClick={() => copy(p.code!)} title="Скопировать код" className="inline-flex min-h-9 items-center gap-1.5 px-3 rounded-lg border border-white/[0.14] hover:border-[#ff6b00] font-mono text-[12px] text-white transition-colors cursor-pointer">
                      {copied === p.code ? <Check className="w-3.5 h-3.5 text-[#ff6b00]" /> : <Copy className="w-3.5 h-3.5 text-[#ff6b00]" />} {p.code}
                    </button>
                  )}
                  {p.kind === 'discount' && p.status === 'active' && p.code && (
                    <button type="button" onClick={() => onUsePromo(p.code!)} className="min-h-9 px-3 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap">Применить</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
