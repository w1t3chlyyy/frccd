import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardList, Database, Gift, GraduationCap, Loader2, Map, Search, Send, Share2, ShoppingBag, UploadCloud, User, Users, Wallet, type LucideIcon } from 'lucide-react';
import { api } from './api';
import AppPanel from './gis/AppPanel';
import DemoMaps from './DemoMaps';
import BasePanel from './gis/BasePanel';
import PlansModal from './PlansModal';
import ProfileModal, { type ProfileTab } from './ProfileModal';
import { UserAvatar } from './UserAvatar';
import Roulette from './Roulette';
import Tasks from './Tasks';
import Potok from './Potok';
import Market from './Market';
import Traffic from './Traffic';
import Publication from './Publication';

import type { AppConfig, Me } from './types';

function LoginScreen({ onDone, newFeaturesEnabled }: { onDone: () => void; newFeaturesEnabled?: boolean }) {
  // Открыто как Telegram Mini App (кнопка «Кабинет» в меню бота): initData подписан
  // ботом — входим автоматически, без «Войти через Telegram» и регистрации.
  const [autoTg, setAutoTg] = useState(false);
  useEffect(() => {
    const initData = (window as any).Telegram?.WebApp?.initData;
    if (!initData) return;
    setAutoTg(true);
    api.tgLogin(initData)
      .then(() => onDone())
      .catch(() => setAutoTg(false)); // не Mini App / просроченный initData — обычная форма входа
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Telegram: создали ссылку — ждём подтверждения в боте (опрос /auth/status).
  const [link, setLink] = useState<{ token: string; url: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  // Email: шаг «форма» (адрес) → шаг «код» (6 цифр из письма).
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!link) return;
    let stopped = false;
    const t = setInterval(async () => {
      try {
        const r = await api.authStatus(link.token);
        if (stopped) return;
        if (r.status === 'ok') onDone();
        if (r.status === 'expired') {
          setLink(null);
          setError('Ссылка устарела. Попробуйте ещё раз.');
        }
      } catch {
        /* повторим на следующем тике */
      }
    }, 1500);
    return () => { stopped = true; clearInterval(t); };
  }, [link, onDone]);

  // Таймер «отправить код ещё раз».
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const startTg = async () => {
    setBusy(true);
    setError('');
    setCopiedLink(false);
    try {
      const r = await api.authStart();
      setLink(r);
    } catch (e: any) {
      setError(e.message || 'Не удалось начать вход');
    } finally {
      setBusy(false);
    }
  };

  const copyTgUrl = async () => {
    if (!link?.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch { /* ignore */ }
  };

  const sendCode = async () => {
    setBusy(true);
    setError('');
    try {
      await api.emailStart(email);
      setStep('code');
      setCooldown(60);
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (e: any) {
      setError(e.message || 'Не удалось отправить код');
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError('');
    try {
      await api.emailVerify(email, code);
      onDone();
    } catch (e: any) {
      setError(e.message || 'Неверный код');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row-reverse lg:items-center lg:justify-center lg:gap-20">
      {/* Левая половина: форма входа (на широком экране стоит справа от видео) */}
      <div className="flex-1 lg:flex-none flex items-center px-5 sm:px-10 lg:px-0 py-10">
        <div className="w-full max-w-[420px] mx-auto lg:w-[420px]">
          <h1 className="font-sans text-[34px] sm:text-[42px] leading-[1.08] font-bold tracking-[-0.02em] text-[#ffffff]">
            Личный кабинет
          </h1>
          <p className="mt-4 text-[15px] sm:text-[16px] text-[#cccccc] leading-snug max-w-[420px]">
            Выберите удобный способ входа или регистрации аккаунта
          </p>
          {newFeaturesEnabled && (() => {
            try { return typeof window !== 'undefined' && window.sessionStorage.getItem('fracs_team_ref'); } catch { return false; }
          })() && (
            <p className="mt-4 rounded-lg border border-[#ff6b00]/40 bg-[#ff6b00]/[.06] px-3.5 py-2.5 text-[13px] text-[#f5f5f5]">
              Вас пригласили в команду Business — войдите, чтобы присоединиться.
            </p>
          )}
          {newFeaturesEnabled && (() => {
            try { return typeof window !== 'undefined' && window.sessionStorage.getItem('fracs_invite_ref'); } catch { return false; }
          })() && (
            <p className="mt-4 rounded-lg border border-[#ff6b00]/40 bg-[#ff6b00]/[.06] px-3.5 py-2.5 text-[13px] text-[#f5f5f5]">
              Вы перешли по реферальной ссылке — войдите, чтобы закрепить приглашение.
            </p>
          )}

          {autoTg ? (
            /* Вход из меню бота: initData уже подписан — просто ждём ответ сервера */
            <div className="mt-8 flex items-center justify-center gap-3 text-[15px] text-[#cccccc]">
              <Loader2 className="w-5 h-5 animate-spin" /> Входим через Telegram…
            </div>
          ) : link ? (
            /* Ожидание подтверждения в Telegram */
            <div className="mt-8 space-y-3">
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-3 w-full h-12 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[15px] font-semibold transition-colors"
              >
                <Send className="w-5 h-5" /> Открыть бота в Telegram
              </a>
              <button
                type="button"
                onClick={copyTgUrl}
                className="flex items-center justify-center w-full h-10 rounded-lg border border-white/[0.14] bg-black hover:border-[#ff6b00] text-[13px] text-[#e5e5e5] hover:text-white transition-colors cursor-pointer"
              >
                {copiedLink ? 'Ссылка скопирована' : 'Скопировать ссылку для входа'}
              </button>
              <p className="pt-1 text-[14px] text-[#888888] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Нажмите «Start» и «Подтвердить вход» в боте
              </p>
              <button
                type="button"
                onClick={() => { setLink(null); setError(''); }}
                className="pt-1 block mx-auto text-[13px] text-[#888888] hover:text-[#ffffff] underline underline-offset-4 cursor-pointer"
              >
                Назад
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={startTg}
                disabled={busy}
                className="mt-8 flex items-center justify-center gap-3 w-full h-12 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] disabled:opacity-60 text-white text-[15px] font-semibold transition-colors cursor-pointer"
              >
                {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />} Войти через Telegram
              </button>

              <div className="my-5 flex items-center gap-4">
                <span className="mx-auto text-[14px] tracking-wide text-[#888888]">ИЛИ</span>
              </div>

              {step === 'form' ? (
                <>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && email) sendCode(); }}
                    placeholder="Адрес эл. почты"
                    className="w-full h-12 rounded-lg bg-black border border-white/[0.14] focus:border-[#ff6b00] outline-none px-4 text-[15px] text-white placeholder:text-[#737373] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!email.trim()) { setError('Введите адрес эл. почты'); return; }
                      sendCode();
                    }}
                    disabled={busy}
                    className="mt-4 flex items-center justify-center w-full h-12 rounded-lg bg-[#fff] hover:bg-[#ececec] disabled:opacity-60 text-black text-[15px] font-semibold transition-colors cursor-pointer"
                  >
                    {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Продолжить с почтой'}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-[14px] text-[#888888]">
                    Код отправлен на <span className="text-[#ffffff]">{email}</span>
                  </p>
                  <p className="mt-1 text-[12px] text-[#666666]">
                    Письмо не пришло? Проверьте папку «Спам» и «Промоакции».
                  </p>
                  <input
                    ref={codeRef}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    onKeyDown={(e) => { if (e.key === 'Enter' && code.length >= 6) verify(); }}
                    placeholder="000000"
                    className="mt-4 w-full h-12 rounded-lg bg-black border border-white/[0.14] focus:border-[#ff6b00] outline-none px-4 text-[18px] tracking-[0.35em] text-white placeholder:text-[#444444] transition-colors tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={verify}
                    disabled={busy || code.length < 6}
                    className="mt-4 flex items-center justify-center gap-3 w-full h-12 rounded-lg bg-[#fff] hover:bg-[#ececec] disabled:opacity-60 text-black text-[15px] font-semibold transition-colors cursor-pointer"
                  >
                    {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Подтвердить'}
                  </button>
                  <div className="mt-4 flex items-center justify-between text-[13px]">
                    <button
                      type="button"
                      onClick={() => { setStep('form'); setError(''); }}
                      className="text-[#888888] hover:text-[#ffffff] underline underline-offset-4 cursor-pointer"
                    >
                      Назад
                    </button>
                    <button
                      type="button"
                      onClick={() => sendCode()}
                      disabled={cooldown > 0 || busy}
                      className="text-[#888888] hover:text-[#ffffff] disabled:opacity-50 underline underline-offset-4 cursor-pointer"
                    >
                      {cooldown > 0 ? `Отправить ещё раз через ${cooldown} с` : 'Отправить код ещё раз'}
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {error && <p className="mt-4 text-[14px] text-[#F26522]">{error}</p>}

          <p className="mt-8 text-[13.5px] text-[#888888] leading-relaxed">
            Входя в кабинет, вы принимаете{' '}
            <a href="/terms" className="text-[#cccccc] hover:text-[#ffffff] underline underline-offset-2">пользовательское соглашение</a>{' '}
            и{' '}
            <a href="/privacy" className="text-[#cccccc] hover:text-[#ffffff] underline underline-offset-2">политику конфиденциальности</a>.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-center px-6 pb-8 lg:p-0 lg:w-[min(680px,75svh,50vw)]">
        <BrandFilm />
      </div>
    </div>
  );
}

function BrandFilm() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current!;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !reduced.matches) void video.play().catch(() => {});
      else video.pause();
    });
    const sync = () => {
      observer.disconnect();
      if (reduced.matches) video.pause();
      else observer.observe(video);
    };
    sync();
    reduced.addEventListener('change', sync);
    return () => { observer.disconnect(); reduced.removeEventListener('change', sync); };
  }, []);
  return <video ref={ref} muted loop playsInline disablePictureInPicture disableRemotePlayback tabIndex={-1} preload="none"
    aria-label="Фирменный ролик Fracs" poster="/fracs-intro.webp" src="/fracs-intro.mp4"
    className="pointer-events-none aspect-square w-full max-w-[min(680px,75svh)] rounded-[28px] bg-black object-cover ring-1 ring-white/10" />;
}

function ChannelsRequired({ onRetry, botUsername }: { onRetry: () => void; botUsername?: string }) {
  const botUrl = botUsername && /^[A-Za-z0-9_]{5,32}$/.test(botUsername) ? `https://t.me/${botUsername}?start=ref_channels` : '';
  return (
    <div className="max-w-md mx-auto p-6 sm:p-8 text-center">
      <img src="/assets/aistudio/image_a4a02fc4.png" alt="Fracs" className="w-14 h-14 rounded-xl mx-auto mb-5 object-cover" />
      <h1 className="font-heading text-2xl font-medium tracking-[-0.02em] text-white">Подпишитесь на каналы</h1>
      <p className="text-[14px] leading-relaxed text-[#b3b3b3] mt-2">Доступ к кабинету открыт после подписки на обязательные каналы Fracs. Откройте бота, подпишитесь и вернитесь сюда.</p>
      {botUrl ? <a href={botUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => {
        const openTelegramLink = (window as any).Telegram?.WebApp?.openTelegramLink;
        if (typeof openTelegramLink === 'function') { event.preventDefault(); openTelegramLink.call((window as any).Telegram.WebApp, botUrl); }
      }} className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 px-6 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[14px] font-semibold transition-colors whitespace-nowrap">Подписаться</a> : <p className="mt-6 text-sm text-[#b3b3b3]">Ссылка на бота временно недоступна. Попробуйте позже.</p>}
      <div><button onClick={onRetry} className="mt-3 inline-flex min-h-11 items-center gap-2 px-6 rounded-lg border border-white/[0.14] hover:border-[#ff6b00] text-[#f0f0f0] hover:text-white text-[14px] font-medium transition-colors cursor-pointer whitespace-nowrap">Проверить подписки</button></div>
    </div>
  );
}

const ICONS: Record<string, LucideIcon> = {
  app: Map, demo: Search, base: Database, training: GraduationCap, tasks: ClipboardList, bonus: Gift,
  traffic: Send, publication: UploadCloud, market: ShoppingBag, profile: User, balance: Wallet, referral: Share2, team: Users,
};

// Оранжевая черта стоит под иконкой и названием, по их ширине.
function NavLabel({ id, label, active }: { id: string; label: string; active: boolean }) {
  const Icon = ICONS[id];
  return (
    <span className={`inline-flex items-center gap-3 pb-1.5 border-b-2 ${active ? 'border-[#F26522]' : 'border-transparent'}`}>
      <Icon className={`w-6 h-6 shrink-0 ${active ? 'text-[#F26522]' : ''}`} aria-hidden="true" />{label}
    </span>
  );
}

const PROFILE_SECTIONS: Record<ProfileTab, [string, string]> = {
  profile: ['Профиль', 'Данные аккаунта'], balance: ['Баланс', 'Пополнение и история операций'],
  referral: ['Рефералы', '15% с покупок приглашённых'], team: ['Команда', 'Участники и приглашения'],
};

const SECTIONS: Record<string, [string, string]> = {
  app: ['Программа', 'Парсер клиентов для Windows, macOS и Linux'], demo: ['Демопоиск', 'Пробный поиск компаний на карте'], base: ['База', 'Ваши лиды и история работы с ними'],
  traffic: ['Трафик', 'Подписчики для вашего канала или чата'], publication: ['Публикация', 'Сайт из ZIP-архива на адресе .fracs.pro'], market: ['API нейросетей', 'Модели, ключи и расходы с единого баланса'],
  training: ['Обучение', 'Тренировки переговоров'], tasks: ['Задания', 'Выполняйте и получайте подписку'], bonus: ['Бонусы', 'Подарки и промокоды'],
};

export default function Cabinet() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<ProfileTab>('profile');
  const [teamNotice, setTeamNotice] = useState('');
  // Промокод приза рулетки: открываем окно подписки сразу с применённой скидкой.
  const [plansPromo, setPlansPromo] = useState<string | undefined>(undefined);
  const [paidBanner, setPaidBanner] = useState(false);
  const [sectionPaidNotice, setSectionPaidNotice] = useState('');
  const [demoEnabled, setDemoEnabled] = useState(false);
  useEffect(() => {
    if (!me?.user) { setDemoEnabled(false); return; }
    let active = true;
    fetch('/api/cabinet-demo', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null)
      .then(d => { if (active) setDemoEnabled(d?.enabled === true); }).catch(() => { if (active) setDemoEnabled(false); });
    return () => { active = false; };
  }, [me?.user?.id]);
  // Вкладка кабинета: «Карты 2ГИС» (программа) или «База» (миниапп-просмотр карточек).
  // Кнопка «Открыть базу» в боте ведёт на /app?tab=base — открываем сразу Базу.
  // ВАЖНО: хук объявлен до любых условных return, иначе число хуков
  // меняется между рендерами → React error #310.
  const [menu, setMenu] = useState(false);
  const [tab, setTab] = useState<'app' | 'base' | 'bonus' | 'tasks' | 'training' | 'demo' | 'market' | 'publication' | 'traffic'>(() => {
    const p = new URLSearchParams(window.location.search);
    const t = p.get('tab');
    if (t === 'base' || t === 'bonus' || t === 'tasks' || t === 'training' || t === 'market' || t === 'publication' || t === 'traffic') {
      p.delete('tab');
      const rest = p.toString();
      window.history.replaceState({}, '', '/app' + (rest ? `?${rest}` : ''));
      return t;
    }
    return 'app';
  });

  const refresh = useCallback(async () => {
    const m = await api.me();
    setMe(m);
    return m;
  }, []);

  useEffect(() => {
    api.config().then(setConfig).catch(() => {});
    refresh().catch(() => setMe({ user: null }));
  }, [refresh]);

  // Сохраняем коды приглашения (?ref= — команда Business, ?invite= — реферальная программа 15%).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let dirty = false;
    const ref = params.get('ref');
    if (ref && /^[A-Za-z0-9_-]{6,32}$/.test(ref)) {
      try { window.sessionStorage.setItem('fracs_team_ref', ref); } catch { /* ignore */ }
      params.delete('ref');
      dirty = true;
    }
    const invite = params.get('invite');
    if (invite && /^[A-Za-z0-9_-]{6,32}$/.test(invite)) {
      try { window.sessionStorage.setItem('fracs_invite_ref', invite); } catch { /* ignore */ }
      params.delete('invite');
      dirty = true;
    }
    if (dirty) {
      const rest = params.toString();
      window.history.replaceState({}, '', '/app' + (rest ? `?${rest}` : ''));
    }
  }, []);

  useEffect(() => {
    if (!me?.user || !me.newFeaturesEnabled) return;
    let pendingRef = '';
    try { pendingRef = window.sessionStorage.getItem('fracs_team_ref') || ''; } catch { pendingRef = ''; }
    if (pendingRef) {
      try { window.sessionStorage.removeItem('fracs_team_ref'); } catch { /* ignore */ }
      api.teamJoin(pendingRef)
        .then(async (r) => {
          setTeamNotice(
            r.alreadyMember
              ? `Вы уже состоите в команде ${r.ownerName}.`
              : `Вы присоединились к команде ${r.ownerName}! Доступен тариф Business без интервалов и лимитов.`,
          );
          await refresh().catch(() => {});
        })
        .catch((e: any) => {
          setTeamNotice(e?.message || 'Не удалось присоединиться к команде по ссылке.');
        });
    }

    let pendingInvite = '';
    try { pendingInvite = window.sessionStorage.getItem('fracs_invite_ref') || ''; } catch { pendingInvite = ''; }
    if (pendingInvite) {
      try { window.sessionStorage.removeItem('fracs_invite_ref'); } catch { /* ignore */ }
      api.referralApply(pendingInvite)
        .then(async (r) => {
          if (!r.alreadyApplied) {
            setTeamNotice(`Реферальная ссылка от ${r.referrerName} успешно применена.`);
          }
          await refresh().catch(() => {});
        })
        .catch(() => { /* silently ignore already-referred / self-referral */ });
    }
  }, [me?.user?.id, me?.newFeaturesEnabled, refresh]);

  // Возврат со страницы оплаты: подписка включается вебхуком, поэтому немного опрашиваем.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hasPaid = params.get('paid');
    const hasMarketPaid = params.get('market_paid');
    const hasPublicationPaid = params.get('publication_paid');
    const hasWalletPaid = params.get('wallet_paid');
    if (!hasPaid && !hasMarketPaid && !hasPublicationPaid && !hasWalletPaid) return;
    params.delete('paid');
    params.delete('market_paid');
    params.delete('publication_paid');
    params.delete('wallet_paid');
    const rest = params.toString();
    window.history.replaceState({}, '', '/app' + (rest ? `?${rest}` : ''));
    if (hasWalletPaid) {
      setProfileTab('balance');
      setProfileOpen(true);
      setSectionPaidNotice('Оплата получена. Баланс обновится автоматически в течение минуты.');
      void refresh().catch(() => {});
      return;
    }
    if (hasMarketPaid) {
      setTab('market');
      setSectionPaidNotice('Оплата получена. Баланс API обновится автоматически в течение минуты.');
      return;
    }
    if (hasPublicationPaid) {
      setTab('publication');
      setSectionPaidNotice('Оплата получена. Доступ к публикации обновится автоматически в течение минуты.');
      return;
    }
    setPaidBanner(true);
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      const m = await refresh().catch(() => null);
      if (m?.subscription?.active || tries >= 15) {
        clearInterval(t);
        if (m?.subscription?.active) setPaidBanner(false);
      }
    }, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  // Вход по индивидуальной ссылке из бота (/app?token=…): опрашиваем /auth/status.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (!token) return;
    params.delete('token');
    const rest = params.toString();
    window.history.replaceState({}, '', '/app' + (rest ? `?${rest}` : ''));
    let stopped = false;
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      try {
        const r = await api.authStatus(token);
        if (stopped) return;
        if (r.status === 'ok') { clearInterval(t); await refresh(); }
        else if (r.status === 'expired' || tries >= 20) { clearInterval(t); }
      } catch { /* повторим на следующем тике */ }
    }, 1500);
    return () => { stopped = true; clearInterval(t); };
  }, [refresh]);

  if (!config || !me) {
    return (
      <div className="ember-cabinet min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#888888]" />
      </div>
    );
  }

  const subscribed = !!me.subscription?.active;
  const showNew = Boolean(me.newFeaturesEnabled);
  const balanceKopecks = me.wallet?.balanceKopecks ?? 0;
  const balanceLabel = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: balanceKopecks % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(balanceKopecks / 100);
  const logout = async () => { await api.logout(); setMe({ user: null }); };
  const openPlans = () => { setPlansPromo(undefined); setPlansOpen(true); };
  const closePlans = () => { setPlansOpen(false); setPlansPromo(undefined); };
  const openProfile = (t: ProfileTab = 'profile') => { setProfileTab(showNew ? t : 'profile'); setProfileOpen(true); };

  // Не вошёл — полноэкранный экран входа: слева форма, справа ASCII-цветок.
  if (!me.user) {
    return (
      <div className="ember-cabinet ember-login min-h-screen text-[#ffffff] font-sans antialiased">
        <LoginScreen onDone={refresh} newFeaturesEnabled={config.newFeaturesEnabled} />
        {plansOpen && <PlansModal config={config} newFeaturesEnabled={false} onClose={closePlans} onActivated={async () => { await refresh(); closePlans(); }} />}
      </div>
    );
  }

  // Нет подписки на обязательные каналы — просим подписаться.
  if (me.channelsRequired) {
    return (
      <div className="ember-cabinet min-h-screen text-[#ffffff] font-sans antialiased flex items-center justify-center px-4 py-10">
        <ChannelsRequired onRetry={refresh} botUsername={config.botUsername} />
      </div>
    );
  }

  // Единая тема кабинета: чистый чёрный, тонкие обводки, сочный оранжевый акцент #ff6b00 / #F26522.
  return (
    <div className="ember-cabinet min-h-screen bg-black text-[#f5f5f5] font-sans antialiased">
      <div className="lg:hidden sticky top-0 z-20 h-14 px-4 flex items-center justify-between bg-black border-b border-white/10">
        <b>Fracs</b>
        <button type="button" aria-expanded={menu} onClick={() => setMenu(!menu)} className="h-9 px-3 rounded-md border border-white/15">{menu ? 'Закрыть' : 'Меню'}</button>
      </div>
      <aside className={`${menu ? 'flex' : 'hidden'} lg:flex fixed z-20 top-14 lg:top-0 bottom-0 left-0 w-full sm:w-72 flex-col overflow-y-auto bg-black border-r border-white/10 text-[13px]`}>
        <a href="/" className="hidden lg:flex items-center gap-2.5 h-14 shrink-0 px-4 border-b border-white/10 text-[15px] font-semibold"><img src="/assets/aistudio/image_a4a02fc4.png" alt="" className="w-7 h-7 rounded-md" />Fracs</a>
        <button type="button" aria-expanded={profileOpen} onClick={() => profileOpen ? setProfileOpen(false) : openProfile('profile')} className="flex shrink-0 items-center gap-3 px-4 py-4 border-b border-white/10 text-left cursor-pointer hover:bg-white/5">
          <UserAvatar src={me.user.avatarUrl} fallback={me.user.firstName || me.user.username || me.user.email || 'U'} className="w-9 h-9 rounded-md" textClassName="text-[13px]" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px]">{me.user.username ? `@${me.user.username}` : me.user.firstName}</span>
            {showNew && <span className="block text-[12px] text-[#8b8b8b] tabular-nums">{balanceLabel} ₽</span>}
          </span>
          <span aria-hidden="true" className="text-[#8b8b8b]">{profileOpen ? '×' : '›'}</span>
        </button>
        <div className="overflow-x-hidden shrink-0">
          <div className={`flex w-[200%] items-start transition-transform duration-300 motion-reduce:transition-none ${profileOpen ? '-translate-x-1/2' : ''}`}>
            <div className={`w-1/2 transition-[visibility] duration-300 ${profileOpen ? 'invisible' : ''}`}>
        <nav aria-label="Разделы кабинета" className="py-1">
          {([['Парсер',[['app','Программа'],...(demoEnabled?[['demo','Демопоиск']]:[]),['base','База']]],['Ещё',[['training','Обучение'],['tasks','Задания'],['bonus','Бонусы']]],['Новые',[['traffic','Трафик'],['publication','Публикация'],['market','API']]]] as [string, string[][]][]).map(([group, list]) => (
            <div key={group}>
              <p className="px-4 pt-5 pb-1 text-[13px] text-[#8b8b8b]">{group}</p>
              {list.map(([id, label]) => <button key={id} type="button" onClick={() => { setTab(id as typeof tab); setProfileOpen(false); setMenu(false); }} aria-current={!profileOpen && tab === id ? 'page' : undefined} className={`flex w-full items-center justify-start px-4 py-2.5 text-[18px] cursor-pointer ${!profileOpen && tab === id ? 'text-white' : 'text-[#b5b5b5] hover:text-white'}`}><NavLabel id={id} label={label} active={!profileOpen && tab === id} />{group === 'Новые' && <span className="ml-2 self-center shrink-0 rounded border border-dashed border-[#F26522]/60 px-1.5 py-[3px] text-[10px] font-bold uppercase leading-none tracking-wide text-[#F26522]">NEW</span>}<span aria-hidden="true" className="ml-auto pl-3 text-[16px] text-[#8b8b8b]">›</span></button>)}
            </div>
          ))}
        </nav>
            </div>
            <div className={`w-1/2 py-1 transition-[visibility] duration-300 ${profileOpen ? '' : 'invisible'}`}>
              <button type="button" onClick={() => setProfileOpen(false)} className="block w-full px-4 py-3 text-[15px] text-[#8b8b8b] hover:text-white cursor-pointer">← Все разделы</button>
              {(Object.entries(PROFILE_SECTIONS) as [ProfileTab, [string, string]][]).filter(([id]) => showNew || id === 'profile').map(([id, [label]]) => <button key={id} type="button" onClick={() => { setProfileTab(id); setMenu(false); }} aria-current={profileTab === id ? 'page' : undefined} className={`flex w-full items-center justify-start px-4 py-2.5 text-[18px] cursor-pointer ${profileTab === id ? 'text-white' : 'text-[#b5b5b5] hover:text-white'}`}><NavLabel id={id} label={label} active={profileTab === id} /><span aria-hidden="true" className="ml-auto pl-3 text-[16px] text-[#8b8b8b]">›</span></button>)}
              <button type="button" onClick={openPlans} className="block w-full px-4 pt-5 pb-2 text-left text-[13px] text-[#8b8b8b] hover:text-white cursor-pointer">
                {subscribed ? `${me.subscription?.planTitle || 'Подписка'} до ${me.subscription?.until ? new Date(me.subscription.until).toLocaleDateString('ru-RU') : '—'}` : 'Оформить подписку'}
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main className="lg:ml-72 min-h-screen flex flex-col px-4 sm:px-8 xl:px-12 pt-8 pb-8">
        <div className="cab-body w-full max-w-6xl mx-auto flex-1 flex flex-col">
        <header className="mb-8 pb-6 border-b border-white/10">
          <p className="cab-title text-[32px] sm:text-[40px] font-semibold leading-tight tracking-tight" role="heading" aria-level={1}>{(profileOpen ? PROFILE_SECTIONS[profileTab] : SECTIONS[tab])[0]}</p>
          <p className="mt-2 text-[16px] text-[#a3a3a3]">{(profileOpen ? PROFILE_SECTIONS[profileTab] : SECTIONS[tab])[1]}</p>
        </header>

        <div>
          {paidBanner && (
            <p className="mb-5 rounded-xl border border-[#ff6b00]/45 bg-[#ff6b00]/[.04] px-4 py-3 text-[13.5px] text-white flex items-center gap-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00] shrink-0" /> Ждём подтверждения оплаты…
            </p>
          )}
          {sectionPaidNotice && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#ff6b00]/45 bg-[#ff6b00]/[.04] px-4 py-3 text-[13.5px] text-white">
              <span>{sectionPaidNotice}</span>
              <button type="button" onClick={() => setSectionPaidNotice('')} className="shrink-0 text-[13px] text-[#ff6b00] hover:text-white underline underline-offset-4 cursor-pointer whitespace-nowrap">
                Скрыть
              </button>
            </div>
          )}
          {teamNotice && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#ff6b00]/45 bg-[#ff6b00]/[.04] px-4 py-3 text-[13.5px] text-white">
              <span>{teamNotice}</span>
              <button type="button" onClick={() => setTeamNotice('')} className="shrink-0 text-[13px] text-[#ff6b00] hover:text-white underline underline-offset-4 cursor-pointer whitespace-nowrap">
                Скрыть
              </button>
            </div>
          )}
          {profileOpen ? (
        <ProfileModal
          config={config}
          me={me}
          newFeaturesEnabled={showNew}
          initialTab={showNew ? profileTab : 'profile'}
          onClose={() => setProfileOpen(false)}
          onLogout={logout}
          onOpenPlans={openPlans}
          onRefresh={refresh}
          inline
          onTabChange={setProfileTab}
        />
          ) : (<>
          {tab === 'market' ? (
            <Market config={config} showBalance={showNew} unifiedBalanceKopecks={balanceKopecks} onBalanceChange={() => { void refresh().catch(() => {}); }} onOpenWallet={showNew ? () => openProfile('balance') : undefined} />
          ) : tab === 'traffic' ? <Traffic userId={me.user.id} bot={config?.botUsername} manager={config?.supportUsername} balance={balanceKopecks} onWallet={showNew ? () => openProfile('balance') : undefined} onPaid={() => { void refresh().catch(() => {}); }} /> : tab === 'publication' ? (
            <Publication config={config} showBalance={showNew} unifiedBalanceKopecks={balanceKopecks} onBalanceChange={() => { void refresh().catch(() => {}); }} onOpenWallet={showNew ? () => openProfile('balance') : undefined} />
          ) : tab === 'demo' ? <DemoMaps /> : tab === 'training' ? <Potok userId={me.user.id} identity={me.user.username ? '@'+me.user.username : me.user.firstName || me.user.id} /> : tab === 'tasks' ? <Tasks /> : tab === 'bonus' ? (
            <Roulette
              onSubscriptionChanged={() => { refresh().catch(() => {}); }}
              onUsePromo={(code) => { setPlansPromo(code); setPlansOpen(true); }}
            />
          ) : subscribed ? (
            tab === 'base' ? <BasePanel /> : <AppPanel />
          ) : (
            <div className="w-full rounded-xl border border-white/[0.1] bg-black p-6 sm:p-8">
              <h1 className="font-heading text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-white">Программа Fracs Parser</h1>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[#a3a3a3]">
                Скачивание программы для Windows, macOS и Linux, ключ лицензии и раздел «База» открываются после оформления подписки.
              </p>
              <button onClick={openPlans} className="mt-5 inline-flex min-h-11 items-center gap-2 px-5 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap">
                Оформить подписку
              </button>
            </div>
          )}
          </>)}
        </div>

        <footer className="mt-auto border-t border-white/[0.1] pt-6 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-[#a3a3a3]">
          <a href="https://t.me/HelpManage" target="_blank" rel="noreferrer" className="hover:text-[#ff6b00] transition-colors">Поддержка: @HelpManage</a>
          <div className="flex flex-wrap items-center gap-5">
            <a href="/privacy" className="hover:text-white transition-colors">Политика</a>
            <a href="/terms" className="hover:text-white transition-colors">Соглашение</a>
            <a href="/offer" className="hover:text-white transition-colors">Оферта</a>
          </div>
        </footer>
        </div>
      </main>

      {plansOpen && (
        <PlansModal
          config={config}
          initialPromo={plansPromo}
          newFeaturesEnabled={showNew}
          balanceKopecks={balanceKopecks}
          onOpenWallet={showNew ? () => openProfile('balance') : undefined}
          onClose={closePlans}
          onActivated={async () => { await refresh(); closePlans(); }}
        />
      )}
    </div>
  );
}
