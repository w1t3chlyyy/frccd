import crypto from 'node:crypto';
import { canAccessNewFeatures, config } from './config.ts';
import {
  getUser,
  sb,
  useSupabase,
  settingsGet,
  settingsInsertIfAbsent,
  settingsSet,
  type User,
} from './db.ts';
import { sendBotText } from './bot.ts';

export const REFERRAL_PERCENT = 15;
export const WALLET_TOPUP_MIN_RUB = 100;
export const WALLET_TOPUP_MAX_RUB = 1_000_000;
export const PUBLICATION_PRICE_RUB = 300;
export const PUBLICATION_RENEW_PRICE_RUB = 179;
const MAX_TRANSACTIONS = 100;
const MAX_REFERRAL_DEPTH = 6;

export interface LimitPack {
  id: string;
  title: string;
  extraSearches: number;
  priceRub: number;
}

export const LIMIT_PACKS: LimitPack[] = [
  { id: 'limits_pack_20', title: '+20 запросов сегодня', extraSearches: 20, priceRub: 99 },
  { id: 'limits_pack_50', title: '+50 запросов сегодня', extraSearches: 50, priceRub: 199 },
  { id: 'limits_pack_100', title: '+100 запросов сегодня', extraSearches: 100, priceRub: 349 },
];

export type WalletTxKind =
  | 'topup'
  | 'purchase_subscription'
  | 'purchase_tokens'
  | 'purchase_publication'
  | 'purchase_api'
  | 'purchase_traffic'
  | 'purchase_limits'
  | 'referral_bonus'
  | 'admin_adjust'
  | 'refund';

export interface WalletTx {
  id: string;
  amountKopecks: number;
  kind: WalletTxKind;
  title: string;
  createdAt: string;
  refId?: string;
}

export interface WalletRecord {
  balanceKopecks: number;
  totalDepositedKopecks: number;
  totalSpentKopecks: number;
  totalReferralEarnedKopecks: number;
  transactions: WalletTx[];
}

export interface ReferralEntry {
  userId: string;
  displayName: string;
  joinedAt: string;
  purchasesCount: number;
  earnedKopecks: number;
}

export interface ReferralStatus {
  code: string;
  inviteUrl: string;
  percent: number;
  totalInvited: number;
  totalEarnedKopecks: number;
  hasReferrer: boolean;
  referrals: ReferralEntry[];
}

export type RequisitesRequestKind =
  | 'wallet_topup'
  | 'subscription'
  | 'tokens'
  | 'publication'
  | 'publication_renew'
  | 'limits';

export interface RequisitesRequest {
  id: string;
  userId: string;
  kind: RequisitesRequestKind;
  itemId: string;
  title: string;
  amountRub: number;
  meta?: {
    days?: number;
    planId?: string;
    tokens?: number;
    count?: number;
    extraSearches?: number;
    slug?: string;
  };
  status: 'pending' | 'approved' | 'declined';
  createdAt: string;
  resolvedAt?: string;
}

const REF_CODE_RE = /^[A-Za-z0-9_-]{6,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const walletKey = (userId: string) => `wallet:${userId}`;
const walletIdemKey = (key: string) => `wallet-idem:${key}`;
const refOwnerKey = (userId: string) => `ref-owner:${userId}`;
const refCodeKey = (code: string) => `ref-code:${code}`;
const refByKey = (inviteeId: string) => `ref-by:${inviteeId}`;
const refListKey = (referrerId: string) => `ref-list:${referrerId}`;
const bonusQuotaKey = (userId: string, day: string) => `bonus-quota:${userId}:${day}`;
const bonusQuotaIdemKey = (requestId: string) => `bonus-quota-idem:${requestId}`;
const localPubCreditsKey = (userId: string) => `local-pub-credits:${userId}`;
const localMarketWalletKey = (userId: string) => `local-market-wallet:${userId}`;
const unifiedApiResKey = (reservationId: string) => `market-uni-res:${reservationId}`;
const REQ_LIST_KEY = 'requisites_requests';
const MAX_REQUISITES_REQUESTS = 200;

const todayUtc = () => new Date().toISOString().slice(0, 10);
const makeRefCode = () => crypto.randomBytes(6).toString('base64url');

// Per-user async mutex to prevent concurrent balance/quota/referral race conditions in-process.
const locks = new Map<string, Promise<unknown>>();
export async function withWalletLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => { release = resolve; });
  locks.set(key, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === next) locks.delete(key);
  }
}
const withLock = withWalletLock;

function emptyWallet(): WalletRecord {
  return {
    balanceKopecks: 0,
    totalDepositedKopecks: 0,
    totalSpentKopecks: 0,
    totalReferralEarnedKopecks: 0,
    transactions: [],
  };
}

function normalizeWallet(raw: Partial<WalletRecord> | null): WalletRecord {
  if (!raw) return emptyWallet();
  return {
    balanceKopecks: Number.isSafeInteger(raw.balanceKopecks) ? raw.balanceKopecks! : Math.max(0, Math.round(Number(raw.balanceKopecks) || 0)),
    totalDepositedKopecks: Number.isSafeInteger(raw.totalDepositedKopecks) ? raw.totalDepositedKopecks! : Math.max(0, Math.round(Number(raw.totalDepositedKopecks) || 0)),
    totalSpentKopecks: Number.isSafeInteger(raw.totalSpentKopecks) ? raw.totalSpentKopecks! : Math.max(0, Math.round(Number(raw.totalSpentKopecks) || 0)),
    totalReferralEarnedKopecks: Number.isSafeInteger(raw.totalReferralEarnedKopecks) ? raw.totalReferralEarnedKopecks! : Math.max(0, Math.round(Number(raw.totalReferralEarnedKopecks) || 0)),
    transactions: Array.isArray(raw.transactions) ? raw.transactions.slice(0, MAX_TRANSACTIONS) : [],
  };
}

export async function getWallet(userId: string): Promise<WalletRecord> {
  if (!UUID_RE.test(userId)) return emptyWallet();
  const raw = await settingsGet<WalletRecord>(walletKey(userId));
  return normalizeWallet(raw);
}

export function isWalletTopupAmount(rub: number): boolean {
  return Number.isSafeInteger(rub) && rub >= WALLET_TOPUP_MIN_RUB && rub <= WALLET_TOPUP_MAX_RUB;
}

async function changeSharedWallet(
  userId: string, delta: number, kind: WalletTxKind, title: string,
  idempotencyKey?: string, refId?: string,
): Promise<{ wallet: WalletRecord; applied: boolean; tx: WalletTx | null }> {
  const { data, error } = await sb().rpc('fracs_wallet_change', {
    p_user: userId, p_delta: delta, p_kind: kind, p_title: title,
    p_ref: refId || null, p_idem: idempotencyKey || null,
  });
  if (error?.message === 'request_mismatch') {
    throw Object.assign(new Error('Параметры повторной операции отличаются.'), { status: 409, code: 'request_mismatch' });
  }
  if (error) throw error;
  if (!data) throw Object.assign(new Error('Недостаточно средств на балансе.'), { status: 402, code: 'insufficient_balance' });
  return { ...data, wallet: normalizeWallet(data.wallet) };
}

export async function creditWallet(
  userId: string,
  amountKopecks: number,
  kind: WalletTxKind,
  title: string,
  idempotencyKey?: string,
  refId?: string,
): Promise<{ wallet: WalletRecord; applied: boolean; tx: WalletTx | null }> {
  const amt = Math.round(Number(amountKopecks));
  if (!UUID_RE.test(userId) || !Number.isSafeInteger(amt) || amt <= 0) {
    throw Object.assign(new Error('Некорректная сумма пополнения.'), { status: 400 });
  }
  if (useSupabase) return changeSharedWallet(userId, amt, kind, title, idempotencyKey, refId);
  return withLock(`w:${userId}`, async () => {
    if (idempotencyKey) {
      const idemK = walletIdemKey(idempotencyKey);
      const prev = await settingsGet<{ userId: string; amt: number; kind?: string }>(idemK);
      if (prev) {
        if (prev.userId !== userId || prev.amt !== amt) {
          throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409, code: 'request_mismatch' });
        }
        return { wallet: await getWallet(userId), applied: false, tx: null };
      }
      const claimed = await settingsInsertIfAbsent(idemK, { userId, amt, kind, at: Date.now() });
      if (!claimed) {
        const again = await settingsGet<{ userId: string; amt: number }>(idemK);
        if (!again || again.userId !== userId || again.amt !== amt) {
          throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409, code: 'request_mismatch' });
        }
        return { wallet: await getWallet(userId), applied: false, tx: null };
      }
    }
    const w = await getWallet(userId);
    const tx: WalletTx = {
      id: crypto.randomUUID(),
      amountKopecks: amt,
      kind,
      title: title.slice(0, 140),
      createdAt: new Date().toISOString(),
      ...(refId ? { refId } : {}),
    };
    const next: WalletRecord = {
      balanceKopecks: w.balanceKopecks + amt,
      totalDepositedKopecks: w.totalDepositedKopecks + (kind === 'topup' ? amt : 0),
      totalSpentKopecks: w.totalSpentKopecks,
      totalReferralEarnedKopecks: w.totalReferralEarnedKopecks + (kind === 'referral_bonus' ? amt : 0),
      transactions: [tx, ...w.transactions].slice(0, MAX_TRANSACTIONS),
    };
    await settingsSet(walletKey(userId), next);
    return { wallet: next, applied: true, tx };
  });
}

export async function debitWallet(
  userId: string,
  amountKopecks: number,
  kind: WalletTxKind,
  title: string,
  idempotencyKey?: string,
  refId?: string,
): Promise<{ wallet: WalletRecord; applied: boolean; tx: WalletTx | null }> {
  const amt = Math.round(Number(amountKopecks));
  if (!UUID_RE.test(userId) || !Number.isSafeInteger(amt) || amt <= 0) {
    throw Object.assign(new Error('Некорректная сумма списания.'), { status: 400 });
  }
  if (useSupabase) return changeSharedWallet(userId, -amt, kind, title, idempotencyKey, refId);
  return withLock(`w:${userId}`, async () => {
    if (idempotencyKey) {
      const prev = await settingsGet<{ userId: string; amt: number }>(walletIdemKey(idempotencyKey));
      if (prev) {
        if (prev.userId !== userId || prev.amt !== -amt) {
          throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409, code: 'request_mismatch' });
        }
        return { wallet: await getWallet(userId), applied: false, tx: null };
      }
    }
    const w = await getWallet(userId);
    if (w.balanceKopecks < amt) {
      throw Object.assign(
        new Error(
          `Недостаточно средств на балансе. Доступно ${(w.balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽, нужно ${(amt / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽.`,
        ),
        { status: 402, code: 'insufficient_balance' },
      );
    }
    if (idempotencyKey) {
      const idemK = walletIdemKey(idempotencyKey);
      const claimed = await settingsInsertIfAbsent(idemK, { userId, amt: -amt, kind, at: Date.now() });
      if (!claimed) {
        const again = await settingsGet<{ userId: string; amt: number }>(idemK);
        if (!again || again.userId !== userId || again.amt !== -amt) {
          throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409, code: 'request_mismatch' });
        }
        return { wallet: await getWallet(userId), applied: false, tx: null };
      }
    }
    const tx: WalletTx = {
      id: crypto.randomUUID(),
      amountKopecks: -amt,
      kind,
      title: title.slice(0, 140),
      createdAt: new Date().toISOString(),
      ...(refId ? { refId } : {}),
    };
    const next: WalletRecord = {
      balanceKopecks: w.balanceKopecks - amt,
      totalDepositedKopecks: w.totalDepositedKopecks,
      totalSpentKopecks: w.totalSpentKopecks + amt,
      totalReferralEarnedKopecks: w.totalReferralEarnedKopecks,
      transactions: [tx, ...w.transactions].slice(0, MAX_TRANSACTIONS),
    };
    await settingsSet(walletKey(userId), next);
    return { wallet: next, applied: true, tx };
  });
}

/* ── Ежедневные дополнительные запросы (продление лимитов с баланса / выдача в админке) ── */

export async function getBonusQuotaToday(userId: string): Promise<number> {
  if (!UUID_RE.test(userId)) return 0;
  const v = await settingsGet<{ extra: number }>(bonusQuotaKey(userId, todayUtc()));
  return Number.isSafeInteger(v?.extra) && v!.extra > 0 ? v!.extra : 0;
}

export async function addBonusQuotaToday(userId: string, extra: number): Promise<number> {
  return withLock(`q:${userId}`, async () => {
    const key = bonusQuotaKey(userId, todayUtc());
    const cur = await getBonusQuotaToday(userId);
    const next = cur + Math.max(0, Math.round(extra));
    await settingsSet(key, { extra: next });
    return next;
  });
}

export async function grantBonusQuotaTodayIdempotent(
  userId: string,
  extra: number,
  requestId?: string,
): Promise<{ bonusQuotaToday: number; granted: number; alreadyProcessed: boolean }> {
  const amt = Math.round(Number(extra));
  if (!UUID_RE.test(userId) || !Number.isSafeInteger(amt) || amt < 1 || amt > 1000) {
    throw Object.assign(new Error('Укажите число запросов от 1 до 1000.'), { status: 400 });
  }
  return withLock(`q:${userId}`, async () => {
    if (requestId) {
      const idemK = bonusQuotaIdemKey(requestId);
      const prev = await settingsGet<{ userId: string; extra: number }>(idemK);
      if (prev) {
        if (prev.userId !== userId || prev.extra !== amt) {
          throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409, code: 'request_mismatch' });
        }
        return { bonusQuotaToday: await getBonusQuotaToday(userId), granted: 0, alreadyProcessed: true };
      }
      const claimed = await settingsInsertIfAbsent(idemK, { userId, extra: amt, at: Date.now() });
      if (!claimed) {
        const again = await settingsGet<{ userId: string; extra: number }>(idemK);
        if (!again || again.userId !== userId || again.extra !== amt) {
          throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409, code: 'request_mismatch' });
        }
        return { bonusQuotaToday: await getBonusQuotaToday(userId), granted: 0, alreadyProcessed: true };
      }
    }
    const key = bonusQuotaKey(userId, todayUtc());
    const cur = await getBonusQuotaToday(userId);
    const next = cur + amt;
    await settingsSet(key, { extra: next });
    return { bonusQuotaToday: next, granted: amt, alreadyProcessed: false };
  });
}

/* ── Единая очередь заявок на оплату по реквизитам ── */

export async function createRequisitesRequest(input: {
  userId: string;
  kind: RequisitesRequestKind;
  itemId: string;
  title: string;
  amountRub: number;
  meta?: RequisitesRequest['meta'];
}): Promise<RequisitesRequest> {
  return withLock('req-list', async () => {
    const list = (await settingsGet<RequisitesRequest[]>(REQ_LIST_KEY)) ?? [];
    const entry: RequisitesRequest = {
      id: crypto.randomUUID(),
      userId: input.userId,
      kind: input.kind,
      itemId: input.itemId,
      title: input.title.slice(0, 140),
      amountRub: Math.max(0, Math.round(Number(input.amountRub) || 0)),
      ...(input.meta ? { meta: input.meta } : {}),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    await settingsSet(REQ_LIST_KEY, [entry, ...list].slice(0, MAX_REQUISITES_REQUESTS));
    return entry;
  });
}

export async function listRequisitesRequests(statusFilter: 'pending' | 'all' = 'pending'): Promise<RequisitesRequest[]> {
  const list = (await settingsGet<RequisitesRequest[]>(REQ_LIST_KEY)) ?? [];
  const arr = Array.isArray(list) ? list : [];
  if (statusFilter === 'all') return arr;
  return arr.filter((r) => r && r.status === 'pending');
}

export async function getRequisitesRequest(id: string): Promise<RequisitesRequest | null> {
  if (!UUID_RE.test(id)) return null;
  const list = (await settingsGet<RequisitesRequest[]>(REQ_LIST_KEY)) ?? [];
  return (Array.isArray(list) ? list : []).find((r) => r && r.id === id) ?? null;
}

export async function resolveRequisitesRequest(
  id: string,
  nextStatus: 'approved' | 'declined',
): Promise<{ changed: boolean; item: RequisitesRequest | null }> {
  if (!UUID_RE.test(id)) return { changed: false, item: null };
  return withLock('req-list', async () => {
    const list = (await settingsGet<RequisitesRequest[]>(REQ_LIST_KEY)) ?? [];
    const arr = Array.isArray(list) ? [...list] : [];
    const idx = arr.findIndex((r) => r && r.id === id);
    if (idx < 0) return { changed: false, item: null };
    const cur = arr[idx];
    if (cur.status !== 'pending') return { changed: false, item: cur };
    const updated: RequisitesRequest = { ...cur, status: nextStatus, resolvedAt: new Date().toISOString() };
    arr[idx] = updated;
    await settingsSet(REQ_LIST_KEY, arr);
    return { changed: true, item: updated };
  });
}

/* ── Локальное хранилище кредитов публикации и API-баланса (dev / preview fallback) ── */

export async function getLocalPublicationCredits(userId: string): Promise<number> {
  const v = await settingsGet<{ credits: number }>(localPubCreditsKey(userId));
  return Number.isSafeInteger(v?.credits) && v!.credits > 0 ? v!.credits : 0;
}

export async function addLocalPublicationCredits(userId: string, count: number): Promise<number> {
  return withLock(`lp:${userId}`, async () => {
    const cur = await getLocalPublicationCredits(userId);
    const next = Math.max(0, cur + Math.round(count));
    await settingsSet(localPubCreditsKey(userId), { credits: next });
    return next;
  });
}

export interface LocalMarketAccount {
  balanceKopecks: number;
  history: { id: string; amountKopecks: number; kind: string; createdAt: string }[];
}

export async function getLocalMarketAccount(userId: string): Promise<LocalMarketAccount> {
  const raw = await settingsGet<LocalMarketAccount>(localMarketWalletKey(userId));
  return {
    balanceKopecks: Number.isSafeInteger(raw?.balanceKopecks) ? raw!.balanceKopecks : 0,
    history: Array.isArray(raw?.history) ? raw!.history.slice(0, 50) : [],
  };
}

export async function creditLocalMarketAccount(userId: string, amountKopecks: number): Promise<LocalMarketAccount> {
  return withLock(`lm:${userId}`, async () => {
    const cur = await getLocalMarketAccount(userId);
    const entry = {
      id: crypto.randomUUID(),
      amountKopecks: Math.round(amountKopecks),
      kind: 'topup',
      createdAt: new Date().toISOString(),
    };
    const next: LocalMarketAccount = {
      balanceKopecks: cur.balanceKopecks + entry.amountKopecks,
      history: [entry, ...cur.history].slice(0, 50),
    };
    await settingsSet(localMarketWalletKey(userId), next);
    return next;
  });
}

/* ── Списание API напрямую с единого основного баланса ── */

interface UnifiedApiReservation {
  userId: string;
  runId: string;
  model: string;
  reservedKopecks: number;
  chargedKopecks: number | null;
  settled: boolean;
  createdAt: string;
}

export async function hasUnifiedApiReservation(reservationId: string): Promise<boolean> {
  if (!reservationId) return false;
  return Boolean(await settingsGet<UnifiedApiReservation>(unifiedApiResKey(reservationId)));
}

export async function reserveUnifiedApiUsage(
  userId: string,
  reservationId: string,
  runId: string,
  model: string,
  amountKopecks: number,
): Promise<{ ok: boolean }> {
  const amt = Math.max(1, Math.round(Number(amountKopecks) || 0));
  const label = `API: ${String(model || 'модель').slice(0, 90)}`;
  try {
    await debitWallet(userId, amt, 'purchase_api', label, `market-uni-res:${reservationId}`, runId);
  } catch (e: any) {
    if (e?.code === 'insufficient_balance') return { ok: false };
    throw e;
  }
  const rec: UnifiedApiReservation = {
    userId,
    runId,
    model: String(model || '').slice(0, 120),
    reservedKopecks: amt,
    chargedKopecks: null,
    settled: false,
    createdAt: new Date().toISOString(),
  };
  await settingsSet(unifiedApiResKey(reservationId), rec);
  return { ok: true };
}

export async function settleUnifiedApiUsage(
  reservationId: string,
  actualKopecks: number,
): Promise<{ chargedKopecks: number; refundedKopecks: number }> {
  return withLock(`mur:${reservationId}`, async () => {
    const rec = await settingsGet<UnifiedApiReservation>(unifiedApiResKey(reservationId));
    if (!rec) return { chargedKopecks: 0, refundedKopecks: 0 };
    if (rec.settled) {
      return { chargedKopecks: rec.chargedKopecks ?? 0, refundedKopecks: Math.max(0, rec.reservedKopecks - (rec.chargedKopecks ?? 0)) };
    }
    const safeActual = Math.min(rec.reservedKopecks, Math.max(0, Math.round(Number(actualKopecks) || 0)));
    const refund = rec.reservedKopecks - safeActual;
    if (refund > 0) {
      await creditWallet(
        rec.userId,
        refund,
        'refund',
        `Возврат резерва API (${rec.model || 'модель'})`,
        `market-uni-ref:${reservationId}`,
        rec.runId,
      );
    }
    await settingsSet(unifiedApiResKey(reservationId), {
      ...rec,
      chargedKopecks: safeActual,
      settled: true,
    });
    return { chargedKopecks: safeActual, refundedKopecks: refund };
  });
}

export function getUnifiedApiStats(wallet: WalletRecord): {
  spentTodayKopecks: number;
  spentTotalKopecks: number;
  requestsTotal: number;
  history: { id: string; amountKopecks: number; kind: string; title: string; createdAt: string }[];
} {
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  let spentTodayKopecks = 0;
  let spentTotalKopecks = 0;
  let requestsTotal = 0;
  const history: { id: string; amountKopecks: number; kind: string; title: string; createdAt: string }[] = [];
  for (const tx of wallet.transactions) {
    const isApiDebit = tx.kind === 'purchase_api';
    const isApiRefund = tx.kind === 'refund' && /api/i.test(tx.title);
    if (!isApiDebit && !isApiRefund) continue;
    const isToday = Date.parse(tx.createdAt) >= todayStart.getTime();
    if (isApiDebit) {
      const debit = Math.abs(tx.amountKopecks);
      spentTotalKopecks += debit;
      if (isToday) spentTodayKopecks += debit;
      requestsTotal += 1;
    } else if (isApiRefund) {
      const refund = Math.abs(tx.amountKopecks);
      spentTotalKopecks -= refund;
      if (isToday) spentTodayKopecks -= refund;
    }
    history.push({
      id: tx.id,
      amountKopecks: tx.amountKopecks,
      kind: isApiRefund ? 'usage_refund' : 'usage_debit',
      title: tx.title,
      createdAt: tx.createdAt,
    });
  }
  return {
    spentTodayKopecks: Math.max(0, spentTodayKopecks),
    spentTotalKopecks: Math.max(0, spentTotalKopecks),
    requestsTotal,
    history: history.slice(0, 50),
  };
}

/* ── Реферальная программа (15% с каждой покупки приглашённого друга) ── */

function maskDisplayName(u: User): string {
  if (u.username) return `@${u.username}`;
  const first = (u.firstName || '').trim();
  if (first) return first.slice(0, 32);
  return 'Пользователь';
}

export async function getOrCreateReferralCode(userId: string): Promise<string> {
  return withLock(`rc:${userId}`, async () => {
    const existing = await settingsGet<{ code: string }>(refOwnerKey(userId));
    if (existing?.code && REF_CODE_RE.test(existing.code)) return existing.code;

    let code = makeRefCode();
    for (let i = 0; i < 6; i++) {
      const taken = await settingsGet<{ ownerId: string }>(refCodeKey(code));
      if (!taken) break;
      code = makeRefCode();
    }
    await settingsSet(refOwnerKey(userId), { code });
    await settingsSet(refCodeKey(code), { ownerId: userId });
    return code;
  });
}

async function hasReferralCycle(referrerId: string, inviteeId: string): Promise<boolean> {
  let current = referrerId;
  for (let i = 0; i < MAX_REFERRAL_DEPTH; i++) {
    if (current === inviteeId) return true;
    const parent = await settingsGet<{ referrerId: string }>(refByKey(current));
    if (!parent?.referrerId) return false;
    current = parent.referrerId;
  }
  return false;
}

export async function applyReferralCode(
  invitee: User,
  rawCode: string,
): Promise<
  | { ok: true; alreadyApplied?: boolean; referrerName: string }
  | { ok: false; status: number; error: string; message: string }
> {
  const code = rawCode.trim();
  if (!REF_CODE_RE.test(code)) {
    return { ok: false, status: 400, error: 'bad_code', message: 'Некорректная реферальная ссылка.' };
  }

  const ref = await settingsGet<{ ownerId: string }>(refCodeKey(code));
  if (!ref?.ownerId || !UUID_RE.test(ref.ownerId)) {
    return { ok: false, status: 404, error: 'code_not_found', message: 'Реферальный код не найден.' };
  }
  if (ref.ownerId === invitee.id) {
    return { ok: false, status: 400, error: 'self_referral', message: 'Нельзя использовать собственную реферальную ссылку.' };
  }

  const referrer = await getUser(ref.ownerId);
  if (!referrer) {
    return { ok: false, status: 404, error: 'code_not_found', message: 'Пригласивший пользователь не найден.' };
  }

  return withLock(`ra:${invitee.id}`, async () => {
    const existing = await settingsGet<{ referrerId: string; joinedAt: string }>(refByKey(invitee.id));
    if (existing?.referrerId) {
      if (existing.referrerId === referrer.id) {
        return { ok: true, alreadyApplied: true, referrerName: maskDisplayName(referrer) };
      }
      return { ok: false, status: 409, error: 'already_referred', message: 'Вы уже закреплены за другим пригласившим пользователем.' };
    }
    if (await hasReferralCycle(referrer.id, invitee.id)) {
      return { ok: false, status: 400, error: 'referral_cycle', message: 'Нельзя применить эту реферальную ссылку.' };
    }
    const now = new Date().toISOString();
    await settingsSet(refByKey(invitee.id), { referrerId: referrer.id, code, joinedAt: now });

    await withLock(`rl:${referrer.id}`, async () => {
      const list = (await settingsGet<ReferralEntry[]>(refListKey(referrer.id))) ?? [];
      if (!list.some((r) => r.userId === invitee.id)) {
        const entry: ReferralEntry = {
          userId: invitee.id,
          displayName: maskDisplayName(invitee),
          joinedAt: now,
          purchasesCount: 0,
          earnedKopecks: 0,
        };
        await settingsSet(refListKey(referrer.id), [entry, ...list].slice(0, 200));
      }
    });

    return { ok: true, referrerName: maskDisplayName(referrer) };
  });
}

/**
 * Начисляет 15% с покупки приглашённого друга на единый баланс пригласившего.
 * Идемпотентно по orderId — повторный вызов (вебхук/ретрай) не начислит бонус дважды.
 */
export async function awardReferralCommission(
  buyerId: string,
  purchaseAmountKopecks: number,
  purchaseTitle: string,
  orderId: string,
): Promise<{ awarded: boolean; bonusKopecks: number; referrerId?: string }> {
  if (!UUID_RE.test(buyerId) || !orderId) return { awarded: false, bonusKopecks: 0 };
  const amount = Math.round(Number(purchaseAmountKopecks));
  if (!Number.isSafeInteger(amount) || amount <= 0) return { awarded: false, bonusKopecks: 0 };

  const rel = await settingsGet<{ referrerId: string }>(refByKey(buyerId));
  if (!rel?.referrerId || !UUID_RE.test(rel.referrerId) || rel.referrerId === buyerId) {
    return { awarded: false, bonusKopecks: 0 };
  }

  const bonusKopecks = Math.floor((amount * REFERRAL_PERCENT) / 100);
  if (bonusKopecks <= 0) return { awarded: false, bonusKopecks: 0 };

  const [buyer, referrer] = await Promise.all([getUser(buyerId), getUser(rel.referrerId)]);
  if (!referrer || !canAccessNewFeatures(referrer)) {
    return { awarded: false, bonusKopecks: 0 };
  }
  const buyerLabel = buyer ? maskDisplayName(buyer) : 'друг';
  const res = await creditWallet(
    rel.referrerId,
    bonusKopecks,
    'referral_bonus',
    `Реферальный бонус ${REFERRAL_PERCENT}% (${buyerLabel}): ${purchaseTitle}`,
    `ref-bonus:${orderId}`,
    orderId,
  );
  if (!res.applied) return { awarded: false, bonusKopecks: 0 };

  await withLock(`rl:${rel.referrerId}`, async () => {
    const list = (await settingsGet<ReferralEntry[]>(refListKey(rel.referrerId))) ?? [];
    const idx = list.findIndex((r) => r.userId === buyerId);
    if (idx >= 0) {
      const next = [...list];
      next[idx] = {
        ...next[idx],
        purchasesCount: (next[idx].purchasesCount || 0) + 1,
        earnedKopecks: (next[idx].earnedKopecks || 0) + bonusKopecks,
      };
      await settingsSet(refListKey(rel.referrerId), next);
    } else {
      const entry: ReferralEntry = {
        userId: buyerId,
        displayName: buyerLabel,
        joinedAt: new Date().toISOString(),
        purchasesCount: 1,
        earnedKopecks: bonusKopecks,
      };
      await settingsSet(refListKey(rel.referrerId), [entry, ...list].slice(0, 200));
    }
  });

  if (referrer?.tgId && config.botToken) {
    const rubStr = (bonusKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    await sendBotText(referrer.tgId, 'ref_bonus', { amount: String(rubStr), percent: String(REFERRAL_PERCENT), buyer: String(buyerLabel), purchase: String(purchaseTitle) },
    ).catch(() => {});
  }

  return { awarded: true, bonusKopecks, referrerId: rel.referrerId };
}

export async function getReferralStatus(u: User, origin: string): Promise<ReferralStatus> {
  const cleanOrigin = origin.replace(/\/$/, '');
  const code = await getOrCreateReferralCode(u.id);
  const [list, rel, wallet] = await Promise.all([
    settingsGet<ReferralEntry[]>(refListKey(u.id)),
    settingsGet<{ referrerId: string }>(refByKey(u.id)),
    getWallet(u.id),
  ]);
  const referrals = Array.isArray(list) ? list : [];
  return {
    code,
    inviteUrl: `${cleanOrigin}/app?invite=${encodeURIComponent(code)}`,
    percent: REFERRAL_PERCENT,
    totalInvited: referrals.length,
    totalEarnedKopecks: wallet.totalReferralEarnedKopecks,
    hasReferrer: Boolean(rel?.referrerId),
    referrals,
  };
}
