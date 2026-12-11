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
/** Стартовый вид барабанов до первого прокрута. */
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
  active: { label: 'Активен', cls: 'text-[#F26522] border-[rgba(242,101,34,0.5)]' },
  queued: { label: 'В очереди', cls: 'text-[#ff995f] border-[rgba(242,101,34,0.5)]' },
  activated: { label: 'Начислено', cls: 'text-[#ffffff] border-[rgba(255,255,255,0.3)]' },
  used: { label: 'Использован', cls: 'text-[#888888] border-[rgba(255,255,255,0.12)]' },
  expired: { label: 'Истёк', cls: 'text-[#888888] border-[rgba(255,255,255,0.12)]' },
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

  // Тик для обратного отсчёта; по окончании окна — перечитываем состояние.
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
    // Результат уже определён сервером — барабаны лишь «докручиваются» до него.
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
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#F26522] uppercase">Ежедневный бонус</p>
          <h2 className="mt-2 font-heading text-2xl sm:text-[28px] font-semibold tracking-[-0.02em] text-[#ffffff]">Вращайте рулетку и получайте призы</h2>
          <p className="mt-3 max-w-[460px] text-[14px] leading-relaxed text-[#888888]">
            Одна попытка раз в 24 часа. Соберите три одинаковых символа — получите бонус к подписке.
          </p>
        </div>
        <button
          type="button"
          onClick={spin}
          disabled={spinning || !state || locked}
          className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-xl bg-[#F26522] hover:bg-[#e05a1a] disabled:opacity-60 disabled:hover:bg-[#F26522] text-white text-[15px] font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed shadow-[0_12px_30px_-12px_rgba(242,101,34,0.7)] max-sm:w-full"
        >
          {spinning || !state ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          {locked && !spinning ? `Через ${fmtCountdown(leftMs)}` : spinning ? 'Крутим…' : 'Мне повезёт!'}
        </button>
      </div>

      {/* Барабаны */}
      <div className="mt-8 grid grid-cols-3">
        {reels.map((reel, i) => {
          const n = reel.strip.length;
          return (
            <div
              key={i}
              className={`relative aspect-square overflow-hidden ${i > 0 ? 'border-l border-[rgba(255,255,255,0.08)]' : ''}`}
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
                    <img src={SYMBOL[s]} alt={SYMBOL_ALT[s]} draggable={false} className="h-[78%] w-[78%] object-contain select-none" />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {error && <p className="mt-4 text-[13px] text-[#F26522]">{error}</p>}

      {/* Итог прокрута */}
      {result && !spinning && (
        <div className={`mt-6 border-l-2 pl-4 py-1 ${result.win ? 'border-[#F26522]' : 'border-[rgba(255,255,255,0.2)]'}`}>
          {result.win && result.prize ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[15px] font-semibold text-[#ffffff]">Три в ряд! {result.prize.title}</p>
                <p className="mt-0.5 text-[13px] text-[#cccccc]">
                  {result.prize.kind === 'tariff'
                    ? 'Дни начислены: при активной подписке они включатся после её окончания.'
                    : <>Промокод <span className="font-mono text-[#ffffff]">{result.prize.code}</span> действует до {fmtDate(result.prize.expiresAt)} — один раз при оплате.</>}
                </p>
              </div>
              {result.prize.kind === 'discount' && result.prize.code && (
                <button type="button" onClick={() => onUsePromo(result.prize!.code!)} className="h-9 px-4 rounded-xl bg-[#F26522] hover:bg-[#e05a1a] text-white text-[13px] font-medium transition-colors cursor-pointer">
                  Применить к подписке
                </button>
              )}
            </div>
          ) : (
            <p className="text-[14px] text-[#cccccc]">В этот раз не совпало. Новая попытка — через 24 часа.</p>
          )}
        </div>
      )}

      {/* Мои бонусы */}
      <div className="mt-8 border-t border-[rgba(255,255,255,0.08)] pt-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#ffffff]">Мои бонусы</h3>
            <p className="mt-1 text-[12px] text-[#888888]">Здесь появятся полученные призы и сроки действия.</p>
          </div>
          {prizes.length === 0 && (
            <span className="shrink-0 rounded-lg border border-[rgba(255,255,255,0.12)] px-3 py-1.5 text-[12px] text-[#666666]">Пока пусто</span>
          )}
        </div>
        {prizes.length > 0 && (
          <ul className="mt-3 divide-y divide-[rgba(255,255,255,0.07)]">
            {prizes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div className="min-w-0">
                  <p className="text-[14px] text-[#ffffff]">{p.title}</p>
                  <p className="mt-0.5 text-[12px] text-[#888888]">
                    {p.kind === 'discount' ? <>до {fmtDate(p.expiresAt)}</> : <>получено {fmtDate(p.createdAt)}</>}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {p.kind === 'discount' && p.code && (
                    <button type="button" onClick={() => copy(p.code!)} title="Скопировать код" className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[rgba(255,255,255,0.14)] hover:border-[rgba(255,255,255,0.4)] font-mono text-[12px] text-[#cccccc] transition-colors cursor-pointer">
                      {copied === p.code ? <Check className="w-3.5 h-3.5 text-[#F26522]" /> : <Copy className="w-3.5 h-3.5" />} {p.code}
                    </button>
                  )}
                  {p.kind === 'discount' && p.status === 'active' && p.code && (
                    <button type="button" onClick={() => onUsePromo(p.code!)} className="h-8 px-3 rounded-lg bg-[#F26522] hover:bg-[#e05a1a] text-white text-[12px] font-medium transition-colors cursor-pointer">Применить</button>
                  )}
                  <span className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
