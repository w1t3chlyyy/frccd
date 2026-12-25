import type { AppConfig, CityItem, Me, ReferralStatus, RouletteState, SearchView, SpinResult, TeamStatus, WalletState } from './types';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message?: string) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch('/api' + path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || 'error', j.message);
  return j as T;
}

const post = <T,>(path: string, body?: unknown) => req<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

export const api = {
  potok: () => req<{lessons: import('../../server/potokCourse').PotokLesson[]}>('/potok-v2'),
  config: () => req<AppConfig>('/config'),
  me: () => req<Me>('/me'),
  authStart: () => post<{ token: string; url: string }>('/auth/start'),
  authStatus: (token: string) => req<{ status: 'pending' | 'ok' | 'expired' }>(`/auth/status?token=${encodeURIComponent(token)}`),
  /** Вход из Telegram Mini App (Menu Button бота): initData, подписанный ботом. */
  tgLogin: (initData: string) => post<{ ok: true }>('/auth/tg', { initData }),
  /** Email-вход: просим отправить одноразовый код на почту. */
  emailStart: (email: string) => post<{ ok: true; email: string }>('/auth/email/start', { email }),
  /** Email-вход: подтверждаем код из письма, получаем сессию. */
  emailVerify: (email: string, code: string) => post<{ ok: true }>('/auth/email/verify', { email, code }),
  logout: () => post('/auth/logout'),
  cities: (q: string) => req<{ items: CityItem[] }>(`/cities?q=${encodeURIComponent(q)}`),
  searchMaps: (niche: string, cityId: string) => post<SearchView>('/search/maps', { niche, cityId }),
  mapsTrialStart: (body: { urls: string[]; maxRecords: number; filters: unknown; advanced: unknown; labels: Record<string, string> }) =>
    post<{ ticket: string; status: 'running' }>('/search/maps/trial/start', body),
  mapsTrialStatus: (ticket: string) => post<{
    status: 'running' | 'done' | 'error';
    count?: number;
    logs?: string[];
    empty?: boolean;
    error?: string;
    result?: SearchView;
  }>('/search/maps/trial/status', { ticket }),
  searchTg: (phrase: string, days: number) => post<SearchView>('/search/tg', { phrase, days }),
  history: (kind: 'maps' | 'tg') => req<{ items: SearchView[] }>(`/searches?kind=${kind}`),
  search: (id: string) => req<SearchView>(`/search/${id}`),
  rows: <T,>(id: string, offset: number, limit = 50) => req<{ rows: T[]; total: number }>(`/search/${id}/rows?offset=${offset}&limit=${limit}`),
  pay: (planId: string, method?: 'cryptobot' | 'xrocket' | 'balance', promoCode?: string) =>
    post<{ paymentId?: string; confirmationUrl?: string; activated?: boolean; wallet?: WalletState; title?: string; amountRub?: number }>('/payments/create', { planId, method, promoCode }),
  /** Единый баланс кабинета: история, пополнение, оплата любых услуг */
  wallet: () => req<WalletState>('/wallet'),
  walletTopup: (amountRub: number, method?: 'cryptobot' | 'xrocket') =>
    post<{ paymentId?: string; confirmationUrl?: string }>('/wallet/topup', { amountRub, method }),
  walletPay: (planId: string, promoCode?: string) =>
    post<{ ok: true; activated: true; wallet?: WalletState; title?: string; amountRub?: number }>('/wallet/pay', { planId, promoCode }),
  walletRequestTopup: (amountRub: number) => post<{ ok: boolean }>('/wallet/request-topup', { amountRub }),
  /** Реферальная программа (15% с каждой покупки приглашённого друга) */
  referral: () => req<ReferralStatus>('/referral'),
  referralApply: (code: string) =>
    post<{ ok: true; alreadyApplied?: boolean; referrerName: string }>('/referral/apply', { code }),
  /** Валидация промокода: возвращает скидку (%) или 0, если код не действителен. */
  validatePromo: (code: string) =>
    post<{ ok: boolean; discountPercent: number; code?: string }>('/promo/validate', { code }),
  /** Рулетка бонусов: состояние и прокрут (раз в 24 часа, исход решает сервер). */
  roulette: () => req<RouletteState>('/roulette'),
  rouletteSpin: () => post<SpinResult>('/roulette/spin', { symbolsVersion: 2 }),
  tasks: () => req<{ items: Array<{ id: string; title: string; description: string; url: string | null; rewardPlan: string; rewardDays: number; submission: null | { status: 'pending' | 'approved' | 'rejected'; reason: string | null } }> }>('/tasks'),
  submitTask: (id: string, body: { caption: string; screenshot: string }) => post('/tasks/' + encodeURIComponent(id) + '/submissions', body),
  /** Заявка на подписку: админ получает уведомление в Telegram */
  requestPlan: (planId: string) => post<{ ok: boolean }>('/payments/request', { planId }),
  /** Команда и реферальные приглашения (тариф Business, до 3 участников) */
  team: () => req<TeamStatus>('/team'),
  teamRegenerate: () => post<TeamStatus>('/team/regenerate'),
  teamJoin: (code: string) => post<{ ok: true; alreadyMember?: boolean; ownerName: string }>('/team/join', { code }),
  teamRemoveMember: (memberId: string) => req<TeamStatus>(`/team/members/${encodeURIComponent(memberId)}`, { method: 'DELETE' }),
  teamLeave: () => post<{ ok: true }>('/team/leave'),
};
