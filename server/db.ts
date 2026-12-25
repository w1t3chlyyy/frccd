import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config, PLANS, ALL_FEATURES, type Plan, type PromoCode } from './config.ts';
import { parseCooldownHours } from './parseCooldown.ts';
import { isRouletteNote, verifyRouletteCode } from './promoSecurity.ts';

export interface User {
  id: string;
  /** Telegram ID. Для аккаунтов, созданных входом по email-коду, — null. */
  tgId: number | null;
  /** Email (вход по одноразовому коду через Supabase Auth). У TG-пользователей — null. */
  email: string | null;
  username: string | null;
  firstName: string;
  createdAt: string;
  subscriptionUntil: string | null;
  /** Тариф, по которому выдана подписка (start/pro/ultra; legacy: month/quarter). */
  planId: string | null;
  /** ID подключения бота (Chat Automation / Business mode, без требования TG Premium).
   *  null = не подключён. Через этот id бот шлёт sendPhoto/sendMessage от имени пользователя. */
  businessConnectionId: string | null;
  /** Premium-статус Telegram (из update.business_connection.user.is_premium).
   *  Может быть false — подключение бота через «Автоматизацию чатов» работает и без Premium. */
  isPremium: boolean;
}

export interface LoginToken {
  token: string;
  createdAt: number;
  userId?: string;
}

export interface SearchRecord {
  id: string;
  userId: string;
  kind: 'maps' | 'tg';
  createdAt: string;
  demo: boolean;
  seed: string;
  query: { niche?: string; cityId?: string; cityLabel?: string; phrase?: string; days?: number };
  stats: Record<string, number>;
  rowsTotal: number;
  /** Первые 3 строки реального провайдера — для замаскированного превью. */
  head?: unknown[];
  /** Только для реальных провайдеров и только если запрошено; демо-строки генерируются на лету. */
  rows?: unknown[];
}

export interface PaymentRecord {
  id: string;
  userId: string;
  planId: string;
  amountRub: number;
  status: 'pending' | 'succeeded' | 'canceled';
  provider: string;
  providerId: string | null;
  createdAt: string;
  paidAt: string | null;
}

export const useSupabase = Boolean(config.supabaseUrl && config.supabaseKey);

let client: SupabaseClient | null = null;
export function sb(): SupabaseClient {
  if (!client) {
    if (!config.supabaseUrl || !config.supabaseKey) {
      throw new Error('Не заданы SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY');
    }
    client = createClient(config.supabaseUrl, config.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

/* ── Fallback in-memory storage (работает автономно, если Supabase не настроен) ── */
const memUsers = new Map<string, User>();
const memTgUsers = new Map<number, string>();
const memEmailUsers = new Map<string, string>();
const memTokens = new Map<string, { token: string; createdAt: number; userId?: string }>();
const memSearches = new Map<string, SearchRecord>();
const memPayments = new Map<string, PaymentRecord>();
const memLimits = new Map<string, { count: number; resetAt: number }>();
const memExpiryNotified = new Map<string, string>();
const memTrialUsage = new Set<string>();
// Local-only fallback. Production uses the database-backed reward queue.
const memSubscriptionRewards = new Map<string, { userId: string; planId: string; days: number; createdAt: number; activated: boolean }>();
function processMemRewards(u: User): User {
  while (!isSubscribed(u)) {
    const next = [...memSubscriptionRewards.values()].find(r => r.userId === u.id && !r.activated);
    if (!next) break;
    const start = Math.max(u.subscriptionUntil ? Date.parse(u.subscriptionUntil) : 0, next.createdAt);
    u = { ...u, planId: next.planId, subscriptionUntil: new Date(start + next.days * 86400_000).toISOString() };
    next.activated = true;
  }
  memUsers.set(u.id, u);
  return u;
}


export function initDb() {
  if (useSupabase) {
    console.log('[db] Подключен Supabase');
  } else {
    console.log('[db] Работаем в автономном in-memory режиме (Supabase не настроен)');
  }
}

function check<T>(r: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (r.error) throw new Error(`[db] ${what}: ${r.error.message}`);
  return (r.data as NonNullable<T>);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

export const newId = () => crypto.randomUUID();

/* ── пользователи ── */

const ADMIN_UNTIL = '2099-12-31T00:00:00.000Z';

export const isAdminTg = (tgId: number | null) => config.adminTgId > 0 && tgId === config.adminTgId;

/** Админу (ADMIN_TG_ID) подписка не нужна: считаем её вечной. В базу это не пишется. */
function withAdmin(u: User): User {
  return isAdminTg(u.tgId) ? { ...u, subscriptionUntil: ADMIN_UNTIL } : u;
}

const userOf = (r: any): User => withAdmin({
  id: r.id,
  tgId: r.tg_id == null ? null : Number(r.tg_id),
  email: r.email ?? null,
  username: r.username,
  firstName: r.first_name,
  createdAt: r.created_at,
  subscriptionUntil: r.subscription_until,
  planId: r.plan_id ?? null,
  businessConnectionId: r.business_connection_id ?? null,
  isPremium: !!r.is_premium,
});

export async function getUser(id: string): Promise<User | null> {
  if (!UUID.test(id)) return null;
  if (useSupabase) {
    const r = await sb().rpc('fracs_process_subscription_rewards', { p_user_id: id });
    const row = check(r, 'getUser.processRewards');
    return row ? userOf(row) : null;
  }
  const mu = memUsers.get(id);
  return mu ? withAdmin(processMemRewards({ ...mu })) : null;
}

export async function upsertTgUser(from: { id: number; username?: string; first_name?: string }): Promise<User> {
  if (useSupabase) {
    const existing = check(await sb().from('users').select('first_name').eq('tg_id', from.id).maybeSingle(), 'upsertTgUser.find');
    const r = await sb()
      .from('users')
      .upsert(
        { tg_id: from.id, username: from.username ?? null, first_name: from.first_name || existing?.first_name || 'Пользователь' },
        { onConflict: 'tg_id' },
      )
      .select('*')
      .single();
    return userOf(check(r, 'upsertTgUser'));
  }

  const existingId = memTgUsers.get(from.id);
  if (existingId && memUsers.has(existingId)) {
    const u = memUsers.get(existingId)!;
    if (from.username !== undefined) u.username = from.username ?? null;
    if (from.first_name) u.firstName = from.first_name;
    return withAdmin({ ...u });
  }

  const id = newId();
  const newUser: User = {
    id,
    tgId: from.id,
    email: null,
    username: from.username ?? null,
    firstName: from.first_name || 'Пользователь',
    createdAt: new Date().toISOString(),
    subscriptionUntil: null,
    planId: null,
    businessConnectionId: null,
    isPremium: false,
  };
  memUsers.set(id, newUser);
  memTgUsers.set(from.id, id);
  return withAdmin({ ...newUser });
}

/**
 * Вход по email-коду: находим пользователя по email или создаём его (tg_id = NULL).
 * Email нормализуется заранее (нижний регистр, trim) в server/auth.ts.
 */
export async function upsertEmailUser(email: string): Promise<User> {
  if (useSupabase) {
    const existing = check(await sb().from('users').select('*').eq('email', email).maybeSingle(), 'upsertEmailUser.find');
    if (existing) return userOf(existing);
    const r = await sb()
      .from('users')
      .insert({ tg_id: null, email, first_name: email.split('@')[0] || 'Пользователь' })
      .select('*')
      .single();
    return userOf(check(r, 'upsertEmailUser'));
  }

  const existingId = memEmailUsers.get(email);
  if (existingId && memUsers.has(existingId)) return withAdmin({ ...memUsers.get(existingId)! });

  const id = newId();
  const newUser: User = {
    id,
    tgId: null,
    email,
    username: null,
    firstName: email.split('@')[0] || 'Пользователь',
    createdAt: new Date().toISOString(),
    subscriptionUntil: null,
    planId: null,
    businessConnectionId: null,
    isPremium: false,
  };
  memUsers.set(id, newUser);
  memEmailUsers.set(email, id);
  return withAdmin({ ...newUser });
}

export const isSubscribed = (u: User) => !!u.subscriptionUntil && Date.parse(u.subscriptionUntil) > Date.now();

/**
 * Коды возможностей, доступных пользователю: админ видит всё, подписчик —
 * возможности своего тарифа (users.plan_id → PLANS[*].features), без тарифа —
 * только base. Гейтятся в /api/app/verify (программа) и /api/training (кабинет).
 */
export async function getActiveFeatures(u: User): Promise<string[]> {
  if (isAdminTg(u.tgId)) return [...ALL_FEATURES];
  if (!isSubscribed(u)) return [];
  if (!u.planId) return ['start'];   // подписчик без тарифа (legacy / /grant без planId) — даём Start, не пустой 'base'
  const plans = await getPlans();
  // Подписки, купленные до перехода на Start/PRO/Ultra: month/quarter = уровень Start.
  const planId = u.planId === 'month' || u.planId === 'quarter' ? 'start' : u.planId;
  const plan = plans.find((p) => p.id === planId);
  return plan?.features ?? ['start'];   // неизвестный/устаревший planId — тоже Start (не пустой base)
}

export async function extendSubscription(userId: string, days: number, planId?: string): Promise<User> {
  const u = await getUser(userId);
  if (!u) throw new Error('user not found');
  if (isAdminTg(u.tgId)) return u; // админу продлевать нечего
  const base = isSubscribed(u) ? Date.parse(u.subscriptionUntil!) : Date.now();
  const until = new Date(base + days * 86400000).toISOString();
  const nextPlanId = planId ?? u.planId ?? 'start';   // Б1: без тарифа — Start, не null (иначе features=['base'], ничего не работает)

  if (useSupabase) {
    const patch: Record<string, unknown> = { subscription_until: until };
    if (planId !== undefined) patch.plan_id = nextPlanId;
    const r = await sb().from('users').update(patch).eq('id', userId).select('*').single();
    return userOf(check(r, 'extendSubscription'));
  }

  const updated: User = { ...u, subscriptionUntil: until, planId: nextPlanId };
  memUsers.set(userId, updated);
  return withAdmin({ ...updated });
}

/** Place a subscription reward behind any active subscription. Source keys deduplicate retries. */
export async function awardSubscriptionReward(userId: string, sourceKey: string, planId: string, days: number): Promise<User> {
  if (!UUID.test(userId) || !sourceKey || !planId || !Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Invalid subscription reward');
  if (useSupabase) {
    const row = check(await sb().rpc('fracs_award_subscription_reward', { p_user_id: userId, p_source_key: sourceKey, p_plan_id: planId, p_days: days }), 'awardSubscriptionReward');
    if (!row) throw new Error('user not found');
    return userOf(row);
  }
  const previous = memSubscriptionRewards.get(sourceKey);
  if (previous && (previous.userId !== userId || previous.planId !== planId || previous.days !== days)) throw new Error('reward source mismatch');
  if (!previous) memSubscriptionRewards.set(sourceKey, { userId, planId, days, createdAt: Date.now(), activated: false });
  const user = await getUser(userId);
  if (!user) { if (!previous) memSubscriptionRewards.delete(sourceKey); throw new Error('user not found'); }
  return user;
}

/** Return queued state for reward source keys belonging to a single user. */
export async function queuedRewardSources(userId: string, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  if (!useSupabase) return new Set(keys.filter(k => { const r = memSubscriptionRewards.get(k); return r?.userId === userId && !r.activated; }));
  const rows = check(await sb().from('fracs_subscription_rewards').select('source_key').eq('user_id', userId).in('source_key', keys).is('activated_at', null), 'queuedRewardSources');
  return new Set((rows || []).map((r: any) => String(r.source_key)));
}

/* ── админ: поиск пользователей и ручное управление подпиской ── */

/** Ищет по UUID, числовому Telegram ID, email или @username (без учёта регистра). */
export async function findUser(q: string): Promise<User | null> {
  const s = q.trim().replace(/^@/, '');
  if (!s) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) {
    return await getUser(s);
  }
  const byId = /^\d+$/.test(s);
  const byEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.toLowerCase());
  if (useSupabase) {
    const base = sb().from('users').select('*');
    const r = byId
      ? await base.eq('tg_id', Number(s)).maybeSingle()
      : byEmail
        ? await base.eq('email', s.toLowerCase()).maybeSingle()
        : await base.ilike('username', s.replace(/[%_]/g, '\\$&')).limit(1).maybeSingle();
    const row = check(r as any, 'findUser');
    return row ? userOf(row) : null;
  }
  for (const u of memUsers.values()) {
    if (byId ? String(u.tgId) === s : byEmail ? (u.email || '').toLowerCase() === s.toLowerCase() : (u.username || '').toLowerCase() === s.toLowerCase()) return withAdmin({ ...u });
  }
  return null;
}

/** Задаёт срок подписки напрямую (null — снять). */
export async function setSubscription(userId: string, until: string | null): Promise<User> {
  if (useSupabase) {
    const r = await sb().from('users').update({ subscription_until: until }).eq('id', userId).select('*').single();
    return userOf(check(r, 'setSubscription'));
  }
  const u = memUsers.get(userId);
  if (!u) throw new Error('user not found');
  u.subscriptionUntil = until;
  return withAdmin({ ...u });
}

export async function listRecentUsers(limit = 10): Promise<User[]> {
  if (useSupabase) {
    const r = await sb().from('users').select('*').order('created_at', { ascending: false }).limit(limit);
    return (check(r, 'listRecentUsers') || []).map(userOf);
  }
  return [...memUsers.values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit)
    .map((u) => withAdmin({ ...u }));
}

/** Поиск пользователей по имени, username, email или Telegram ID (для админ-панели). */
export async function searchUsers(rawQuery: string, limit = 100): Promise<User[]> {
  const q = rawQuery.trim().replace(/^@/, '');
  if (!q) return listRecentUsers(limit);
  if (UUID.test(q)) {
    const u = await getUser(q);
    return u ? [u] : [];
  }
  const safeLimit = Math.min(Math.max(1, Math.round(limit) || 100), 200);
  if (useSupabase) {
    const isNumeric = /^\d+$/.test(q);
    if (isNumeric && Number.isSafeInteger(Number(q))) {
      const r = await sb().from('users').select('*').eq('tg_id', Number(q)).limit(safeLimit);
      return (check(r, 'searchUsers') || []).map(userOf);
    }
    const escaped = q.replace(/[\\%_,()]/g, '');
    if (!escaped) return [];
    const pattern = `*${escaped}*`;
    const r = await sb()
      .from('users')
      .select('*')
      .or(`username.ilike.${pattern},first_name.ilike.${pattern},email.ilike.${pattern}`)
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    return (check(r, 'searchUsers') || []).map(userOf);
  }
  const low = q.toLowerCase();
  return [...memUsers.values()]
    .filter((u) =>
      String(u.tgId || '').includes(low) ||
      (u.username || '').toLowerCase().includes(low) ||
      (u.firstName || '').toLowerCase().includes(low) ||
      (u.email || '').toLowerCase().includes(low),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, safeLimit)
    .map((u) => withAdmin({ ...u }));
}

/* ── токены входа через бота ── */

const TOKEN_MS = 10 * 60_000;

export async function createLoginToken(token: string) {
  if (useSupabase) {
    await sb().from('login_tokens').delete().lt('created_at', ago(TOKEN_MS));
    check(await sb().from('login_tokens').insert({ token }), 'createLoginToken');
    return;
  }
  const now = Date.now();
  for (const [k, v] of memTokens.entries()) {
    if (now - v.createdAt > TOKEN_MS) memTokens.delete(k);
  }
  memTokens.set(token, { token, createdAt: now });
}

export async function getLoginToken(token: string): Promise<LoginToken | null> {
  if (useSupabase) {
    const row = check(await sb().from('login_tokens').select('*').eq('token', token).maybeSingle(), 'getLoginToken');
    if (!row || Date.now() - Date.parse(row.created_at) > TOKEN_MS) return null;
    return { token: row.token, createdAt: Date.parse(row.created_at), userId: row.user_id ?? undefined };
  }
  const entry = memTokens.get(token);
  if (!entry || Date.now() - entry.createdAt > TOKEN_MS) return null;
  return { ...entry };
}

/** Привязывает свежий непривязанный токен к пользователю. false — токен устарел или уже занят. */
export async function bindLoginToken(token: string, userId: string): Promise<boolean> {
  if (useSupabase) {
    const r = await sb()
      .from('login_tokens')
      .update({ user_id: userId })
      .eq('token', token)
      .is('user_id', null)
      .gt('created_at', ago(TOKEN_MS))
      .select('token');
    return (check(r, 'bindLoginToken') || []).length > 0;
  }
  const entry = memTokens.get(token);
  if (!entry || Date.now() - entry.createdAt > TOKEN_MS || entry.userId) return false;
  entry.userId = userId;
  return true;
}

/** Одноразово забирает привязанный токен: возвращает userId или null. */
export async function takeLoginToken(token: string): Promise<string | null> {
  if (useSupabase) {
    const r = await sb().from('login_tokens').delete().eq('token', token).not('user_id', 'is', null).select('user_id');
    const rows = check(r, 'takeLoginToken') || [];
    return rows[0]?.user_id ?? null;
  }
  const entry = memTokens.get(token);
  if (!entry || !entry.userId) return null;
  memTokens.delete(token);
  return entry.userId;
}

/* ── поиски ── */

const SEARCH_COLS = 'id,user_id,kind,created_at,demo,seed,query,stats,rows_total,head';

const searchOf = (r: any): SearchRecord => ({
  id: r.id,
  userId: r.user_id,
  kind: r.kind,
  createdAt: r.created_at,
  demo: r.demo,
  seed: r.seed,
  query: r.query ?? {},
  stats: r.stats ?? {},
  rowsTotal: r.rows_total ?? 0,
  head: r.head ?? undefined,
  rows: r.rows ?? undefined,
});

export async function insertSearch(rec: SearchRecord) {
  if (useSupabase) {
    check(
      await sb().from('searches').insert({
        id: rec.id,
        user_id: rec.userId,
        kind: rec.kind,
        created_at: rec.createdAt,
        demo: rec.demo,
        seed: rec.seed,
        query: rec.query,
        stats: rec.stats,
        rows_total: rec.rowsTotal,
        head: rec.head ?? null,
        rows: rec.rows ?? null,
      }),
      'insertSearch',
    );
    return;
  }
  memSearches.set(rec.id, { ...rec });
}

export async function countSearchesSince(userId: string, sinceMs: number): Promise<number> {
  if (useSupabase) {
    const r = await sb().from('searches').select('id', { count: 'exact', head: true }).eq('user_id', userId).gt('created_at', ago(sinceMs));
    if (r.error) throw new Error(`[db] countSearchesSince: ${r.error.message}`);
    return r.count ?? 0;
  }
  const threshold = Date.now() - sinceMs;
  let count = 0;
  for (const s of memSearches.values()) {
    if (s.userId === userId && Date.parse(s.createdAt) > threshold) count++;
  }
  return count;
}

export async function hasUsedTrial(userId: string, kind: SearchRecord['kind']): Promise<boolean> {
  if (useSupabase) {
    const r = await sb().from('trial_usage').select('user_id').eq('user_id', userId).eq('kind', kind).maybeSingle();
    return !!check(r, 'hasUsedTrial');
  }
  return memTrialUsage.has(`${userId}:${kind}`);
}

/** Атомарно резервирует одноразовый пробный поиск. false означает, что он уже использован. */
export async function claimTrial(userId: string, kind: SearchRecord['kind']): Promise<boolean> {
  if (useSupabase) {
    const r = await sb().from('trial_usage').insert({ user_id: userId, kind }).select('user_id');
    if (r.error?.code === '23505') return false;
    if (r.error) throw new Error(`[db] claimTrial: ${r.error.message}`);
    return (r.data || []).length > 0;
  }
  const key = `${userId}:${kind}`;
  if (memTrialUsage.has(key)) return false;
  memTrialUsage.add(key);
  return true;
}

export async function recentSearches(userId: string, kind: SearchRecord['kind'], sinceMs: number): Promise<SearchRecord[]> {
  if (useSupabase) {
    const r = await sb().from('searches').select(SEARCH_COLS).eq('user_id', userId).eq('kind', kind).gt('created_at', ago(sinceMs)).order('created_at', { ascending: false }).limit(100);
    return (check(r, 'recentSearches') || []).map(searchOf);
  }
  const threshold = Date.now() - sinceMs;
  return Array.from(memSearches.values())
    .filter((s) => s.userId === userId && s.kind === kind && Date.parse(s.createdAt) > threshold)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 100);
}

export async function listSearches(userId: string, kind: SearchRecord['kind'], limit: number): Promise<SearchRecord[]> {
  if (useSupabase) {
    const r = await sb().from('searches').select(SEARCH_COLS).eq('user_id', userId).eq('kind', kind).order('created_at', { ascending: false }).limit(limit);
    return (check(r, 'listSearches') || []).map(searchOf);
  }
  return Array.from(memSearches.values())
    .filter((s) => s.userId === userId && s.kind === kind)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);
}

export async function getSearch(id: string, userId: string, withRows = false): Promise<SearchRecord | null> {
  if (!UUID.test(id)) return null;
  if (useSupabase) {
    const cols = withRows ? SEARCH_COLS + ',rows' : SEARCH_COLS;
    const r = await sb().from('searches').select(cols).eq('id', id).eq('user_id', userId).maybeSingle();
    const row = check(r, 'getSearch');
    return row ? searchOf(row) : null;
  }
  const s = memSearches.get(id);
  if (!s || s.userId !== userId) return null;
  if (!withRows && s.rows) {
    const { rows: _, ...rest } = s;
    return rest as SearchRecord;
  }
  return s;
}

/* ── платежи ── */

const payOf = (r: any): PaymentRecord => ({
  id: r.id,
  userId: r.user_id,
  planId: r.plan_id,
  amountRub: r.amount_rub,
  status: r.status,
  provider: r.provider,
  providerId: r.provider_id,
  createdAt: r.created_at,
  paidAt: r.paid_at,
});

export async function insertPayment(p: PaymentRecord) {
  if (useSupabase) {
    check(
      await sb().from('payments').insert({
        id: p.id, user_id: p.userId, plan_id: p.planId, amount_rub: p.amountRub, status: p.status,
        provider: p.provider, provider_id: p.providerId, created_at: p.createdAt, paid_at: p.paidAt,
      }),
      'insertPayment',
    );
    return;
  }
  memPayments.set(p.id, { ...p });
}

export async function setPaymentProviderId(id: string, providerId: string) {
  if (useSupabase) {
    check(await sb().from('payments').update({ provider_id: providerId }).eq('id', id), 'setPaymentProviderId');
    return;
  }
  const p = memPayments.get(id);
  if (p) p.providerId = providerId;
}

export async function findPaymentByProviderId(providerId: string): Promise<PaymentRecord | null> {
  if (useSupabase) {
    const row = check(await sb().from('payments').select('*').eq('provider_id', providerId).maybeSingle(), 'findPayment');
    return row ? payOf(row) : null;
  }
  for (const p of memPayments.values()) {
    if (p.providerId === providerId) return { ...p };
  }
  return null;
}

export async function cancelPayment(id: string) {
  if (useSupabase) {
    check(await sb().from('payments').update({ status: 'canceled' }).eq('id', id).eq('status', 'pending'), 'cancelPayment');
    return;
  }
  const p = memPayments.get(id);
  if (p && p.status === 'pending') p.status = 'canceled';
}

/** Подписка, подтверждённый платёж и событие CRM фиксируются одной транзакцией. */
export async function activatePaidSubscription(id: string, days: number, extend: boolean, gift: boolean, recordCrm: boolean): Promise<User | null> {
  if (!useSupabase) throw new Error('Для интеграции CRM нужен Supabase');
  const r = await sb().rpc('fracs_activate_paid_subscription_v3', {p_payment_id:id,p_days:days,p_extend:extend,p_gift:gift,p_record_crm:recordCrm});
  const row = check(r, 'activatePaidSubscription');
  return row ? userOf(row) : null;
}

/** Атомарно переводит платёж pending → succeeded. null — уже обработан (идемпотентность). */
export async function claimPayment(id: string): Promise<PaymentRecord | null> {
  if (useSupabase) {
    const r = await sb().from('payments').update({ status: 'succeeded', paid_at: new Date().toISOString() }).eq('id', id).eq('status', 'pending').select('*');
    const rows = check(r, 'claimPayment') || [];
    return rows[0] ? payOf(rows[0]) : null;
  }
  const p = memPayments.get(id);
  if (p && p.status === 'pending') {
    p.status = 'succeeded';
    p.paidAt = new Date().toISOString();
    return { ...p };
  }
  return null;
}

export async function revertPayment(id: string) {
  if (useSupabase) {
    await sb().from('payments').update({ status: 'pending', paid_at: null }).eq('id', id);
    return;
  }
  const p = memPayments.get(id);
  if (p) {
    p.status = 'pending';
    p.paidAt = null;
  }
}

/* ── лимиты ── */

/** true — можно, false — лимит исчерпан.
 *
 * `failClosed=true` переводит сбой счётчика (например, падение Supabase) в «запретить»,
 * а не в «пропустить». Используется для чувствительных лимитов: `auth:*` (перебор
 * токенов входа) и `app-verify:*` (перебор ключей лицензии). Для прочих оставляем
 * `failClosed=false`, чтобы не блокировать пользователей из-за временного сбоя БД. */
export async function rateLimit(key: string, max: number, windowMs: number, failClosed = false): Promise<boolean> {
  if (useSupabase) {
    const r = await sb().rpc('rate_limit', { p_key: key, p_max: max, p_window_ms: windowMs });
    if (r.error) {
      console.error('[db] rateLimit:', r.error.message);
      return !failClosed;
    }
    return r.data === true;
  }

  const now = Date.now();
  const entry = memLimits.get(key);
  if (!entry || now > entry.resetAt) {
    memLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count++;
  return true;
}

/** Потребляет `cost` единиц сложности из оконного бюджета `key` (таблица `rate_limits`).
 *  Позволяет оценивать лимит Fracs AI по сложности задачи, а не плоским числом запросов.
 *  В Supabase списание атомарное — через RPC budget_consume (supabase/schema.sql):
 *  параллельные запросы не могут превысить max (select-then-upsert имел TOCTOU). */
export async function consumeBudgetWindow(
  key: string,
  cost: number,
  max: number,
  windowMs: number,
  failClosed = true,
): Promise<{ allowed: boolean; used: number; resetAt: number }> {
  const safeCost = Math.max(1, Math.round(cost));
  const now = Date.now();
  if (useSupabase) {
    try {
      const r = await sb().rpc('budget_consume', { p_key: key, p_cost: safeCost, p_max: max, p_window_ms: windowMs });
      if (r.error) throw new Error(r.error.message);
      const d = Array.isArray(r.data) ? r.data[0] : r.data;
      if (!d || typeof d.allowed !== 'boolean') throw new Error('budget_consume: bad payload');
      return { allowed: d.allowed, used: Math.max(0, Number(d.used) || 0), resetAt: Date.parse(d.reset_at) || now + windowMs };
    } catch (e: any) {
      const msg = String(e?.message || e);
      // RPC ещё не развёрнут (миграция не применена) — работаем по старой схеме.
      if (!/budget_consume|function|schema cache/i.test(msg)) {
        console.error('[db] consumeBudgetWindow:', msg);
        return { allowed: !failClosed, used: 0, resetAt: now + windowMs };
      }
      return await legacyConsumeBudgetWindow(key, safeCost, max, windowMs, failClosed);
    }
  }
  return legacyConsumeBudgetWindow(key, safeCost, max, windowMs, failClosed);
}

/** Прежняя логика (select-then-upsert) — fallback, если RPC budget_consume не развёрнут. */
async function legacyConsumeBudgetWindow(
  key: string,
  safeCost: number,
  max: number,
  windowMs: number,
  failClosed: boolean,
): Promise<{ allowed: boolean; used: number; resetAt: number }> {
  const now = Date.now();
  if (useSupabase) {
    try {
      const r = await sb().from('rate_limits').select('n,reset_at').eq('key', key).maybeSingle();
      if (r.error) throw new Error(r.error.message);
      const existing = r.data;
      const resetMs = existing?.reset_at ? Date.parse(existing.reset_at) : 0;
      const expired = !existing || !Number.isFinite(resetMs) || resetMs <= now;
      const current = expired ? 0 : Math.max(0, Number(existing.n) || 0);
      if (current + safeCost > max) {
        return { allowed: false, used: current, resetAt: expired ? now + windowMs : resetMs };
      }
      const nextUsed = current + safeCost;
      const nextReset = expired ? new Date(now + windowMs).toISOString() : existing!.reset_at;
      const up = await sb()
        .from('rate_limits')
        .upsert({ key, n: nextUsed, reset_at: nextReset }, { onConflict: 'key' });
      if (up.error) throw new Error(up.error.message);
      return { allowed: true, used: nextUsed, resetAt: Date.parse(nextReset) };
    } catch (e: any) {
      console.error('[db] consumeBudgetWindow:', e?.message || e);
      return { allowed: !failClosed, used: 0, resetAt: now + windowMs };
    }
  }
  const entry = memLimits.get(key);
  if (!entry || now > entry.resetAt) {
    if (safeCost > max) return { allowed: false, used: 0, resetAt: now + windowMs };
    const resetAt = now + windowMs;
    memLimits.set(key, { count: safeCost, resetAt });
    return { allowed: true, used: safeCost, resetAt };
  }
  if (entry.count + safeCost > max) {
    return { allowed: false, used: entry.count, resetAt: entry.resetAt };
  }
  entry.count += safeCost;
  return { allowed: true, used: entry.count, resetAt: entry.resetAt };
}

export async function getBudgetWindow(key: string): Promise<{ used: number; resetAt: number }> {
  const now = Date.now();
  if (useSupabase) {
    try {
      const r = await sb().from('rate_limits').select('n,reset_at').eq('key', key).maybeSingle();
      if (!r.error && r.data) {
        const resetMs = Date.parse(r.data.reset_at);
        if (Number.isFinite(resetMs) && resetMs > now) {
          return { used: Math.max(0, Number(r.data.n) || 0), resetAt: resetMs };
        }
      }
    } catch {
      /* fallback 0 */
    }
    return { used: 0, resetAt: 0 };
  }
  const entry = memLimits.get(key);
  if (!entry || now > entry.resetAt) return { used: 0, resetAt: 0 };
  return { used: entry.count, resetAt: entry.resetAt };
}

export async function refundBudgetWindow(key: string, cost: number): Promise<void> {
  const safeCost = Math.max(1, Math.round(cost));
  const now = Date.now();
  if (useSupabase) {
    try {
      // Атомарный возврат через RPC (supabase/schema.sql); при отсутствии RPC — старый путь.
      const r = await sb().rpc('budget_refund', { p_key: key, p_cost: safeCost });
      if (!r.error) return;
      const msg = String((r.error as any)?.message || r.error);
      if (!/budget_refund|function|schema cache/i.test(msg)) return;
    } catch {
      /* ignore refund error */
    }
    try {
      const r = await sb().from('rate_limits').select('n,reset_at').eq('key', key).maybeSingle();
      if (r.error || !r.data) return;
      const resetMs = Date.parse(r.data.reset_at);
      if (!Number.isFinite(resetMs) || resetMs <= now) return;
      const next = Math.max(0, (Number(r.data.n) || 0) - safeCost);
      await sb().from('rate_limits').update({ n: next }).eq('key', key);
    } catch {
      /* ignore refund error */
    }
    return;
  }
  const entry = memLimits.get(key);
  if (entry && now <= entry.resetAt) {
    entry.count = Math.max(0, entry.count - safeCost);
  }
}

/* ── учёт расходов Fracs AI (таблица ai_usage, supabase/ai_usage.sql) ── */

export interface AiUsageDay { userRequests: number; userCostUsd: number; userTokens: number; totalRequests: number; totalCostUsd: number; totalTokens: number }
const memAiUsage = new Map<string, { requests: number; tokens: number; cost: number }>(); // ключ `${день}|${userId}`
const utcDay = () => new Date().toISOString().slice(0, 10);

/** Расходы за текущие сутки (UTC): по пользователю и по всем. Бросает ошибку при сбое — вызывающий закрывает доступ. */
export async function aiUsageToday(userId: string): Promise<AiUsageDay> {
  const day = utcDay();
  const out: AiUsageDay = { userRequests: 0, userCostUsd: 0, userTokens: 0, totalRequests: 0, totalCostUsd: 0, totalTokens: 0 };
  if (useSupabase) {
    const r = await sb().from('ai_usage').select('user_id,requests,tokens,cost_usd').eq('day', day).limit(20000);
    if (r.error) throw new Error(`[db] aiUsageToday: ${r.error.message}`);
    for (const row of r.data ?? []) {
      out.totalRequests += Number(row.requests) || 0;
      out.totalCostUsd += Number(row.cost_usd) || 0;
      out.totalTokens += Number(row.tokens) || 0;
      if (row.user_id === userId) {
        out.userRequests += Number(row.requests) || 0;
        out.userCostUsd += Number(row.cost_usd) || 0;
        out.userTokens += Number(row.tokens) || 0;
      }
    }
    return out;
  }
  for (const [k, v] of memAiUsage) {
    if (!k.startsWith(day + '|')) continue;
    out.totalRequests += v.requests; out.totalCostUsd += v.cost; out.totalTokens += v.tokens;
    if (k === `${day}|${userId}`) { out.userRequests += v.requests; out.userCostUsd += v.cost; out.userTokens += v.tokens; }
  }
  return out;
}

export async function aiUsageAdd(userId: string, tokens: number, costUsd: number): Promise<void> {
  if (useSupabase) {
    const r = await sb().rpc('ai_usage_add', { p_user: userId, p_tokens: Math.round(tokens), p_cost: costUsd });
    if (r.error) throw new Error(`[db] aiUsageAdd: ${r.error.message}`);
    return;
  }
  const k = `${utcDay()}|${userId}`;
  const v = memAiUsage.get(k) ?? { requests: 0, tokens: 0, cost: 0 };
  memAiUsage.set(k, { requests: v.requests + 1, tokens: v.tokens + tokens, cost: v.cost + costUsd });
}

/* ── баланс токенов Fracs AI (таблица ai_tokens, supabase/ai_tokens.sql) ──
   Купленные пакеты — разовая покупка поверх подписки, не истекают с подпиской.
   Расход списывается только в объёме, превышающем дневную включённую квоту. */

const memAiTokens = new Map<string, number>();

/** Остаток купленных токенов пользователя. Бросает ошибку при сбое — вызывающий закрывает доступ. */
export async function aiTokensGet(userId: string): Promise<number> {
  if (useSupabase) {
    const r = await sb().from('ai_tokens').select('balance').eq('user_id', userId).maybeSingle();
    if (r.error) throw new Error(`[db] aiTokensGet: ${r.error.message}`);
    return Math.max(0, Math.round(Number(r.data?.balance) || 0));
  }
  return Math.max(0, Math.round(memAiTokens.get(userId) || 0));
}

export async function aiTokensAdd(userId: string, tokens: number): Promise<void> {
  const n = Math.round(tokens);
  if (n <= 0) return;
  if (useSupabase) {
    const r = await sb().rpc('ai_tokens_add', { p_user: userId, p_tokens: n });
    if (r.error) throw new Error(`[db] aiTokensAdd: ${r.error.message}`);
    return;
  }
  memAiTokens.set(userId, (memAiTokens.get(userId) || 0) + n);
}

/** Списать токены (не уходит в минус). */
export async function aiTokensSpend(userId: string, tokens: number): Promise<void> {
  const n = Math.round(tokens);
  if (n <= 0) return;
  if (useSupabase) {
    const r = await sb().rpc('ai_tokens_spend', { p_user: userId, p_tokens: n });
    if (r.error) throw new Error(`[db] aiTokensSpend: ${r.error.message}`);
    return;
  }
  memAiTokens.set(userId, Math.max(0, (memAiTokens.get(userId) || 0) - n));
}

/* ── демо-страницы (видеообзор по QR), таблица demos — supabase/demos.sql ── */

const memDemos = new Map<string, { userId: string; html: string; at: number }>();
const DEMO_TTL_DAYS = 45;

export async function demoCreate(userId: string, html: string, slug?: string): Promise<string> {
  // Свой slug — транслитерация, 3-48 символов [a-z0-9-]; демо открывается по fracs.pro/v/<slug>.
  // Если занят ДРУГИМ пользователем — ошибка 'slug_taken' (409). Своим — перезаписывается (новая версия макета).
  const want = slug && /^[a-z0-9-]{3,48}$/.test(slug) ? slug : '';
  if (want) {
    if (useSupabase) {
      const ex = await sb().from('demos').select('user_id').eq('id', want).gt('created_at', ago(DEMO_TTL_DAYS * 86400_000)).maybeSingle();
      if (ex.data && ex.data.user_id !== userId) throw new Error('slug_taken');
      const r = await sb().from('demos').upsert({ id: want, user_id: userId, size: html.length, html }, { onConflict: 'id' }).select('id').single();
      if (r.error) throw new Error(`[db] demoCreate: ${r.error.message}`);
      return want;
    }
    memDemos.set(want, { userId, html, at: Date.now() });
    return want;
  }
  const id = crypto.randomBytes(9).toString('base64url');
  if (useSupabase) {
    const r = await sb().from('demos').insert({ id, user_id: userId, size: html.length, html });
    if (r.error) throw new Error(`[db] demoCreate: ${r.error.message}`);
    return id;
  }
  memDemos.set(id, { userId, html, at: Date.now() });
  return id;
}

export async function demoGet(id: string): Promise<string | null> {
  if (useSupabase) {
    const r = await sb().from('demos').select('html').eq('id', id).gt('created_at', ago(DEMO_TTL_DAYS * 86400_000)).maybeSingle();
    if (r.error) throw new Error(`[db] demoGet: ${r.error.message}`);
    return r.data?.html ?? null;
  }
  const d = memDemos.get(id);
  return d && Date.now() - d.at < DEMO_TTL_DAYS * 86400_000 ? d.html : null;
}

export async function demoCounts(userId: string): Promise<{ day: number; total: number }> {
  if (useSupabase) {
    const q = (since: number) => sb().from('demos').select('id', { count: 'exact', head: true }).eq('user_id', userId).gt('created_at', ago(since));
    const [d, t] = await Promise.all([q(86400_000), q(DEMO_TTL_DAYS * 86400_000)]);
    if (d.error || t.error) throw new Error(`[db] demoCounts: ${(d.error || t.error)!.message}`);
    return { day: d.count ?? 0, total: t.count ?? 0 };
  }
  let day = 0, total = 0;
  for (const v of memDemos.values()) if (v.userId === userId) { total++; if (Date.now() - v.at < 86400_000) day++; }
  return { day, total };
}

/* ── База: сохранённые карточки после парсинга (таблица cards — supabase/cards.sql) ──
   Старт — только сохранение карточек; PRO — видно владельцев (owner в data) и кнопка
   «собрать макет» (сборка только через СВОЙ AI API-ключ); Ultra — то же на встроенном
   Fracs AI + после сборки «отправить открытку» через Telegram Business. */

export interface CardRecord {
  id: string;
  userId: string;
  createdAt: string;
  /** Данные карточки 2ГИС/Яндекс: {name, address, city, rubrics, contacts, owner, url, rating, ...}. */
  data: any;
  /** base64 PNG открытки (после сборки макета AI-агентом). null = макет ещё не собран. */
  postcardData: string | null;
  /** Slug видеообзора (review.html) — публикуется AI-агентом через /api/app/demo. */
  demoSlug: string | null;
  postcardBuilt: boolean;
}

const memCards = new Map<string, CardRecord>();

const cardOf = (r: any): CardRecord => ({
  id: r.id,
  userId: r.user_id,
  createdAt: r.created_at,
  data: r.data,
  postcardData: r.postcard_data ?? null,
  demoSlug: r.demo_slug ?? null,
  postcardBuilt: !!r.postcard_built,
});

export async function cardSave(userId: string, data: any): Promise<string> {
  const id = newId();
  if (useSupabase) {
    const r = await sb().from('cards').insert({ id, user_id: userId, data }).select('id').single();
    if (r.error) throw new Error(`[db] cardSave: ${r.error.message}`);
    return id;
  }
  memCards.set(id, { id, userId, createdAt: new Date().toISOString(), data, postcardData: null, demoSlug: null, postcardBuilt: false });
  return id;
}

export async function cardList(userId: string): Promise<CardRecord[]> {
  if (useSupabase) {
    const r = await sb().from('cards').select('*').eq('user_id', userId).order('created_at', { ascending: false });
    if (r.error) throw new Error(`[db] cardList: ${r.error.message}`);
    return (r.data || []).map(cardOf);
  }
  return [...memCards.values()].filter((c) => c.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function cardGet(id: string, userId: string): Promise<CardRecord | null> {
  if (useSupabase) {
    const r = await sb().from('cards').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (r.error) throw new Error(`[db] cardGet: ${r.error.message}`);
    return r.data ? cardOf(r.data) : null;
  }
  const c = memCards.get(id);
  return c && c.userId === userId ? c : null;
}

export async function cardDelete(id: string, userId: string): Promise<void> {
  if (useSupabase) {
    const r = await sb().from('cards').delete().eq('id', id).eq('user_id', userId);
    if (r.error) throw new Error(`[db] cardDelete: ${r.error.message}`);
    return;
  }
  const c = memCards.get(id);
  if (c && c.userId === userId) memCards.delete(id);
}

export async function cardSetPostcard(id: string, userId: string, pngBase64: string, demoSlug: string | null): Promise<void> {
  if (useSupabase) {
    const r = await sb().from('cards').update({ postcard_data: pngBase64, ...(demoSlug ? {demo_slug: demoSlug} : {}), postcard_built: true }).eq('id', id).eq('user_id', userId).select('id').maybeSingle();
    if (r.error) throw new Error(`[db] cardSetPostcard: ${r.error.message}`);
    if (!r.data) throw new Error('Карточка не найдена');
    return;
  }
  const c = memCards.get(id);
  if (!c || c.userId !== userId) throw new Error('Карточка не найдена');
  c.postcardData = pngBase64; if (demoSlug) c.demoSlug = demoSlug; c.postcardBuilt = true;
}

/* ── Telegram Chat Automation / Business: подключение бота к личному аккаунту (без требования TG Premium) ──
   Пользователь подключает бота Fracs (config.botToken, Business Mode включён в @BotFather)
   в настройках Telegram → Автоматизация чатов (или Telegram Business → Чат-боты).
   Telegram шлёт webhook update.business_connection с {id, user:{id,is_premium}, is_enabled}.
   Сохраняем business_connection_id и is_premium (может быть false) по tgId. ── */

export async function getBusinessConnection(userId: string): Promise<{ connectionId: string | null; isPremium: boolean }> {
  const u = await getUser(userId);
  return { connectionId: u?.businessConnectionId ?? null, isPremium: !!u?.isPremium };
}

export async function setBusinessConnection(tgId: number, connectionId: string, isPremium: boolean): Promise<void> {
  if (useSupabase) {
    const r = await sb().from('users').update({ business_connection_id: connectionId, is_premium: isPremium }).eq('tg_id', tgId);
    if (r.error) throw new Error(`[db] setBusinessConnection: ${r.error.message}`);
    return;
  }
  for (const [, u] of memUsers.entries()) {
    if (u.tgId === tgId) { u.businessConnectionId = connectionId; u.isPremium = isPremium; }
  }
}

export async function clearBusinessConnection(tgId: number): Promise<void> {
  if (useSupabase) {
    const r = await sb().from('users').update({ business_connection_id: null, is_premium: false }).eq('tg_id', tgId);
    if (r.error) throw new Error(`[db] clearBusinessConnection: ${r.error.message}`);
    return;
  }
  for (const [, u] of memUsers.entries()) {
    if (u.tgId === tgId) { u.businessConnectionId = null; u.isPremium = false; }
  }
}

/* ── обслуживание (cron) ── */

export async function cleanup(retentionDays: number) {
  if (useSupabase) {
    const c = sb();
    await c.from('login_tokens').delete().lt('created_at', ago(TOKEN_MS));
    await c.from('rate_limits').delete().lt('reset_at', new Date().toISOString());
    await c.from('searches').delete().lt('created_at', ago(retentionDays * 86400_000));
    await c.from('demos').delete().lt('created_at', ago(DEMO_TTL_DAYS * 86400_000));
    if (process.env.FRACS_PUBLISH_ENABLED === 'true') {
      const expired = await c.from('published_sites').delete().lt('expires_at', new Date().toISOString());
      if (expired.error) console.error('[cleanup] published sites:', expired.error.message);
    }
    return;
  }
  const now = Date.now();
  for (const [k, v] of memTokens.entries()) {
    if (now - v.createdAt > TOKEN_MS) memTokens.delete(k);
  }
  for (const [k, v] of memLimits.entries()) {
    if (now > v.resetAt) memLimits.delete(k);
  }
  const threshold = now - retentionDays * 86400_000;
  for (const [k, s] of memSearches.entries()) {
    if (Date.parse(s.createdAt) < threshold) memSearches.delete(k);
  }
}

/** Подписки, которые кончаются в ближайшие 3 дня и по которым ещё не напоминали. Админ не в списке. */
export async function usersToRemind(): Promise<(User & { notifiedFor: string | null })[]> {
  const now = new Date().toISOString();
  const soon = new Date(Date.now() + 3 * 86400_000).toISOString();
  if (useSupabase) {
    const r = await sb().from('users').select('*').gt('subscription_until', now).lt('subscription_until', soon);
    return (check(r, 'usersToRemind') || [])
      .filter((x: any) => !isAdminTg(Number(x.tg_id)) && x.expiry_notified_for !== x.subscription_until)
      .map((x: any) => ({ ...userOf(x), notifiedFor: x.expiry_notified_for }));
  }
  const result: (User & { notifiedFor: string | null })[] = [];
  for (const u of memUsers.values()) {
    if (isAdminTg(u.tgId)) continue;
    if (u.subscriptionUntil && u.subscriptionUntil > now && u.subscriptionUntil < soon) {
      const notified = memExpiryNotified.get(u.id) ?? null;
      if (notified !== u.subscriptionUntil) {
        result.push({ ...u, notifiedFor: notified });
      }
    }
  }
  return result;
}

export async function markReminded(userId: string, until: string) {
  if (useSupabase) {
    await sb().from('users').update({ expiry_notified_for: until }).eq('id', userId);
    return;
  }
  memExpiryNotified.set(userId, until);
}

export async function ping(): Promise<boolean> {
  if (useSupabase) {
    const r = await sb().from('users').select('id', { head: true, count: 'exact' }).limit(1);
    return !r.error;
  }
  return true;
}

/* ── тарифы (редактируются через админку в Telegram) ── */

const clonePlans = (list: Plan[]): Plan[] => list.map((p) => ({ ...p }));
const PLANS_FILE = path.join(process.cwd(), 'data', 'plans.json');

let memPlans: Plan[] | null = null;

function loadLocalPlans(): Plan[] {
  if (memPlans) return clonePlans(memPlans);
  try {
    if (fs.existsSync(PLANS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PLANS_FILE, 'utf-8'));
      if (Array.isArray(parsed) && parsed.length) {
        memPlans = parsed;
        return clonePlans(parsed);
      }
    }
  } catch {
    /* ignore */
  }
  memPlans = clonePlans(PLANS);
  return clonePlans(memPlans);
}

function saveLocalPlans(plans: Plan[]) {
  memPlans = clonePlans(plans);
  try {
    fs.mkdirSync(path.dirname(PLANS_FILE), { recursive: true });
    fs.writeFileSync(PLANS_FILE, JSON.stringify(plans, null, 2), 'utf-8');
  } catch {
    /* read-only fs (e.g. serverless) — остаётся в памяти */
  }
}

const mergeMissingPlans = (list: Plan[]): Plan[] => {
  const out = clonePlans(list);
  for (const def of PLANS) {
    if (!out.some((p) => p.id === def.id)) out.push({ ...def });
  }
  return out;
};

export async function getPlans(): Promise<Plan[]> {
  if (useSupabase) {
    try {
      const r = await sb().from('app_settings').select('value').eq('key', 'plans').maybeSingle();
      if (!r.error && Array.isArray(r.data?.value) && r.data.value.length) {
        memPlans = mergeMissingPlans(r.data.value as Plan[]);
        return clonePlans(memPlans);
      }
    } catch {
      /* таблица может быть ещё не создана — используем кэш/дефолт */
    }
  }
  return mergeMissingPlans(loadLocalPlans());
}

export async function savePlans(plans: Plan[]): Promise<void> {
  saveLocalPlans(plans);
  if (useSupabase) {
    const r = await sb()
      .from('app_settings')
      .upsert({ key: 'plans', value: plans, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (r.error) {
      console.warn('[db] savePlans supabase:', r.error.message);
    }
  }
}

/* ── общие key/value-настройки (app_settings): подарки, звёзды и т.п. ── */

export async function settingsGet<T = any>(key: string): Promise<T | null> {
  if (!useSupabase) return (localSettings.get(key) ?? null) as T | null;
  try {
    const r = await sb().from('app_settings').select('value').eq('key', key).maybeSingle();
    if (!r.error && r.data?.value != null) return r.data.value as T;
  } catch {
    /* таблица может быть ещё не создана */
  }
  return null;
}

export async function settingsSet(key: string, value: unknown): Promise<void> {
  if (useSupabase) {
    const r = await sb()
      .from('app_settings')
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (r.error) console.warn(`[db] settingsSet(${key}):`, r.error.message);
    return;
  }
  localSettings.set(key, value);
}

export async function settingsInsertIfAbsent(key: string, value: unknown): Promise<boolean> {
  if (useSupabase) {
    try {
      const r = await sb()
        .from('app_settings')
        .insert({ key, value, updated_at: new Date().toISOString() })
        .select('key');
      if (r.error) {
        if (r.error.code !== '23505') console.warn(`[db] settingsInsertIfAbsent(${key}):`, r.error.message);
        return false;
      }
      return (r.data || []).length === 1;
    } catch (e: any) {
      console.warn(`[db] settingsInsertIfAbsent(${key}):`, e?.message || e);
      return false;
    }
  }
  if (localSettings.has(key)) return false;
  localSettings.set(key, value);
  return true;
}

export async function settingsDelete(key: string): Promise<void> {
  if (useSupabase) {
    await sb().from('app_settings').delete().eq('key', key);
    return;
  }
  localSettings.delete(key);
}

const localSettings = new Map<string, unknown>();

export async function findPlan(idOrIndex: string): Promise<Plan | null> {
  const plans = await getPlans();
  const s = idOrIndex.trim().toLowerCase();
  if (/^\d+$/.test(s)) {
    const idx = Number(s) - 1;
    if (idx >= 0 && idx < plans.length) return plans[idx];
  }
  return plans.find((p) => p.id.toLowerCase() === s) ?? null;
}

export async function updatePlan(
  idOrIndex: string,
  patch: Partial<Pick<Plan, 'priceRub' | 'description' | 'title' | 'badge' | 'days'>>,
): Promise<Plan | null> {
  const plans = await getPlans();
  const target = await findPlan(idOrIndex);
  if (!target) return null;
  const next = plans.map((p) => {
    if (p.id !== target.id) return p;
    const updated: Plan = { ...p, ...patch };
    if (!updated.description) delete updated.description;
    if (!updated.badge) delete updated.badge;
    return updated;
  });
  await savePlans(next);
  return next.find((p) => p.id === target.id) ?? null;
}

export async function resetPlans(): Promise<Plan[]> {
  const defaults = clonePlans(PLANS);
  await savePlans(defaults);
  return defaults;
}

/* ── раздел «Обучение»: уроки хранятся в app_settings (key 'training'),
   как тарифы; редактируются через админку в Telegram. ── */

export interface Lesson {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  /** Порядок вывода: меньше — выше. */
  order: number;
}

const TRAINING_FILE = path.join(process.cwd(), 'data', 'training.json');
let memTraining: Lesson[] | null = null;

function cloneTraining(list: Lesson[]): Lesson[] {
  return list.map((l) => ({ ...l }));
}

function loadLocalTraining(): Lesson[] {
  if (memTraining) return cloneTraining(memTraining);
  try {
    if (fs.existsSync(TRAINING_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TRAINING_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memTraining = parsed;
        return cloneTraining(parsed);
      }
    }
  } catch {
    /* ignore */
  }
  memTraining = [];
  return cloneTraining(memTraining);
}

function saveLocalTraining(lessons: Lesson[]) {
  memTraining = cloneTraining(lessons);
  try {
    fs.mkdirSync(path.dirname(TRAINING_FILE), { recursive: true });
    fs.writeFileSync(TRAINING_FILE, JSON.stringify(lessons, null, 2), 'utf-8');
  } catch {
    /* read-only fs — остаётся в памяти */
  }
}

export async function getTraining(): Promise<Lesson[]> {
  if (useSupabase) {
    try {
      const r = await sb().from('app_settings').select('value').eq('key', 'training').maybeSingle();
      if (!r.error && Array.isArray(r.data?.value)) {
        memTraining = cloneTraining(r.data.value as Lesson[]);
        return cloneTraining(memTraining);
      }
    } catch {
      /* таблицы может не быть — используем кэш/пусто */
    }
  }
  return loadLocalTraining().sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
}

/** Псевдоним: /api отдаёт раздел «Обучение» под именем education (см. routes.ts). */
export const getEducation = getTraining;

export async function saveTraining(lessons: Lesson[]): Promise<void> {
  saveLocalTraining(lessons);
  if (useSupabase) {
    const r = await sb()
      .from('app_settings')
      .upsert({ key: 'training', value: lessons, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (r.error) console.warn('[db] saveTraining supabase:', r.error.message);
  }
}

/** Добавляет урок. Заголовок — первая строка, тело — всё после первой пустой строки. */
export async function addLesson(title: string, body: string): Promise<Lesson> {
  const lessons = await getTraining();
  const lesson: Lesson = {
    id: newId(),
    title: title.slice(0, 200),
    body: body.slice(0, 20000),
    createdAt: new Date().toISOString(),
    order: lessons.length ? Math.max(...lessons.map((l) => l.order)) + 1 : 0,
  };
  lessons.push(lesson);
  await saveTraining(lessons);
  return lesson;
}

export async function updateLesson(id: string, patch: Partial<Pick<Lesson, 'title' | 'body'>>): Promise<Lesson | null> {
  const lessons = await getTraining();
  const target = lessons.find((l) => l.id === id || l.id.startsWith(id));
  if (!target) return null;
  if (patch.title !== undefined) target.title = patch.title.slice(0, 200);
  if (patch.body !== undefined) target.body = patch.body.slice(0, 20000);
  await saveTraining(lessons);
  return target;
}

export async function deleteLesson(id: string): Promise<boolean> {
  const lessons = await getTraining();
  const next = lessons.filter((l) => !(l.id === id || l.id.startsWith(id)));
  if (next.length === lessons.length) return false;
  await saveTraining(next);
  return true;
}

/* ── обязательные каналы/группы (REQUIRED_CHANNELS): хранятся в app_settings
   (key 'required_channels') и редактируются из админки. Поддерживаются:
   • публичные каналы — @username;
   • закрытые каналы и группы — числовой ID (-100… / -…), необязательно
     вместе со ссылкой-приглашением (t.me/+… или t.me/c/…), которую бот
     показывает пользователям кнопкой «вступить»;
   • ссылка t.me/c/<id>/<msg> автоматически превращается в числовой ID.
   До первой записи или при недоступной БД берётся fallback из env
   REQUIRED_CHANNELS (строки → записи без метаданных). В БД записи хранятся
   объектами { chat, kind, title, invite }; старые массивы строк читаются
   как есть (back-compat). Кэш in-memory на 60с — refresh при
   setRequiredChannels и по TTL. ── */

export type RequiredChannel = {
  /** Идентификатор для getChatMember: @username (без @) или числовой ID (-100… / -…). */
  chat: string;
  /** kind: 'channel' — публичный канал, 'private' — закрытый канал, 'group' — группа. */
  kind: 'channel' | 'private' | 'group';
  /** Отображаемое название (текст кнопки в боте); '' — вычисляется на лету. */
  title: string;
  /** Ссылка-приглашение для закрытых каналов/групп (https://t.me/+… или https://t.me/c/…). */
  invite: string;
};

let _channelsCache: { at: number; list: RequiredChannel[] } | null = null;
const CHANNELS_TTL = 60_000;

/** Разобрать ввод канала из админки/env: @username, числовой ID, ссылка t.me/…. */
export function parseChannelInput(s: string): RequiredChannel {
  let v = String(s || '').trim();
  const entry: RequiredChannel = { chat: '', kind: 'channel', title: '', invite: '' };
  if (!v) return entry;
  // tg://join?invite=<hash> → https://t.me/+<hash>
  const tgj = v.match(/^tg:\/\/join\?invite=([\w-]+)/i);
  if (tgj) { entry.invite = 'https://t.me/+' + tgj[1]; entry.kind = 'private'; return entry; }
  // Ссылки: https://t.me/…, t.me/…
  const m = v.match(/^(?:https?:\/\/)?t\.me\/(.+)$/i);
  if (m) {
    const rest = m[1].replace(/^@/, '').split(/[/?#]/)[0];
    // t.me/c/<id>/<msg> — приватный канал/супергруппа: превращаем в -100<id>
    if (/^c$/i.test(rest)) {
      const mm = v.match(/t\.me\/c\/(\d+)/i);
      if (mm) { entry.chat = '-100' + mm[1]; entry.kind = 'private'; }
      return entry;
    }
    // Старый формат ссылки-приглашения: t.me/joinchat/<hash>
    const jc = m[1].match(/^joinchat\/([\w-]+)/i);
    if (jc) { entry.invite = 'https://t.me/+' + jc[1]; entry.kind = 'private'; return entry; }
    if (/^\+/.test(m[1])) {
      // Ссылка-приглашение t.me/+<hash>: ID узнать нельзя — сохраняем как invite,
      // chat дополнит админ числовым ID (или бот после добавления).
      entry.invite = 'https://t.me/' + m[1].split(/[?#]/)[0];
      entry.kind = 'private';
      return entry;
    }
    v = rest;
  }
  v = v.replace(/^@/, '').trim();
  if (/^-100\d{8,}$/.test(v)) entry.kind = 'private';
  else if (/^-\d{6,}$/.test(v)) entry.kind = 'group';
  entry.chat = v;
  return entry;
}

function normalizeChannelEntries(raw: unknown): RequiredChannel[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RequiredChannel[] = [];
  for (const item of raw) {
    let e: RequiredChannel;
    if (item && typeof item === 'object') {
      const o = item as Partial<RequiredChannel> & { username?: string; id?: string | number };
      const parsed = parseChannelInput(String(o.chat ?? o.username ?? o.id ?? ''));
      e = {
        chat: parsed.chat,
        // kind из админки приоритетнее (админ знает, канал это или группа)
        kind: o.kind === 'group' || o.kind === 'private' || o.kind === 'channel' ? o.kind : parsed.kind,
        title: String(o.title ?? '').trim(),
        invite: String(o.invite ?? '').trim() || parsed.invite,
      };
    } else {
      e = parseChannelInput(String(item));
    }
    if (!e.chat && !e.invite) continue;
    // Приглашение без chat хранить нельзя: нечем проверять подписку — пропускаем.
    if (!e.chat) continue;
    if (seen.has(e.chat)) continue;
    seen.add(e.chat);
    // Ссылка-приглашение: только настоящие join-ссылки (t.me/+… / joinchat). Ссылки t.me/c/… открываются
    // лишь участникам, у публичных чатов приглашение не нужно.
    e.invite = parseChannelInput(e.invite).invite;
    if (e.kind === 'channel' && !e.chat.startsWith('-')) e.invite = '';
    out.push(e);
  }
  return out;
}

/** Текущий список обязательных каналов/групп (из БД, иначе из env). */
export async function getRequiredChannels(): Promise<RequiredChannel[]> {
  if (_channelsCache && Date.now() - _channelsCache.at < CHANNELS_TTL) return _channelsCache.list;
  let list: RequiredChannel[] = [];
  let storedInDb = false; // запись есть в БД (в т.ч. пустой список — админ сознательно всё отключил)
  if (useSupabase) {
    try {
      const r = await sb().from('app_settings').select('value').eq('key', 'required_channels').maybeSingle();
      if (!r.error && r.data?.value != null) {
        const v = typeof r.data.value === 'string' ? JSON.parse(r.data.value) : r.data.value;
        if (Array.isArray(v)) { list = normalizeChannelEntries(v); storedInDb = true; }
      }
    } catch {
      /* таблицы/ключа может не быть — fallback к env */
    }
  }
  if (!storedInDb && !list.length) list = normalizeChannelEntries(config.requiredChannels.slice());
  _channelsCache = { at: Date.now(), list };
  return list;
}

/** Идентификаторы (chat) для проверки подписок — то, что уходит в getChatMember. */
export async function getRequiredChatIds(): Promise<string[]> {
  return (await getRequiredChannels()).map((c) => c.chat).filter(Boolean);
}

/** Найти запись по чату из апдейта Telegram: совпадение по числовому ID или по @username. */
export async function findRequiredChannel(chat: { id?: number | string; username?: string } | null | undefined): Promise<RequiredChannel | undefined> {
  if (!chat) return undefined;
  const id = String(chat.id ?? '');
  const un = String(chat.username || '').replace(/^@/, '').toLowerCase();
  return (await getRequiredChannels()).find((e) => e.chat === id || (!!un && e.chat.toLowerCase() === un));
}

/** Группа стала супергруппой (ID сменился): заменяем старый ID на новый в сохранённом списке. */
export async function migrateRequiredChannel(oldChat: string, newChat: string): Promise<void> {
  const list = await getRequiredChannels();
  if (!list.some((e) => e.chat === oldChat)) return;
  await setRequiredChannels(list.map((e) => (e.chat === oldChat ? { ...e, chat: newChat } : e)));
}

/** Сохранить список обязательных каналов из админки. Возвращает нормализованный список. */
export async function setRequiredChannels(input: (string | Partial<RequiredChannel>)[]): Promise<RequiredChannel[]> {
  const clean = normalizeChannelEntries(input);
  if (useSupabase) {
    try {
      const r = await sb()
        .from('app_settings')
        .upsert({ key: 'required_channels', value: clean, updated_at: new Date().toISOString() }, { onConflict: 'key' });
      if (r.error) console.warn('[db] setRequiredChannels supabase:', r.error.message);
    } catch (e: any) {
      console.warn('[db] setRequiredChannels:', e?.message || e);
    }
  }
  _channelsCache = { at: Date.now(), list: clean };
  return clean;
}

/* ── промокоды (скидки на тариф при оплате; хранятся в app_settings
   (key 'promocodes'), редактируются из админ-панели) ── */

const clonePromocodes = (list: PromoCode[]): PromoCode[] => list.map((p) => ({ ...p }));
const PROMOCODES_FILE = path.join(process.cwd(), 'data', 'promocodes.json');
let memPromocodes: PromoCode[] | null = null;

function loadLocalPromocodes(): PromoCode[] {
  if (memPromocodes) return clonePromocodes(memPromocodes);
  try {
    if (fs.existsSync(PROMOCODES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROMOCODES_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memPromocodes = parsed;
        return clonePromocodes(parsed);
      }
    }
  } catch {
    /* ignore */
  }
  memPromocodes = [];
  return clonePromocodes(memPromocodes);
}

function saveLocalPromocodes(list: PromoCode[]) {
  memPromocodes = clonePromocodes(list);
  try {
    fs.mkdirSync(path.dirname(PROMOCODES_FILE), { recursive: true });
    fs.writeFileSync(PROMOCODES_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch {
    /* read-only fs (serverless) — остаётся в памяти */
  }
}

export async function getPromocodes(): Promise<PromoCode[]> {
  if (useSupabase) {
    try {
      const r = await sb().from('app_settings').select('value').eq('key', 'promocodes').maybeSingle();
      if (!r.error && Array.isArray(r.data?.value)) {
        memPromocodes = clonePromocodes(r.data.value as PromoCode[]);
        return clonePromocodes(memPromocodes);
      }
    } catch {
      /* таблицы/ключа может не быть — fallback к локальному кэшу */
    }
  }
  return loadLocalPromocodes();
}

export async function savePromocodes(list: PromoCode[]): Promise<void> {
  saveLocalPromocodes(list);
  if (useSupabase) {
    try {
      const r = await sb()
        .from('app_settings')
        .upsert({ key: 'promocodes', value: list, updated_at: new Date().toISOString() }, { onConflict: 'key' });
      if (r.error) console.warn('[db] savePromocodes supabase:', r.error.message);
    } catch (e: any) {
      console.warn('[db] savePromocodes:', e?.message || e);
    }
  }
}

/** Нормализует код: uppercase, без пробелов, латиница/цифры/дефис. */
function normalizeCode(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9\-]/g, '');
}

/** Создать или обновить промокод. Если id задан — обновляем существующий. */
export async function savePromoCode(input: {
  id?: string;
  code: string;
  discountPercent: number;
  maxUses: number;
  validUntil: string | null;
  active: boolean;
  note: string;
}): Promise<PromoCode> {
  const list = await getPromocodes();
  const code = normalizeCode(input.code);
  if (!code) throw Object.assign(new Error('Пустой код промокода'), { status: 400 });
  const discount = Math.round(Number(input.discountPercent));
  if (!(discount >= 1 && discount <= 100)) throw Object.assign(new Error('Скидка: 1–100 %'), { status: 400 });
  const maxUses = Math.max(0, Math.round(Number(input.maxUses) || 0));
  let validUntil: string | null = null;
  if (input.validUntil && !/^\s*$/.test(String(input.validUntil))) {
    const d = new Date(String(input.validUntil));
    if (!isNaN(d.getTime())) validUntil = d.toISOString();
  }
  const id = input.id || newId();
  const existing = list.find((p) => p.id === id);
  const dup = list.find((p) => p.code.toUpperCase() === code && p.id !== id);
  if (dup) throw Object.assign(new Error(`Код ${code} уже существует`), { status: 409 });
  const promo: PromoCode = {
    id,
    code,
    discountPercent: discount,
    maxUses,
    usedCount: existing?.usedCount ?? 0,
    validUntil,
    active: Boolean(input.active),
    note: String(input.note || '').slice(0, 200),
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  };
  const next = existing ? list.map((p) => (p.id === id ? promo : p)) : [...list, promo];
  await savePromocodes(next);
  return promo;
}

export async function deletePromoCode(id: string): Promise<boolean> {
  const list = await getPromocodes();
  const next = list.filter((p) => p.id !== id);
  if (next.length === list.length) return false;
  await savePromocodes(next);
  return true;
}

export async function togglePromoCode(id: string): Promise<PromoCode | null> {
  const list = await getPromocodes();
  const target = list.find((p) => p.id === id);
  if (!target) return null;
  target.active = !target.active;
  await savePromocodes(list);
  return target;
}

/** Найти активный, не истёкший, с неисчерпанным лимитом промокод по коду. */
export async function findActivePromoCode(rawCode: string, userId?: string): Promise<PromoCode | null> {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  const list = await getPromocodes();
  const now = Date.now();
  const promo = list.find((p) => p.code === code);
  if (!promo || !promo.active) return null;
  if (promo.validUntil && Date.parse(promo.validUntil) < now) return null;
  if (promo.maxUses > 0 && promo.usedCount >= promo.maxUses) return null;
  // Призовой код рулетки: проверяем HMAC-подпись и владельца (см. promoSecurity.ts).
  if (isRouletteNote(promo.note) && !verifyRouletteCode(promo, userId)) return null;
  return promo;
}

/** Увеличить usedCount промокода на 1. Молча игнорирует, если не найден. */
export async function incrementPromoUse(id: string): Promise<void> {
  const list = await getPromocodes();
  const target = list.find((p) => p.id === id);
  if (!target) return;
  target.usedCount += 1;
  await savePromocodes(list);
}

/**
 * Публичная валидация промокода для кабинета: возвращает скидку или null.
 * Не инкрементирует usedCount — это делает createPayment после успешного создания счёта.
 */
export async function validatePromoCode(rawCode: string, userId?: string): Promise<{ discountPercent: number; code: string } | null> {
  const promo = await findActivePromoCode(rawCode, userId);
  if (!promo) return null;
  return { discountPercent: promo.discountPercent, code: promo.code };
}

/* Очередь подарков: уникальный получатель, атомарное резервирование перед Telegram. */
export interface GiftDelivery { tg_id: number; user_id: string | null; name: string; status: string; last_error: string | null }
export async function manualPaidGrant(requestId: string, userId: string, days: number, planId: string, gift: boolean): Promise<{user: User; created: boolean}> {
  if (!useSupabase) throw new Error('Для подтверждения оплаты необходим Supabase');
  const r = await sb().rpc('fracs_confirm_manual_paid_grant', {p_request_id: requestId, p_user_id: userId, p_days: days, p_plan_id: planId, p_gift: gift});
  const data = check(r, 'manualPaidGrant');
  if (!data?.user) throw new Error('Не удалось подтвердить оплату');
  return {user: userOf(data.user), created: !!data.created};
}
export async function giftEnqueue(user: User): Promise<void> {
  if (!useSupabase || !user.tgId) throw new Error('Для очереди подарков необходим Supabase и Telegram ID');
  const r = await sb().from('fracs_gift_delivery').upsert({tg_id:user.tgId,user_id:user.id,name:user.firstName || ''}, {onConflict:'tg_id',ignoreDuplicates:true});
  check(r, 'giftEnqueue');
}
export async function giftPending(limit = 50): Promise<GiftDelivery[]> {
  if (!useSupabase) throw new Error('Для очереди подарков необходим Supabase');
  const r = await sb().from('fracs_gift_delivery').select('*').eq('status','pending').order('created_at').limit(limit);
  return check(r, 'giftPending') || [];
}
export async function giftGet(tgId: number): Promise<GiftDelivery | null> {
  const r = await sb().from('fracs_gift_delivery').select('*').eq('tg_id',tgId).maybeSingle();
  return check(r, 'giftGet') || null;
}
export async function giftRetryFailed(tgId: number): Promise<boolean> {
  const r = await sb().from('fracs_gift_delivery').update({status:'pending',last_error:null,updated_at:new Date().toISOString()}).eq('tg_id',tgId).eq('status','failed').select('tg_id');
  return (check(r, 'giftRetryFailed') || []).length === 1;
}
export async function giftClaim(tgId: number): Promise<boolean> {
  const r = await sb().from('fracs_gift_delivery').update({status:'sending',updated_at:new Date().toISOString()}).eq('tg_id',tgId).eq('status','pending').select('tg_id');
  return (check(r, 'giftClaim') || []).length === 1;
}
export async function giftFinish(tgId: number, status: 'sent'|'failed'|'uncertain', error?: string): Promise<void> {
  const r = await sb().from('fracs_gift_delivery').update({status,last_error:error?.slice(0,500) || null,updated_at:new Date().toISOString()}).eq('tg_id',tgId).eq('status','sending').select('tg_id');
  if ((check(r, 'giftFinish') || []).length !== 1) throw new Error('Не удалось сохранить итог отправки подарка');
}
export async function giftAttention(): Promise<GiftDelivery[]> {
  const r = await sb().from('fracs_gift_delivery').select('*').in('status',['sending','failed','uncertain']).order('updated_at').limit(100);
  return check(r, 'giftAttention') || [];
}
export async function giftSentCount(): Promise<number> {
  const r = await sb().from('fracs_gift_delivery').select('tg_id', {count:'exact',head:true}).eq('status','sent');
  if (r.error) throw new Error(`[db] giftSentCount: ${r.error.message}`);
  return r.count || 0;
}

/** Private Telegram broadcast queue; recipient snapshots and claims are atomic. */
export async function broadcastAudienceCount(): Promise<number> {
  if (!useSupabase) return [...memUsers.values()].filter(u => u.tgId != null).length;
  const r = await sb().from('users').select('id', { count: 'exact', head: true }).not('tg_id', 'is', null);
  if (r.error) throw new Error(`[db] broadcastAudienceCount: ${r.error.message}`);
  return r.count || 0;
}
export async function broadcastCreate(id: string, message: string): Promise<{id:string;total:number}> {
  if (!useSupabase) throw new Error('Очередь рассылок требует Supabase');
  const r = await sb().rpc('fracs_broadcast_create', { p_id: id, p_message: message });
  return check(r, 'broadcastCreate');
}
export async function broadcastClaim(): Promise<{broadcastId:string;tgId:number;message:string} | null> {
  if (!useSupabase) return null;
  const r = await sb().rpc('fracs_broadcast_claim_next');
  return check(r, 'broadcastClaim') || null;
}
export async function broadcastFinish(broadcastId:string, tgId:number, status:'sent'|'failed'|'uncertain', error?:string): Promise<void> {
  const r = await sb().from('fracs_broadcast_recipients').update({ status, last_error: error?.slice(0,500) || null, updated_at: new Date().toISOString() }).eq('broadcast_id',broadcastId).eq('tg_id',tgId).eq('status','sending').select('tg_id');
  if ((check(r, 'broadcastFinish') || []).length !== 1) throw new Error('Не сохранён статус получателя рассылки');
}
export async function broadcastSummary(broadcastId:string): Promise<Record<string,number>> {
  const result: Record<string,number> = {};
  for (const status of ['pending','sending','sent','failed','uncertain']) {
    const r = await sb().from('fracs_broadcast_recipients').select('tg_id', {count:'exact',head:true}).eq('broadcast_id',broadcastId).eq('status',status);
    if (r.error) throw new Error(`[db] broadcastSummary: ${r.error.message}`);
    result[status] = r.count || 0;
  }
  return result;
}
export async function broadcastRequeue(broadcastId:string, tgId:number): Promise<void> {
  const r = await sb().from('fracs_broadcast_recipients').update({status:'pending',updated_at:new Date().toISOString()}).eq('broadcast_id',broadcastId).eq('tg_id',tgId).eq('status','sending').select('tg_id');
  if ((check(r, 'broadcastRequeue') || []).length !== 1) throw new Error('Не удалось вернуть получателя в очередь');
}

export interface TaskRecord { id:string; title:string; description:string; url:string|null; reward_plan:string; reward_days:number; active:boolean; created_at:string }
export async function listAdminTasks(): Promise<TaskRecord[]> {
  const r = await sb().from('fracs_tasks').select('*').order('created_at',{ascending:false});
  return check(r,'listAdminTasks') || [];
}
export async function createTask(data:{title:string;description:string;url:string|null;rewardPlan:string;rewardDays:number}):Promise<TaskRecord> {
  const r = await sb().from('fracs_tasks').insert({title:data.title,description:data.description,url:data.url,reward_plan:data.rewardPlan,reward_days:data.rewardDays}).select('*').single();
  return check(r,'createTask');
}
export async function listTasksForUser(userId:string) {
  const [tasks, submissions] = await Promise.all([
    sb().from('fracs_tasks').select('*').eq('active',true).order('created_at',{ascending:false}),
    sb().from('fracs_task_submissions').select('task_id,status,rejection_reason').eq('user_id',userId),
  ]);
  const list = check(tasks,'listTasksForUser.tasks') || []; const subs = check(submissions,'listTasksForUser.submissions') || [];
  return list.map((t:any) => { const sub = subs.find((s:any) => s.task_id===t.id); return {
    id:t.id,title:t.title,description:t.description,url:t.url,rewardPlan:t.reward_plan,rewardDays:t.reward_days,
    submission:sub ? {status:sub.status,reason:sub.rejection_reason} : null,
  }; });
}
export async function saveTaskSubmission(userId:string,taskId:string,caption:string,bytes:Buffer,mime:string) {
  const ext = mime==='image/png' ? 'png' : mime==='image/jpeg' ? 'jpg' : 'webp';
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const storage = sb().storage.from('fracs-task-screenshots');
  const uploaded = await storage.upload(path,bytes,{contentType:mime,upsert:false});
  if (uploaded.error) throw new Error(`[db] screenshot upload: ${uploaded.error.message}`);
  try {
    const r = await sb().rpc('fracs_submit_task',{p_task_id:taskId,p_user_id:userId,p_caption:caption,p_path:path});
    return check(r,'saveTaskSubmission');
  } catch (err) { await storage.remove([path]).catch(() => {}); throw err; }
}
export async function pendingTaskNotifications(limit=20):Promise<any[]> {
  const r = await sb().from('fracs_task_submissions').select('*').eq('status','pending').eq('notify_status','pending').order('updated_at').limit(limit);
  return check(r,'pendingTaskNotifications') || [];
}
export async function getTaskRecord(id:string):Promise<TaskRecord|null> {
  const r = await sb().from('fracs_tasks').select('*').eq('id',id).maybeSingle();
  return check(r,'getTaskRecord') || null;
}
export async function taskScreenshot(path:string):Promise<Blob> {
  const r = await sb().storage.from('fracs-task-screenshots').download(path);
  return check(r,'taskScreenshot');
}
export async function markTaskNotified(id:string,path:string):Promise<void> {
  check(await sb().from('fracs_task_submissions').update({notify_status:'sent'}).eq('id',id).eq('screenshot_path',path).eq('status','pending'), 'markTaskNotified');
}
export async function reviewTaskSubmission(id:string,approve:boolean,reason?:string):Promise<any> {
  return check(await sb().rpc('fracs_review_task',{p_submission_id:id,p_approve:approve,p_reason:reason || null}),'reviewTaskSubmission');
}

const memParseSlots = new Map<string,{runId:string;startedAt:number;state:'running'|'completed'}>();
export async function claimParseSlot(userId:string,runId:string,planId:string|null):Promise<boolean> {
  // The database reads the current plan itself; never trust a client-provided tier.
  if (useSupabase) return check(await sb().rpc('fracs_claim_parse_slot',{p_user_id:userId,p_run_id:runId}),'claimParseSlot') === true;
  const now = Date.now(), hours = parseCooldownHours(planId), old = memParseSlots.get(userId);
  if (hours > 0 && old && old.startedAt + hours*3600_000 > now) return false;
  memParseSlots.set(userId,{runId,startedAt:now,state:'running'}); return true;
}
export async function finishParseSlot(userId:string,runId:string,success:boolean):Promise<boolean> {
  if (useSupabase) return check(await sb().rpc('fracs_finish_parse_slot',{p_user_id:userId,p_run_id:runId,p_success:success}),'finishParseSlot') === true;
  const slot = memParseSlots.get(userId);
  if (!slot || slot.runId!==runId || slot.state!=='running') return false;
  if (success) slot.state='completed'; else memParseSlots.delete(userId);
  return true;
}
export async function setTaskActive(id:string,active:boolean):Promise<TaskRecord> {
  const r = await sb().from('fracs_tasks').update({active}).eq('id',id).select('*').single();
  return check(r,'setTaskActive');
}

export async function createTaskDraft(data:{title:string;description:string;url:string|null;rewardPlan:string;rewardDays:number}):Promise<{id:string}> {
  return check(await sb().from('fracs_task_drafts').insert({title:data.title,description:data.description,url:data.url,reward_plan:data.rewardPlan,reward_days:data.rewardDays}).select('id').single(),'createTaskDraft');
}
export async function confirmTaskDraft(id:string):Promise<TaskRecord> {
  return check(await sb().rpc('fracs_confirm_task_draft',{p_id:id}),'confirmTaskDraft');
}

export async function adminGrantAtomic(requestId:string,user:User,days:number,planId:string|undefined,gift:boolean):Promise<{user:User;created:boolean}> {
  if (isAdminTg(user.tgId)) return {user,created:false};
  if (!useSupabase) return {user:await extendSubscription(user.id,days,planId),created:true};
  const r=check(await sb().rpc('fracs_admin_grant',{p_request_id:requestId,p_user_id:user.id,p_days:days,p_plan_id:planId ?? null,p_gift:gift}),'adminGrantAtomic');
  return {user:userOf(r.user),created:!!r.created};
}

export async function awardRouletteTariff(userId:string,prize:{id:string;kind:string;days?:number},planId:string,days:number):Promise<void> {
  if (useSupabase) {
    check(await sb().rpc('fracs_award_roulette_tariff',{p_user_id:userId,p_prize:prize,p_plan_id:planId,p_days:days}),'awardRouletteTariff');
    return;
  }
  await awardSubscriptionReward(userId,`roulette:${prize.id}`,planId,days);
  const key=`roulette:${userId}`; const saved=await settingsGet<{prizes:any[]}>(key);
  await settingsSet(key,{prizes:[prize,...(saved?.prizes || []).filter(p=>p.id!==prize.id)].slice(0,30)});
}

/* Отдельное право на платный курс — не зависит от тарифа и его срока. */
const memPotokAccess = new Set<string>();
export async function hasPotokAccess(userId: string): Promise<boolean> {
  if (!UUID.test(userId)) return false;
  if (!useSupabase) return memPotokAccess.has(userId);
  const r = await sb().from('fracs_course_access').select('user_id').eq('user_id', userId).eq('course_slug', 'potok-v2').maybeSingle();
  if (r.error) throw new Error(`[db] hasPotokAccess: ${r.error.message}`);
  return !!r.data;
}
export async function setPotokAccess(userId: string, enabled: boolean): Promise<void> {
  if (!UUID.test(userId)) throw new Error('invalid user');
  if (!useSupabase) { if (enabled) memPotokAccess.add(userId); else memPotokAccess.delete(userId); return; }
  const r = enabled
    ? await sb().from('fracs_course_access').upsert({user_id:userId, course_slug:'potok-v2'}, {onConflict:'user_id,course_slug',ignoreDuplicates:true})
    : await sb().from('fracs_course_access').delete().eq('user_id',userId).eq('course_slug','potok-v2');
  if (r.error) throw new Error(`[db] setPotokAccess: ${r.error.message}`);
}

/* Telegram присылает business_message только для разрешённых подключением чатов. */
const memBusinessChats = new Map<string,{chatId:string; username:string; time:number}>();
export async function recordBusinessIncoming(connectionId:string, chatId:string, username:string, timestamp:number): Promise<void> {
  if (!connectionId || !/^\d{1,16}$/.test(chatId) || !Number.isFinite(timestamp)) return;
  const time = Math.min(Date.now(), timestamp * 1000);
  if (time < Date.now() - 24 * 60 * 60_000) return;
  const handle = /^[A-Za-z0-9_]{4,32}$/.test(username) ? username.toLowerCase() : '';
  if (!useSupabase) { memBusinessChats.set(`${connectionId}:${chatId}`,{chatId,username:handle,time}); return; }
  const owner = await sb().from('users').select('id').eq('business_connection_id',connectionId).maybeSingle();
  if (owner.error) throw new Error(`[db] business owner: ${owner.error.message}`);
  if (!owner.data) return;
  // Telegram может доставлять обновления не по порядку; старые не должны продлевать окно.
  const prev = await sb().from('fracs_business_chats').select('last_incoming_at').eq('user_id',owner.data.id).eq('connection_id',connectionId).eq('chat_id',chatId).maybeSingle();
  if (prev.error) throw new Error(`[db] business chat read: ${prev.error.message}`);
  if (prev.data && Date.parse(prev.data.last_incoming_at) > time) return;
  const r = await sb().from('fracs_business_chats').upsert({user_id:owner.data.id,connection_id:connectionId,chat_id:chatId,username:handle || null,last_incoming_at:new Date(time).toISOString()},{onConflict:'user_id,connection_id,chat_id'});
  if (r.error) throw new Error(`[db] business chat save: ${r.error.message}`);
}
export async function resolveBusinessChat(userId:string, connectionId:string, recipient:string): Promise<string|null> {
  const id = /^\d{1,16}$/.test(recipient) ? recipient : '';
  const username = recipient.replace(/^@/,'').toLowerCase();
  if (!id && !/^[a-z0-9_]{4,32}$/.test(username)) return null;
  if (!useSupabase) { const x=[...memBusinessChats.entries()].find(([key,v])=>key.startsWith(connectionId+':') && v.time>Date.now()-86400_000 && (id ? v.chatId===id : v.username===username)); return x?.[1].chatId || null; }
  let q=sb().from('fracs_business_chats').select('chat_id').eq('user_id',userId).eq('connection_id',connectionId).gte('last_incoming_at',new Date(Date.now()-86400_000).toISOString());
  q = id ? q.eq('chat_id',id) : q.eq('username',username);
  const r=await q.order('last_incoming_at',{ascending:false}).limit(1).maybeSingle();
  if (r.error) throw new Error(`[db] resolveBusinessChat: ${r.error.message}`);
  return r.data ? String(r.data.chat_id) : null;
}
export async function listPotokAccess(userIds:string[]): Promise<Set<string>> {
  const ids=userIds.filter(id=>UUID.test(id));
  if (!ids.length) return new Set();
  if (!useSupabase) return new Set(ids.filter(id=>memPotokAccess.has(id)));
  const r=await sb().from('fracs_course_access').select('user_id').eq('course_slug','potok-v2').in('user_id',ids);
  if (r.error) throw new Error(`[db] listPotokAccess: ${r.error.message}`);
  return new Set((r.data||[]).map((x:any)=>String(x.user_id)));
}

/* ── кредиты публикации сайтов (publication_30d) и балансы API-маркета для админки ── */
const memPublicationCredits = new Map<string, number>();
const memPublicationGrants = new Map<string, { userId: string; count: number }>();

function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function listPublicationCredits(userIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = userIds.filter((id) => UUID.test(id));
  if (!ids.length) return out;
  if (!useSupabase) {
    for (const id of ids) out.set(id, memPublicationCredits.get(id) ?? 0);
    return out;
  }
  const r = await sb().from('publication_credits').select('user_id').in('user_id', ids).is('consumed_at', null);
  if (r.error) return out;
  for (const row of (r.data || []) as any[]) {
    const uid = String(row.user_id);
    out.set(uid, (out.get(uid) ?? 0) + 1);
  }
  return out;
}

export async function getPublicationCredits(userId: string): Promise<number> {
  if (!UUID.test(userId)) return 0;
  if (!useSupabase) return memPublicationCredits.get(userId) ?? 0;
  const r = await sb().from('publication_credits').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('consumed_at', null);
  if (r.error) return 0;
  return r.count ?? 0;
}

export async function grantPublicationCredits(
  userId: string,
  count: number,
  requestId: string,
): Promise<{ granted: number; alreadyProcessed: boolean; balance: number }> {
  if (!UUID.test(userId) || !UUID.test(requestId) || !Number.isInteger(count) || count < 1 || count > 50) {
    throw Object.assign(new Error('Некорректный запрос на выдачу публикаций.'), { status: 400 });
  }
  if (!useSupabase) {
    const existing = memPublicationGrants.get(requestId);
    if (existing) {
      if (existing.userId !== userId || existing.count !== count) {
        throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409 });
      }
      return { granted: 0, alreadyProcessed: true, balance: memPublicationCredits.get(userId) ?? 0 };
    }
    memPublicationGrants.set(requestId, { userId, count });
    const next = (memPublicationCredits.get(userId) ?? 0) + count;
    memPublicationCredits.set(userId, next);
    return { granted: count, alreadyProcessed: false, balance: next };
  }

  let granted = 0;
  const nowIso = new Date().toISOString();
  for (let i = 0; i < count; i++) {
    const detId = deterministicUuid(`admin_pub:${requestId}:${i}`);
    const providerId = `admin_pub:${requestId}:${i}`;
    const existPay = await sb().from('payments').select('id,user_id,plan_id').eq('id', detId).maybeSingle();
    if (existPay.error) {
      throw Object.assign(new Error('Не удалось проверить выдачу публикаций.'), { status: 503 });
    }
    if (existPay.data) {
      if (String(existPay.data.user_id) !== userId || existPay.data.plan_id !== 'publication_30d') {
        throw Object.assign(new Error('Идентификатор операции уже использован с другими параметрами.'), { status: 409 });
      }
    } else {
      const insPay = await sb().from('payments').insert({
        id: detId,
        user_id: userId,
        plan_id: 'publication_30d',
        amount_rub: 300,
        status: 'succeeded',
        provider: 'admin',
        provider_id: providerId,
        paid_at: nowIso,
      });
      if (insPay.error && insPay.error.code !== '23505') {
        throw Object.assign(new Error('Не удалось записать выдачу публикации.'), { status: 503 });
      }
    }
    const existCredit = await sb().from('publication_credits').select('id').eq('payment_id', detId).maybeSingle();
    if (existCredit.error) {
      const code = String(existCredit.error.code || '');
      if (code === '42P01' || code === 'PGRST205') {
        throw Object.assign(new Error('Таблица публикаций ещё не создана в базе данных.'), { status: 503 });
      }
      throw Object.assign(new Error('Не удалось проверить кредит публикации.'), { status: 503 });
    }
    if (!existCredit.data) {
      const insCredit = await sb().from('publication_credits').insert({ payment_id: detId, user_id: userId });
      if (insCredit.error && insCredit.error.code !== '23505') {
        throw Object.assign(new Error('Не удалось начислить публикацию.'), { status: 503 });
      }
      if (!insCredit.error) granted += 1;
    }
  }
  const balance = await getPublicationCredits(userId);
  return { granted, alreadyProcessed: granted === 0, balance };
}

export async function listMarketBalances(userIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = userIds.filter((id) => UUID.test(id));
  if (!ids.length || !useSupabase) return out;
  const r = await sb().from('market_wallets').select('user_id,balance_kopecks').in('user_id', ids);
  if (r.error) return out;
  for (const row of (r.data || []) as any[]) {
    out.set(String(row.user_id), Number(row.balance_kopecks) || 0);
  }
  return out;
}
