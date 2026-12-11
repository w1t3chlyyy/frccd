import crypto from 'node:crypto';
import {
  consumeBudgetWindow, refundBudgetWindow, getBudgetWindow, settingsGet, settingsSet,
  getPromocodes, savePromocodes, awardRouletteTariff, queuedRewardSources, getUser, newId,
} from './db.ts';
import type { PromoCode } from './config.ts';
import { issueRouletteCode, rouletteNote, verifyRouletteCode, isRouletteNote } from './promoSecurity.ts';

/* ── Рулетка в кабинете: одна попытка раз в 24 часа ──────────────────────────
 * Исход определяется ТОЛЬКО на сервере. Клиент лишь анимирует готовый результат.
 * Лимит — атомарный бюджет-окно (RPC budget_consume), при сбое выдачи приза попытка возвращается.
 * Призы: личный одноразовый промокод на скидку или N дней тарифа Start. */

export const SPIN_COOLDOWN_MS = 24 * 3600_000;
/** Шанс выпадения 3 одинаковых символов. Остальное — «не повезло». */
export const WIN_CHANCE = 0.2;
const DISCOUNT_TTL_DAYS = 7;
const KEEP_PRIZES = 30;

export type SymbolId = 'shrug' | 'thinking' | 'surprised' | 'nod' | 'detective' | 'snow' | 'clover' | 'bolt' | 'gift' | 'drop';
const LEGACY_SYMBOLS: SymbolId[] = ['shrug', 'thinking', 'surprised', 'nod', 'detective'];
export const SYMBOLS: SymbolId[] = [...LEGACY_SYMBOLS, 'snow', 'clover', 'bolt', 'gift', 'drop'];

type PrizeDef =
  | { symbol: SymbolId; weight: number; kind: 'discount'; percent: number }
  | { symbol: SymbolId; weight: number; kind: 'tariff'; days: number; planId: string };

/** Внутри выигрыша (те самые 20%) приз выбирается по весам; символ однозначно соответствует призу. */
const PRIZES: PrizeDef[] = [
  { symbol: 'shrug', weight: 30, kind: 'discount', percent: 10 },
  { symbol: 'thinking', weight: 25, kind: 'discount', percent: 15 },
  { symbol: 'surprised', weight: 15, kind: 'discount', percent: 25 },
  { symbol: 'nod', weight: 22, kind: 'tariff', days: 3, planId: 'start' },
  { symbol: 'detective', weight: 8, kind: 'tariff', days: 7, planId: 'start' },
  // Вторые символы дают те же призы с теми же суммарными вероятностями.
  { symbol: 'snow', weight: 30, kind: 'discount', percent: 10 },
  { symbol: 'clover', weight: 25, kind: 'discount', percent: 15 },
  { symbol: 'bolt', weight: 15, kind: 'discount', percent: 25 },
  { symbol: 'gift', weight: 22, kind: 'tariff', days: 3, planId: 'start' },
  { symbol: 'drop', weight: 8, kind: 'tariff', days: 7, planId: 'start' },
];

export interface RoulettePrize {
  id: string;
  kind: 'discount' | 'tariff';
  title: string;
  createdAt: string;
  /** discount */
  code?: string;
  percent?: number;
  expiresAt?: string;
  /** tariff */
  days?: number;
}
export type RoulettePrizeView = RoulettePrize & { status: 'active' | 'used' | 'expired' | 'activated' | 'queued' };

export interface SpinResult {
  reels: [SymbolId, SymbolId, SymbolId];
  win: boolean;
  prize: RoulettePrizeView | null;
  nextSpinAt: string;
}

const rnd = (n: number) => crypto.randomInt(n);
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const shuffle = <T,>(a: T[]): T[] => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = rnd(i + 1); [r[i], r[j]] = [r[j], r[i]]; } return r; };

/** 80%: ни при каких условиях не три одинаковых. Смесь «две одинаковые» (ближе к выигрышу) и «все разные». */
function loseReels(symbols: SymbolId[]): [SymbolId, SymbolId, SymbolId] {
  if (rnd(100) < 45) {
    const a = pick(symbols);
    const b = pick(symbols.filter((s) => s !== a));
    return shuffle([a, a, b]) as [SymbolId, SymbolId, SymbolId];
  }
  return shuffle(symbols).slice(0, 3) as [SymbolId, SymbolId, SymbolId];
}

function rollPrize(prizes: PrizeDef[]): PrizeDef {
  const total = prizes.reduce((s, p) => s + p.weight, 0);
  let r = rnd(total);
  for (const p of prizes) { if ((r -= p.weight) < 0) return p; }
  return prizes[0];
}

const key = (userId: string) => `roulette:${userId}`;
const cdKey = (userId: string) => `roulette-cd:${userId}`;

/* Промокоды хранятся одним списком — сериализуем изменения внутри процесса. */
let promoLock: Promise<unknown> = Promise.resolve();
function withPromoLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = promoLock.then(fn, fn);
  promoLock = run.catch(() => {});
  return run;
}

async function createDiscountPromo(userId: string, percent: number): Promise<PromoCode> {
  return withPromoLock(async () => {
    const list = await getPromocodes();
    const now = Date.now();
    // Чистим старые призовые коды (использованные или истёкшие более суток назад), чтобы список не раздувался.
    const fresh = list.filter((p) => {
      if (!isRouletteNote(p.note)) return true;
      if (p.maxUses > 0 && p.usedCount >= p.maxUses) return false;
      if (p.validUntil && Date.parse(p.validUntil) < now - 86400_000) return false;
      return true;
    });
    const validUntil = new Date(now + DISCOUNT_TTL_DAYS * 86400_000).toISOString();
    let code = '';
    do { code = issueRouletteCode(userId, percent, validUntil); } while (fresh.some((p) => p.code === code));
    const promo: PromoCode = {
      id: newId(), code, discountPercent: percent, maxUses: 1, usedCount: 0,
      validUntil, active: true, note: rouletteNote(userId), createdAt: new Date(now).toISOString(),
    };
    await savePromocodes([...fresh, promo]);
    return promo;
  });
}

async function viewPrizes(prizes: RoulettePrize[], userId: string): Promise<RoulettePrizeView[]> {
  const needPromos = prizes.some((p) => p.kind === 'discount');
  const promos = needPromos ? await getPromocodes().catch(() => [] as PromoCode[]) : [];
  const now = Date.now();
  const queued = await queuedRewardSources(userId, prizes.filter(p => p.kind === 'tariff').map(p => `roulette:${p.id}`));
  return prizes.map((p): RoulettePrizeView => {
    if (p.kind === 'tariff') return { ...p, status: queued.has(`roulette:${p.id}`) ? 'queued' : 'activated' };
    const promo = promos.find((x) => x.code === p.code);
    if (promo && promo.maxUses > 0 && promo.usedCount >= promo.maxUses) return { ...p, status: 'used' };
    if (!promo || !promo.active || !verifyRouletteCode(promo, userId) || (p.expiresAt && Date.parse(p.expiresAt) < now)) return { ...p, status: 'expired' };
    return { ...p, status: 'active' };
  });
}

export async function rouletteState(userId: string): Promise<{ canSpin: boolean; nextSpinAt: string | null; winChance: number; prizes: RoulettePrizeView[] }> {
  const [saved, cd] = await Promise.all([settingsGet<{ prizes: RoulettePrize[] }>(key(userId)), getBudgetWindow(cdKey(userId))]);
  const locked = cd.used >= 1 && cd.resetAt > Date.now();
  return {
    canSpin: !locked,
    nextSpinAt: locked ? new Date(cd.resetAt).toISOString() : null,
    winChance: WIN_CHANCE,
    prizes: await viewPrizes(saved?.prizes ?? [], userId),
  };
}

export class RouletteCooldownError extends Error {
  nextSpinAt: string;
  constructor(nextSpinAt: string) { super('cooldown'); this.nextSpinAt = nextSpinAt; }
}

export async function spinRoulette(userId: string, symbolsVersion = 1): Promise<SpinResult> {
  // Открытые старые вкладки знают только пять исходных ID.
  const symbols = symbolsVersion >= 2 ? SYMBOLS : LEGACY_SYMBOLS;
  const prizes = PRIZES.filter((p) => symbols.includes(p.symbol));
  const gate = await consumeBudgetWindow(cdKey(userId), 1, 1, SPIN_COOLDOWN_MS, true);
  if (!gate.allowed) throw new RouletteCooldownError(new Date(gate.resetAt).toISOString());
  let mayRefund = true;
  try {
    const win = rnd(10_000) < WIN_CHANCE * 10_000;
    let reels: [SymbolId, SymbolId, SymbolId];
    let prize: RoulettePrize | null = null;
    if (win) {
      const def = rollPrize(prizes);
      reels = [def.symbol, def.symbol, def.symbol];
      const createdAt = new Date().toISOString();
      if (def.kind === 'discount') {
        const promo = await createDiscountPromo(userId, def.percent);
        prize = { id: newId(), kind: 'discount', title: `Скидка ${def.percent}% на подписку`, createdAt, code: promo.code, percent: def.percent, expiresAt: promo.validUntil ?? undefined };
      } else {
        const u = await getUser(userId);
        if (!u) throw new Error('user not found');
        // A reward waits behind the active plan and activates when it expires.
        const prizeId = newId();
        prize = { id: prizeId, kind: 'tariff', title: `${def.days} дн. тарифа Start в подарок`, createdAt, days: def.days };
        // Once requested, an ambiguous response may hide a committed reward.
        mayRefund = false;
        await awardRouletteTariff(userId, prize, def.planId, def.days);
      }
    } else {
      reels = loseReels(symbols);
    }
    if (prize && prize.kind !== 'tariff') {
      const saved = await settingsGet<{ prizes: RoulettePrize[] }>(key(userId));
      await settingsSet(key(userId), { prizes: [prize, ...(saved?.prizes ?? [])].slice(0, KEEP_PRIZES) });
    }
    const [view] = prize ? await viewPrizes([prize], userId) : [null];
    return { reels, win, prize: view, nextSpinAt: new Date(gate.resetAt).toISOString() };
  } catch (e) {
    // Приз не выдан — возвращаем попытку.
    if (mayRefund) await refundBudgetWindow(cdKey(userId), 1).catch(() => {});
    throw e;
  }
}
