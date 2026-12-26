import { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  CreditCard,
  Crown,
  ExternalLink,
  Gift,
  Loader2,
  LogOut,
  RefreshCw,
  Rocket,
  Send,
  Trash2,
  User as UserIcon,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { api } from './api';
import { UserAvatar } from './UserAvatar';
import type { AppConfig, Me, ReferralStatus, TeamStatus, WalletState, WalletTx } from './types';

export type ProfileTab = 'profile' | 'balance' | 'referral' | 'team';

const PRESET_AMOUNTS = [300, 500, 1000, 2500];

const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('ru-RU');
};

const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

const fmtRub = (kopecks: number) =>
  new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kopecks / 100);

function cooldownText(me: Me): string {
  if (me.unlimitedParse || me.cooldownHours === 0) return 'Без интервалов и лимитов';
  const h = me.cooldownHours ?? 6;
  if (h === 1) return '1 час';
  if (h >= 2 && h <= 4) return `${h} часа`;
  return `${h} часов`;
}

function txLabel(kind: WalletTx['kind']): string {
  switch (kind) {
    case 'topup': return 'Пополнение баланса';
    case 'referral_bonus': return 'Реферальный бонус (15%)';
    case 'purchase_subscription': return 'Оплата подписки';
    case 'purchase_tokens': return 'Пакет токенов';
    case 'purchase_publication': return 'Публикация сайта';
    case 'purchase_api': return 'Пополнение API';
    case 'purchase_limits': return 'Продление лимитов';
    case 'refund': return 'Возврат на баланс';
    case 'admin_adjust': return 'Корректировка баланса';
    default: return 'Операция';
  }
}

export default function ProfileModal({
  config,
  me,
  newFeaturesEnabled = false,
  initialTab = 'profile',
  onClose,
  inline,
  onTabChange,
  onLogout,
  onOpenPlans,
  onRefresh,
}: {
  config: AppConfig;
  me: Me;
  newFeaturesEnabled?: boolean;
  initialTab?: ProfileTab;
  onClose: () => void;
  inline?: boolean;
  onTabChange?: (t: ProfileTab) => void;
  onLogout: () => void;
  onOpenPlans: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [tab, setTab] = useState<ProfileTab>(newFeaturesEnabled ? initialTab : 'profile');
  const [team, setTeam] = useState<TeamStatus | null>(me.team ?? null);
  const [wallet, setWallet] = useState<WalletState | null>(
    me.wallet
      ? { ...me.wallet, transactions: [], limitPacks: config.limitPacks, minTopupRub: config.walletMinTopupRub ?? 100 }
      : null,
  );
  const [referral, setReferral] = useState<ReferralStatus | null>(me.referral ?? null);
  const [loadingTeam, setLoadingTeam] = useState(!me.team);
  const [loadingWallet, setLoadingWallet] = useState(true);
  const [loadingRef, setLoadingRef] = useState(!me.referral);

  const [topupAmount, setTopupAmount] = useState('500');
  const [topupUrl, setTopupUrl] = useState('');
  const [topupProvider, setTopupProvider] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  const supportUser = (config.supportUsername || 'HelpManage').replace(/^@/, '');
  const minTopup = wallet?.minTopupRub ?? config.walletMinTopupRub ?? 100;
  const limitPacks = wallet?.limitPacks ?? config.limitPacks ?? [];

  useEffect(() => {
    setTab(newFeaturesEnabled ? initialTab : 'profile');
  }, [initialTab, newFeaturesEnabled]);

  useEffect(() => {
    if (!newFeaturesEnabled) return;
    let active = true;
    api.team()
      .then((t) => { if (active) setTeam(t); })
      .catch(() => {})
      .finally(() => { if (active) setLoadingTeam(false); });
    api.wallet()
      .then((w) => { if (active) setWallet(w); })
      .catch(() => {})
      .finally(() => { if (active) setLoadingWallet(false); });
    api.referral()
      .then((r) => { if (active) setReferral(r); })
      .catch(() => {})
      .finally(() => { if (active) setLoadingRef(false); });
    return () => { active = false; };
  }, [newFeaturesEnabled]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const user = me.user!;
  const sub = me.subscription;
  const displayName = user.firstName || (user.username ? `@${user.username}` : 'Пользователь');
  const initial = (user.firstName || user.username || user.email || 'U').trim().charAt(0).toUpperCase();
  const isBusiness = Boolean(team?.isOwner || sub?.planId === 'business' || me.admin);
  const balanceKopecks = wallet?.balanceKopecks ?? me.wallet?.balanceKopecks ?? 0;

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1600);
    } catch {
      setError('Не удалось скопировать в буфер обмена');
    }
  };

  const handleTopup = async (method: 'cryptobot' | 'xrocket') => {
    const amount = Math.round(Number(topupAmount.replace(',', '.')));
    if (!Number.isSafeInteger(amount) || amount < minTopup || amount > 1_000_000) {
      setError(`Укажите целую сумму от ${minTopup} до 1 000 000 ₽.`);
      return;
    }
    setBusy(`topup:${method}`);
    setError('');
    setNotice('');
    setTopupUrl('');
    try {
      const r = await api.walletTopup(amount, method);
      if (r.confirmationUrl && /^https:\/\//i.test(r.confirmationUrl)) {
        setTopupUrl(r.confirmationUrl);
        setTopupProvider(method === 'cryptobot' ? 'CryptoBot' : 'xRocket');
      } else {
        setError('Не удалось получить ссылку на оплату.');
      }
    } catch (e: any) {
      setError(e.message || 'Не удалось создать счёт на пополнение.');
    } finally {
      setBusy('');
    }
  };

  const handleRequestTopup = async () => {
    const amount = Math.round(Number(topupAmount.replace(',', '.')));
    if (!Number.isSafeInteger(amount) || amount < minTopup || amount > 1_000_000) {
      setError(`Укажите целую сумму от ${minTopup} до 1 000 000 ₽.`);
      return;
    }
    setBusy('topup:req');
    setError('');
    try {
      await api.walletRequestTopup(amount);
      setNotice('Заявка отправлена. Напишите в поддержку для получения реквизитов.');
    } catch (e: any) {
      setError(e.message || 'Не удалось отправить заявку.');
    } finally {
      setBusy('');
    }
  };

  const handleBuyLimitPack = async (packId: string, title: string) => {
    setBusy(`limit:${packId}`);
    setError('');
    setNotice('');
    try {
      await api.walletPay(packId);
      const next = await api.wallet().catch(() => null);
      if (next) setWallet(next);
      await onRefresh();
      setNotice(`Готово: ${title} добавлено к дневному лимиту.`);
    } catch (e: any) {
      setError(e.message || 'Не удалось оплатить продление лимитов.');
    } finally {
      setBusy('');
    }
  };

  const regenerateLink = async () => {
    setBusy('regen');
    setError('');
    try {
      const next = await api.teamRegenerate();
      setTeam(next);
      await onRefresh();
    } catch (e: any) {
      setError(e.message || 'Не удалось обновить ссылку');
    } finally {
      setBusy('');
    }
  };

  const removeMember = async (memberId: string) => {
    setBusy(`rm:${memberId}`);
    setError('');
    try {
      const next = await api.teamRemoveMember(memberId);
      setTeam(next);
      await onRefresh();
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить участника');
    } finally {
      setBusy('');
    }
  };

  const leaveTeam = async () => {
    setBusy('leave');
    setError('');
    try {
      await api.teamLeave();
      const next = await api.team().catch(() => null);
      setTeam(next);
      await onRefresh();
    } catch (e: any) {
      setError(e.message || 'Не удалось выйти из команды');
    } finally {
      setBusy('');
    }
  };

  useEffect(() => { onTabChange?.(tab); }, [tab]);

  const navBtn = (id: ProfileTab, label: string, Icon: typeof UserIcon) => (
    <button
      type="button"
      onClick={() => { setTab(id); setError(''); setNotice(''); }}
      className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
        tab === id ? 'bg-[#F26522] text-white' : 'text-[#a3a3a3] hover:text-white hover:bg-white/[0.06]'
      }`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );

  const requisitesHref = (() => {
    const amount = Math.round(Number(topupAmount.replace(',', '.')));
    const sum = Number.isSafeInteger(amount) && amount >= minTopup ? `${amount.toLocaleString('ru-RU')} ₽` : 'уточню сумму';
    return `https://t.me/${supportUser}?text=${encodeURIComponent(
      `Здравствуйте! Хочу пополнить баланс Fracs по реквизитам на ${sum}. ID: ${user.id}`,
    )}`;
  })();

  const content = (
    <>
          {notice && (
            <p role="status" className="mb-4 rounded-lg border border-[#34d399]/35 bg-[#34d399]/[.06] px-3.5 py-2.5 text-[13px] text-[#8fd1a8]">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="mb-4 rounded-lg border border-[#f08a80]/35 bg-[#f08a80]/[.06] px-3.5 py-2.5 text-[13px] text-[#f08a80]">
              {error}
            </p>
          )}

        {/* ── ВКЛАДКА: ПРОФИЛЬ ── */}
        {(!newFeaturesEnabled || tab === 'profile') && (
          <div className="rounded-xl border border-white/[0.1] bg-black divide-y divide-white/[0.08] text-[13.5px]">
            {newFeaturesEnabled && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[#8a8a8a]">Баланс</span>
                <button
                  type="button"
                  onClick={() => setTab('balance')}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#ff6b00] hover:text-white tabular-nums cursor-pointer"
                >
                  {fmtRub(balanceKopecks)} ₽ <span className="text-[12px] font-normal underline underline-offset-2">Пополнить</span>
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[#8a8a8a]">Тариф</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                {sub?.active ? (
                  <>
                    {isBusiness && <Crown className="w-3.5 h-3.5 text-[#ff6b00]" />}
                    <span className="text-[#ff6b00]">{sub.planTitle || sub.planId || 'Активен'}</span>
                    {sub.viaTeam && <span className="text-[11.5px] font-normal text-[#a3a3a3]">(команда)</span>}
                  </>
                ) : (
                  <span className="text-[#a3a3a3]">Без подписки</span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[#8a8a8a]">Подписка до</span>
              <span className="text-white tabular-nums">{sub?.active ? fmtDate(sub.until) : '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[#8a8a8a]">Интервал парсинга</span>
              <span className="text-white">{cooldownText(me)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[#8a8a8a]">Запросы сегодня</span>
              <span className="text-white tabular-nums">
                {me.quota?.unlimited || me.unlimitedParse
                  ? `${me.quota?.used ?? 0} · без лимита`
                  : `${me.quota?.used ?? 0} / ${me.quota?.limit ?? 40}`}
                {(me.quota?.bonusToday ?? 0) > 0 && (
                  <span className="ml-1.5 text-[12px] text-[#ff6b00]">(+{me.quota?.bonusToday})</span>
                )}
              </span>
            </div>
            {user.tgId != null && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[#8a8a8a]">Telegram ID</span>
                <span className="text-white tabular-nums">{user.tgId}</span>
              </div>
            )}
            {user.email && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[#8a8a8a]">Email</span>
                <span className="text-white truncate max-w-[240px]">{user.email}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[#8a8a8a]">ID аккаунта</span>
              <button
                type="button"
                onClick={() => copyText(user.id, 'id')}
                className="inline-flex items-center gap-1.5 text-[12.5px] text-[#c4c4c4] hover:text-white cursor-pointer"
              >
                <span className="font-mono">{user.id.slice(0, 8)}…</span>
                {copiedKey === 'id' ? <Check className="w-3.5 h-3.5 text-[#34d399]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            {user.createdAt && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[#8a8a8a]">В сервисе с</span>
                <span className="text-white tabular-nums">{fmtDate(user.createdAt)}</span>
              </div>
            )}
          </div>
        )}

        {/* ── ВКЛАДКА: БАЛАНС ── */}
        {newFeaturesEnabled && tab === 'balance' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#F26522]/40 bg-[#F26522]/[.05] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[12px] uppercase tracking-wider text-[#d4d4d4]">Единый баланс</p>
                  <p className="mt-1 font-heading text-3xl font-semibold text-white tabular-nums">
                    {fmtRub(balanceKopecks)} ₽
                  </p>
                  <p className="mt-1 text-[12.5px] text-[#a3a3a3]">
                    Подписки, токены, лимиты поиска, API и публикация сайтов.
                  </p>
                </div>
                <Wallet className="w-6 h-6 text-[#ff6b00] shrink-0" />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.1] pt-3 text-[12px]">
                <div>
                  <p className="text-[#8a8a8a]">Пополнено</p>
                  <p className="mt-0.5 font-semibold text-white tabular-nums">
                    {fmtRub(wallet?.totalDepositedKopecks ?? me.wallet?.totalDepositedKopecks ?? 0)} ₽
                  </p>
                </div>
                <div>
                  <p className="text-[#8a8a8a]">Потрачено</p>
                  <p className="mt-0.5 font-semibold text-white tabular-nums">
                    {fmtRub(wallet?.totalSpentKopecks ?? me.wallet?.totalSpentKopecks ?? 0)} ₽
                  </p>
                </div>
                <div>
                  <p className="text-[#8a8a8a]">С рефералов</p>
                  <p className="mt-0.5 font-semibold text-[#ff6b00] tabular-nums">
                    {fmtRub(wallet?.totalReferralEarnedKopecks ?? me.wallet?.totalReferralEarnedKopecks ?? 0)} ₽
                  </p>
                </div>
              </div>
            </div>

            {/* Пополнение */}
            <div className="rounded-xl border border-white/[0.1] bg-black p-4 space-y-3">
              <p className="text-[13.5px] font-semibold text-white">Пополнить баланс</p>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_AMOUNTS.map((sum) => (
                  <button
                    key={sum}
                    type="button"
                    onClick={() => { setTopupAmount(String(sum)); setError(''); }}
                    className={`px-3 py-1.5 rounded-lg border text-[12.5px] font-medium tabular-nums cursor-pointer transition-colors ${
                      topupAmount === String(sum)
                        ? 'border-[#ff6b00] bg-[#ff6b00]/10 text-[#ff6b00]'
                        : 'border-white/[0.12] text-[#d4d4d4] hover:border-[#ff6b00]/60'
                    }`}
                  >
                    {sum.toLocaleString('ru-RU')} ₽
                  </button>
                ))}
              </div>
              <div className="flex items-center rounded-lg border border-white/[0.14] bg-[#0a0a0a] focus-within:border-[#ff6b00]">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Сумма пополнения баланса"
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(e.target.value.replace(/\D/g, '').slice(0, 7))}
                  placeholder={String(minTopup)}
                  className="h-10 min-w-0 flex-1 bg-transparent px-3 text-[14px] text-white tabular-nums outline-none"
                />
                <span className="pr-3 text-[13.5px] text-[#8a8a8a]">₽</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void handleTopup('cryptobot')}
                  className="h-10 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {busy === 'topup:cryptobot' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  CryptoBot
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void handleTopup('xrocket')}
                  className="h-10 rounded-lg border border-white/[0.14] hover:border-[#ff6b00] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {busy === 'topup:xrocket' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5 text-[#ff6b00]" />}
                  xRocket
                </button>
                <a
                  href={requisitesHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => { void handleRequestTopup(); }}
                  className="h-10 rounded-lg border border-white/[0.14] hover:border-[#ff6b00] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <CreditCard className="w-3.5 h-3.5 text-[#ff6b00]" />
                  Реквизиты
                </a>
              </div>
              {topupUrl && (
                <a
                  href={topupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 rounded-lg border border-[#ff6b00]/50 bg-[#ff6b00]/[.06] px-4 py-2.5 text-[13px] font-semibold text-[#ff6b00] hover:text-white transition-colors"
                >
                  Перейти к оплате в {topupProvider} <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <p className="text-[11.5px] text-[#737373]">Минимум — {minTopup} ₽.</p>
            </div>

            {/* Продление лимитов поиска */}
            {!me.unlimitedParse && limitPacks.length > 0 && (
              <div className="rounded-xl border border-white/[0.1] bg-black p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-white">
                    <Zap className="w-4 h-4 text-[#ff6b00]" /> Продлить лимиты поиска сегодня
                  </p>
                  <span className="text-[12px] text-[#a3a3a3] tabular-nums">
                    {me.quota?.used ?? 0} / {me.quota?.limit ?? 40}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  {limitPacks.map((pack) => (
                    <button
                      key={pack.id}
                      type="button"
                      disabled={!!busy}
                      onClick={() => void handleBuyLimitPack(pack.id, pack.title)}
                      className="flex flex-col items-start justify-between gap-2 rounded-lg border border-white/[0.12] bg-[#0a0a0a] hover:border-[#ff6b00] p-3 text-left transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <span className="text-[12.5px] font-medium text-white leading-snug">{pack.title}</span>
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#ff6b00] tabular-nums">
                        {busy === `limit:${pack.id}` && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {pack.priceRub.toLocaleString('ru-RU')} ₽
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* История операций */}
            <div className="rounded-xl border border-white/[0.1] bg-black p-4">
              <p className="text-[13.5px] font-semibold text-white mb-2.5">История операций</p>
              {loadingWallet ? (
                <div className="flex items-center gap-2 text-[13px] text-[#8a8a8a]">
                  <Loader2 className="w-4 h-4 animate-spin" /> Загружаем…
                </div>
              ) : !wallet?.transactions?.length ? (
                <p className="text-[13px] text-[#8a8a8a]">Операций пока нет.</p>
              ) : (
                <ul className="divide-y divide-white/[0.08] max-h-56 overflow-y-auto">
                  {wallet.transactions.map((tx) => (
                    <li key={tx.id} className="flex items-start justify-between gap-3 py-2.5 text-[13px]">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className={`mt-0.5 shrink-0 ${tx.amountKopecks > 0 ? 'text-[#34d399]' : 'text-[#ff6b00]'}`}>
                          {tx.amountKopecks > 0 ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                        </span>
                        <div className="min-w-0">
                          <p className="text-white truncate">{tx.title || txLabel(tx.kind)}</p>
                          <p className="text-[11.5px] text-[#737373] tabular-nums">{fmtDateTime(tx.createdAt)}</p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-semibold tabular-nums ${
                          tx.amountKopecks > 0 ? 'text-[#34d399]' : 'text-white'
                        }`}
                      >
                        {tx.amountKopecks > 0 ? '+' : ''}
                        {fmtRub(tx.amountKopecks)} ₽
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* ── ВКЛАДКА: РЕФЕРАЛЬНАЯ ПРОГРАММА (15%) ── */}
        {newFeaturesEnabled && tab === 'referral' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#F26522]/40 bg-[#F26522]/[.05] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#ff6b00]">
                    <Gift className="w-4 h-4" /> Реферальная программа — 15%
                  </p>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#d4d4d4]">
                    Приглашайте друзей по вашей ссылке и получайте <strong className="text-white">15% с каждой их покупки</strong> — подписки, токены, лимиты поиска, API и публикация сайтов. Бонусы автоматически зачисляются на ваш баланс.
                  </p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/[0.1] pt-3">
                <div>
                  <p className="text-[12px] text-[#a3a3a3]">Приглашено друзей</p>
                  <p className="mt-0.5 font-heading text-2xl font-semibold text-white tabular-nums">
                    {referral?.totalInvited ?? 0}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-[#a3a3a3]">Заработано на баланс</p>
                  <p className="mt-0.5 font-heading text-2xl font-semibold text-[#ff6b00] tabular-nums">
                    {fmtRub(referral?.totalEarnedKopecks ?? me.wallet?.totalReferralEarnedKopecks ?? 0)} ₽
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.1] bg-black p-4 space-y-3">
              <p className="text-[13.5px] font-semibold text-white">Ваша реферальная ссылка</p>
              {loadingRef ? (
                <div className="flex items-center gap-2 text-[13px] text-[#8a8a8a]">
                  <Loader2 className="w-4 h-4 animate-spin" /> Готовим ссылку…
                </div>
              ) : referral?.inviteUrl ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={referral.inviteUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 h-10 rounded-lg border border-white/[0.14] bg-[#0a0a0a] px-3 text-[12.5px] text-[#e5e5e5] font-mono outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(referral.inviteUrl, 'invite')}
                    className="h-10 px-3.5 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  >
                    {copiedKey === 'invite' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedKey === 'invite' ? 'Скопировано' : 'Копировать'}</span>
                  </button>
                </div>
              ) : (
                <p className="text-[13px] text-[#8a8a8a]">Не удалось загрузить реферальную ссылку.</p>
              )}
              <p className="text-[11.5px] text-[#737373]">
                Пополнение баланса не начисляет бонус — 15% приходят с реальных оплат и списаний на сервисе.
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.1] bg-black p-4">
              <p className="text-[13.5px] font-semibold text-white mb-2.5">Приглашённые пользователи</p>
              {!referral?.referrals?.length ? (
                <p className="rounded-lg border border-dashed border-white/[0.1] px-3.5 py-3 text-[13px] text-[#8a8a8a]">
                  Пока никто не перешёл по вашей ссылке. Поделитесь ею с коллегами или друзьями.
                </p>
              ) : (
                <ul className="space-y-2 max-h-56 overflow-y-auto">
                  {referral.referrals.map((r) => (
                    <li
                      key={r.userId}
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#0a0a0a] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-medium text-white truncate">{r.displayName}</p>
                        <p className="text-[12px] text-[#8a8a8a] tabular-nums">
                          с {fmtDate(r.joinedAt)} · покупок: {r.purchasesCount}
                        </p>
                      </div>
                      <span className="shrink-0 text-[13px] font-semibold text-[#ff6b00] tabular-nums">
                        +{fmtRub(r.earnedKopecks)} ₽
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* ── ВКЛАДКА: КОМАНДА (Business) ── */}
        {newFeaturesEnabled && tab === 'team' && (
          <div className="rounded-xl border border-white/[0.1] bg-black p-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="inline-flex items-center gap-2 text-[14px] font-semibold text-white">
                <Users className="w-4 h-4 text-[#ff6b00]" />
                Команда (тариф Business)
              </h4>
              {team?.isOwner && (
                <span className="text-[12.5px] text-[#a3a3a3] tabular-nums">
                  Приглашено: <strong className="text-white">{team.members.length}</strong> / {team.maxMembers}
                </span>
              )}
            </div>

            {loadingTeam ? (
              <div className="mt-3 flex items-center gap-2 text-[13px] text-[#8a8a8a]">
                <Loader2 className="w-4 h-4 animate-spin" /> Загружаем данные команды…
              </div>
            ) : team?.isOwner && team.inviteUrl ? (
              <div className="mt-3 space-y-3">
                <p className="text-[12.5px] leading-relaxed text-[#a3a3a3]">
                  Поделитесь ссылкой с участниками команды (до {team.maxMembers} чел.). Они получат доступ к возможностям тарифа Business без интервалов и лимитов.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={team.inviteUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 h-10 rounded-lg border border-white/[0.14] bg-[#0a0a0a] px-3 text-[12.5px] text-[#e5e5e5] font-mono outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(team.inviteUrl!, 'team')}
                    title="Скопировать ссылку"
                    aria-label="Скопировать ссылку"
                    className="h-10 px-3 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  >
                    {copiedKey === 'team' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span className="hidden sm:inline">{copiedKey === 'team' ? 'Скопировано' : 'Копировать'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={regenerateLink}
                    disabled={busy === 'regen'}
                    title="Сгенерировать новую ссылку"
                    aria-label="Сгенерировать новую ссылку"
                    className="h-10 w-10 rounded-lg border border-white/[0.14] hover:border-[#ff6b00] text-[#a3a3a3] hover:text-white inline-flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50 transition-colors"
                  >
                    {busy === 'regen' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  </button>
                </div>

                <div className="pt-1">
                  <p className="text-[12px] font-medium uppercase tracking-wider text-[#737373] mb-2">
                    Приглашённые участники
                  </p>
                  {team.members.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-white/[0.1] px-3.5 py-3 text-[13px] text-[#8a8a8a]">
                      Пока никто не присоединился. Отправьте ссылку выше.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {team.members.map((m) => (
                        <li
                          key={m.userId}
                          className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#0a0a0a] px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-medium text-white truncate">
                              {m.firstName || (m.username ? `@${m.username}` : 'Участник')}
                            </p>
                            <p className="text-[12px] text-[#8a8a8a] truncate">
                              {m.username ? `@${m.username}` : m.email || m.userId.slice(0, 8)} · {fmtDate(m.joinedAt)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeMember(m.userId)}
                            disabled={busy === `rm:${m.userId}`}
                            title="Удалить из команды"
                            aria-label="Удалить из команды"
                            className="w-8 h-8 rounded-lg border border-white/[0.1] hover:border-red-400/60 text-[#8a8a8a] hover:text-red-400 inline-flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50 transition-colors"
                          >
                            {busy === `rm:${m.userId}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : team?.memberOf ? (
              <div className="mt-3 space-y-3 text-[13px]">
                <p className="text-[#c4c4c4]">
                  Вы состоите в команде{' '}
                  <strong className="text-white">
                    {team.memberOf.ownerUsername ? `@${team.memberOf.ownerUsername}` : team.memberOf.ownerName}
                  </strong>{' '}
                  (с {fmtDate(team.memberOf.joinedAt)}).
                </p>
                <p className="text-[12.5px] text-[#8a8a8a]">
                  {team.memberOf.active
                    ? 'Вам доступен тариф Business: все функции Ultra и парсинг без интервалов и лимитов.'
                    : 'Подписка владельца команды сейчас неактивна.'}
                </p>
                <button
                  type="button"
                  onClick={leaveTeam}
                  disabled={busy === 'leave'}
                  className="min-h-9 px-3.5 rounded-lg border border-white/[0.14] hover:border-red-400/60 text-[12.5px] text-[#c4c4c4] hover:text-red-400 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {busy === 'leave' ? 'Выходим…' : 'Выйти из команды'}
                </button>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <p className="text-[13px] leading-relaxed text-[#a3a3a3]">
                  Приглашение до 3 участников по ссылке и парсинг без интервалов и лимитов доступны на тарифе <strong className="text-white">Business</strong> (4 400 ₽ / 30 дн.).
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPlans();
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] px-4 text-[13px] font-semibold text-white cursor-pointer transition-colors"
                >
                  Перейти на Business
                </button>
              </div>
            )}
          </div>
        )}

    </>
  );

  const footer = (
        <div className="shrink-0 mt-4 pt-4 border-t border-white/[0.1] flex items-center justify-between gap-3">
          {!sub?.active ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPlans();
              }}
              className="min-h-10 px-4 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-[13.5px] font-semibold text-white cursor-pointer transition-colors"
            >
              Оформить подписку
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPlans();
              }}
              className="min-h-10 px-4 rounded-lg border border-white/[0.14] hover:border-[#ff6b00] text-[13px] text-[#e5e5e5] hover:text-white cursor-pointer transition-colors"
            >
              Сменить тариф
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="inline-flex min-h-10 items-center gap-2 px-4 rounded-lg border border-white/[0.12] hover:border-red-400/60 text-[13px] text-[#a3a3a3] hover:text-red-400 cursor-pointer transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Выйти
          </button>
        </div>
  );

  if (inline) return <div className="max-w-2xl text-white">{content}{footer}</div>;


  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="absolute inset-0 bg-black/80" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Профиль"
        className="relative z-10 w-full max-w-xl h-[min(680px,calc(100dvh-2rem))] flex flex-col overflow-hidden rounded-2xl border border-white/[0.14] bg-[#070707] p-5 sm:p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="absolute top-4 right-4 z-20 w-9 h-9 rounded-lg border border-white/[0.12] hover:border-[#ff6b00] text-[#a3a3a3] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Шапка профиля */}
        <div className="shrink-0 flex items-center justify-between gap-3 pr-11">
          <div className="flex items-center gap-3.5 min-w-0">
            <UserAvatar
              src={user.avatarUrl}
              fallback={initial}
              className="w-11 h-11 rounded-xl border border-[#F26522]/40 font-heading"
              textClassName="text-xl font-semibold"
            />
            <div className="min-w-0">
              <h3 className="font-heading text-lg font-medium text-white truncate">{displayName}</h3>
              <p className="text-[12.5px] text-[#a3a3a3] truncate">
                {user.username ? `@${user.username}` : user.email || 'Аккаунт Fracs'}
              </p>
            </div>
          </div>
          {newFeaturesEnabled && (
            <button
              type="button"
              onClick={() => setTab('balance')}
              className="hidden sm:flex flex-col items-end rounded-lg border border-[#F26522]/35 bg-[#F26522]/[.06] px-3 py-1.5 hover:border-[#ff6b00] transition-colors cursor-pointer shrink-0"
            >
              <span className="text-[10.5px] uppercase tracking-wider text-[#a3a3a3]">Баланс</span>
              <span className="text-[14px] font-semibold text-white tabular-nums">{fmtRub(balanceKopecks)} ₽</span>
            </button>
          )}
        </div>

        {/* Переключатель разделов */}
        {newFeaturesEnabled && (
          <div className="shrink-0 mt-4 grid grid-cols-4 gap-1 rounded-xl border border-white/[0.1] bg-black p-1">
            {navBtn('profile', 'Профиль', UserIcon)}
            {navBtn('balance', 'Баланс', Wallet)}
            {navBtn('referral', '15% Реф.', Gift)}
            {navBtn('team', 'Команда', Users)}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto mt-4 pr-1 [scrollbar-width:thin]">
          {content}
        </div>
        {footer}
      </div>
    </div>
  );
}
