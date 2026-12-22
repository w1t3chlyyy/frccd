import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ClipboardList, Database, Gift, GraduationCap, Loader2, LogOut, Map, Search, Send, ShoppingBag, UploadCloud } from 'lucide-react';
import { api } from './api';
import AppPanel from './gis/AppPanel';
import DemoMaps from './DemoMaps';
import BasePanel from './gis/BasePanel';
import PlansModal from './PlansModal';
import Roulette from './Roulette';
import Tasks from './Tasks';
import Potok from './Potok';
import Market from './Market';
import Publication from './Publication';
import AsciiFlower from './AsciiFlower';
import type { AppConfig, Me } from './types';

function LoginScreen({ onDone }: { onDone: () => void }) {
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
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Левая половина: форма входа (по макету — прижата к левому краю) */}
      <div className="flex-1 flex items-center px-5 sm:px-10 xl:px-[5vw] py-10">
        <div className="w-full max-w-[420px]">
          <h1 className="font-sans text-[34px] sm:text-[42px] leading-[1.08] font-bold tracking-[-0.02em] text-[#ffffff]">
            Личный кабинет
          </h1>
          <p className="mt-4 text-[15px] sm:text-[16px] text-[#cccccc] leading-snug max-w-[420px]">
            Выберите удобный способ входа или регистрации аккаунта
          </p>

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
                    className="mt-4 flex items-center justify-center w-full h-12 rounded-lg bg-white hover:bg-[#ececec] disabled:opacity-60 text-black text-[15px] font-semibold transition-colors cursor-pointer"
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
                    className="mt-4 flex items-center justify-center gap-3 w-full h-12 rounded-lg bg-white hover:bg-[#ececec] disabled:opacity-60 text-black text-[15px] font-semibold transition-colors cursor-pointer"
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

      {/* Правая половина: ASCII-цветок по референсу — распускание ~7 с, затем бесконечное вращение */}
      <div className="hidden lg:flex flex-[1.15] items-center justify-center overflow-hidden py-8 lg:-translate-x-[9vw]">
        <AsciiFlower />
      </div>
    </div>
  );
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

export default function Cabinet() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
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
  const [tab, setTab] = useState<'app' | 'base' | 'bonus' | 'tasks' | 'training' | 'demo' | 'market' | 'publication'>(() => {
    const p = new URLSearchParams(window.location.search);
    const t = p.get('tab');
    if (t === 'base' || t === 'bonus' || t === 'tasks' || t === 'training' || t === 'market' || t === 'publication') {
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

  // Возврат со страницы оплаты: подписка включается вебхуком, поэтому немного опрашиваем.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hasPaid = params.get('paid');
    const hasMarketPaid = params.get('market_paid');
    const hasPublicationPaid = params.get('publication_paid');
    if (!hasPaid && !hasMarketPaid && !hasPublicationPaid) return;
    params.delete('paid');
    params.delete('market_paid');
    params.delete('publication_paid');
    const rest = params.toString();
    window.history.replaceState({}, '', '/app' + (rest ? `?${rest}` : ''));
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
  const logout = async () => { await api.logout(); setMe({ user: null }); };
  const openPlans = () => { setPlansPromo(undefined); setPlansOpen(true); };
  const closePlans = () => { setPlansOpen(false); setPlansPromo(undefined); };

  // Не вошёл — полноэкранный экран входа: слева форма, справа ASCII-цветок.
  if (!me.user) {
    return (
      <div className="ember-cabinet ember-login min-h-screen text-[#ffffff] font-sans antialiased">
        <LoginScreen onDone={refresh} />
        {plansOpen && <PlansModal config={config} onClose={closePlans} onActivated={async () => { await refresh(); closePlans(); }} />}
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
  const tabCls = (active: boolean) =>
    `min-h-11 px-3 sm:px-3.5 py-2.5 -mb-px text-[13.5px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
      active ? 'border-[#ff6b00] text-white [&_svg]:text-[#ff6b00]' : 'border-transparent text-[#a3a3a3] hover:text-white'
    }`;

  return (
    <div className="ember-cabinet min-h-screen bg-black text-[#f5f5f5] font-sans antialiased">
      <header className="sticky top-0 z-10 bg-black/95 backdrop-blur-md border-b border-white/[0.1]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/assets/aistudio/image_a4a02fc4.png" alt="Fracs" className="w-8 h-8 rounded-lg object-cover shrink-0" />
            <span className="font-heading text-[16px] font-semibold tracking-tight text-white whitespace-nowrap shrink-0">Fracs</span>
            <a href="/" className="hidden sm:inline-flex items-center gap-1.5 text-[13px] text-[#a3a3a3] hover:text-white transition-colors whitespace-nowrap shrink-0 ml-1">
              <ArrowLeft className="w-3.5 h-3.5" /> На сайт
            </a>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-[13px] text-[#b3b3b3] truncate max-w-[180px]">
              {me.user.username ? `@${me.user.username}` : me.user.firstName}
            </span>
            {subscribed ? (
              <span className="text-[13px] font-semibold text-[#ff6b00] tabular-nums whitespace-nowrap shrink-0">
                до {me.subscription?.until ? new Date(me.subscription.until).toLocaleDateString('ru-RU') : '—'}
              </span>
            ) : (
              <button onClick={openPlans} className="min-h-9 text-[13px] font-semibold text-white bg-[#F26522] hover:bg-[#ff6b00] rounded-lg px-4 transition-colors cursor-pointer whitespace-nowrap shrink-0">
                Подписка
              </button>
            )}
            <button
              onClick={logout}
              title="Выйти"
              aria-label="Выйти"
              className="w-9 h-9 rounded-lg border border-white/[0.12] hover:border-[#ff6b00]/60 bg-transparent flex items-center justify-center text-[#a3a3a3] hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="px-4 sm:px-6 pb-14 pt-3 max-w-6xl mx-auto">
        <nav aria-label="Разделы кабинета" className="flex gap-1 mb-8 border-b border-white/[0.1] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button onClick={() => setTab('app')} className={tabCls(tab === 'app')}>
            <Map className="w-4 h-4 shrink-0" /> Программа
          </button>
          {demoEnabled && (
            <button onClick={() => setTab('demo')} className={tabCls(tab === 'demo')}>
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" /> Демопоиск
            </button>
          )}
          <button onClick={() => setTab('base')} className={tabCls(tab === 'base')}>
            <Database className="w-4 h-4 shrink-0" /> База
          </button>
          <button onClick={() => setTab('bonus')} className={tabCls(tab === 'bonus')}>
            <Gift className="w-4 h-4 shrink-0" /> Бонусы
          </button>
          <button onClick={() => setTab('tasks')} className={tabCls(tab === 'tasks')}>
            <ClipboardList className="w-4 h-4 shrink-0" /> Задания
          </button>
          <button onClick={() => setTab('market')} className={tabCls(tab === 'market')}>
            <ShoppingBag className="w-4 h-4 shrink-0" /> API
          </button>
          <button onClick={() => setTab('publication')} className={tabCls(tab === 'publication')}>
            <UploadCloud className="w-4 h-4 shrink-0" /> Публикация
          </button>
          <button onClick={() => setTab('training')} className={tabCls(tab === 'training')}>
            <GraduationCap className="w-4 h-4 shrink-0" /> Обучение
          </button>
        </nav>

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
          {tab === 'market' ? <Market config={config} /> : tab === 'publication' ? <Publication config={config} /> : tab === 'demo' ? <DemoMaps /> : tab === 'training' ? <Potok userId={me.user.id} identity={me.user.username ? '@'+me.user.username : me.user.firstName || me.user.id} /> : tab === 'tasks' ? <Tasks /> : tab === 'bonus' ? (
            <Roulette
              onSubscriptionChanged={() => { refresh().catch(() => {}); }}
              onUsePromo={(code) => { setPlansPromo(code); setPlansOpen(true); }}
            />
          ) : subscribed ? (
            tab === 'base' ? <BasePanel /> : <AppPanel />
          ) : (
            <div className="max-w-xl rounded-xl border border-white/[0.1] bg-black p-6 sm:p-8">
              <h1 className="font-heading text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-white">Программа Fracs Parser</h1>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[#a3a3a3]">
                Скачивание программы для Windows, macOS и Linux, ключ лицензии и раздел «База» открываются после оформления подписки.
              </p>
              <button onClick={openPlans} className="mt-5 inline-flex min-h-11 items-center gap-2 px-5 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap">
                Оформить подписку
              </button>
            </div>
          )}
        </div>

        <footer className="mt-12 border-t border-white/[0.1] pt-6 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-[#a3a3a3]">
          <a href="https://t.me/HelpManage" target="_blank" rel="noreferrer" className="hover:text-[#ff6b00] transition-colors">Поддержка: @HelpManage</a>
          <div className="flex flex-wrap items-center gap-5">
            <a href="/privacy" className="hover:text-white transition-colors">Политика</a>
            <a href="/terms" className="hover:text-white transition-colors">Соглашение</a>
            <a href="/offer" className="hover:text-white transition-colors">Оферта</a>
          </div>
        </footer>
      </main>

      {plansOpen && (
        <PlansModal
          config={config}
          initialPromo={plansPromo}
          onClose={closePlans}
          onActivated={async () => { await refresh(); closePlans(); }}
        />
      )}
    </div>
  );
}
