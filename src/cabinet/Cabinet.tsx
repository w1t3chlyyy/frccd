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
                className="flex items-center justify-center gap-3 w-full h-12 rounded-2xl bg-[#F26522] hover:bg-[#e05a1a] text-white text-[15px] font-medium transition-colors"
              >
                <Send className="w-5 h-5" /> Открыть бота в Telegram
              </a>
              <button
                type="button"
                onClick={copyTgUrl}
                className="flex items-center justify-center w-full h-10 rounded-xl border border-[rgba(255,255,255,0.14)] bg-[#111111] hover:bg-[#1a1a1a] text-[13px] text-[#cccccc] transition-colors cursor-pointer"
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
                className="mt-8 flex items-center justify-center gap-3 w-full h-12 rounded-2xl bg-[#F26522] hover:bg-[#e05a1a] disabled:opacity-60 text-white text-[15px] font-medium transition-colors cursor-pointer"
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
                    className="w-full h-12 rounded-2xl bg-[#0b0b0b] border border-[rgba(255,255,255,0.16)] focus:border-[rgba(255,255,255,0.4)] outline-none px-5 text-[15px] text-[#ffffff] placeholder:text-[#888888] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!email.trim()) { setError('Введите адрес эл. почты'); return; }
                      sendCode();
                    }}
                    disabled={busy}
                    className="mt-4 flex items-center justify-center w-full h-12 rounded-2xl bg-[#ffffff] hover:bg-[#f0f0f0] disabled:opacity-60 text-[#0a0a0a] text-[15px] font-semibold transition-colors cursor-pointer"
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
                    className="mt-4 w-full h-12 rounded-2xl bg-[#0b0b0b] border border-[rgba(255,255,255,0.16)] focus:border-[rgba(255,255,255,0.4)] outline-none px-5 text-[18px] tracking-[0.35em] text-[#ffffff] placeholder:text-[#444444] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={verify}
                    disabled={busy || code.length < 6}
                    className="mt-4 flex items-center justify-center gap-3 w-full h-12 rounded-2xl bg-[#ffffff] hover:bg-[#f0f0f0] disabled:opacity-60 text-[#0a0a0a] text-[15px] font-semibold transition-colors cursor-pointer"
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
    <div className="max-w-md mx-auto p-8 text-center">
      <img src="/assets/aistudio/image_a4a02fc4.png" alt="Fracs" className="w-14 h-14 rounded-2xl mx-auto mb-4 object-cover shadow-sm" />
      <h1 className="font-heading text-2xl font-medium text-[#ffffff]">Подпишитесь на каналы</h1>
      <p className="text-[14px] text-[#cccccc] mt-2">Доступ к кабинету открыт только при подписке на обязательные каналы Fracs. Откройте бота, подпишитесь на все каналы и вернитесь сюда.</p>
      {botUrl ? <a href={botUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => {
        const openTelegramLink = (window as any).Telegram?.WebApp?.openTelegramLink;
        if (typeof openTelegramLink === 'function') { event.preventDefault(); openTelegramLink.call((window as any).Telegram.WebApp, botUrl); }
      }} className="mt-6 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-[#F26522] hover:bg-[#e05a1a] text-white text-[14px] font-medium transition-colors">Подписаться</a> : <p className="mt-6 text-sm text-[#cccccc]">Ссылка на бота временно недоступна. Попробуйте позже.</p>}
      <div><button onClick={onRetry} className="mt-3 inline-flex items-center gap-2 px-6 py-3 rounded-full border border-white/20 hover:border-white/50 text-white text-[14px] font-medium transition-colors cursor-pointer">Проверить подписки</button></div>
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
    if (!params.get('paid')) return;
    window.history.replaceState({}, '', '/app');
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

  // Залогинен — кабинет: чёрный фон, белый текст, оранжевый акцент.
  return (
    <div className="ember-cabinet min-h-screen text-[#ffffff] font-sans antialiased">
      <header className="sticky top-0 z-10 bg-[rgba(0,0,0,0.85)] backdrop-blur-md border-b border-[rgba(255,255,255,0.08)]">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/assets/aistudio/image_a4a02fc4.png" alt="Fracs" className="w-9 h-9 rounded-full object-cover shadow-xs" />
            <span className="font-heading text-[15px] font-semibold tracking-tight text-[#ffffff] whitespace-nowrap">Fracs</span>
            <a href="/" className="hidden sm:inline-flex items-center gap-1 text-[13px] text-[#888888] hover:text-[#ffffff] transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> На сайт
            </a>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 pr-0.5">
            <span className="hidden md:inline text-[13px] text-[#cccccc]">{me.user.username ? `@${me.user.username}` : me.user.firstName}</span>
            {subscribed ? (
              <span className="text-[12px] font-medium text-[#F26522] bg-transparent border border-[rgba(242,101,34,0.3)] rounded-full px-3 py-1.5 whitespace-nowrap">
                до {me.subscription?.until ? new Date(me.subscription.until).toLocaleDateString('ru-RU') : '—'}
              </span>
            ) : (
              <button onClick={openPlans} className="text-[13px] font-medium text-white bg-[#F26522] hover:bg-[#e05a1a] rounded-full px-4 py-2 transition-colors cursor-pointer whitespace-nowrap">Подписка</button>
            )}
            <button onClick={logout} title="Выйти" aria-label="Выйти" className="w-9 h-9 rounded-full bg-[rgba(255,255,255,0.08)] border border-[rgba(255,255,255,0.1)] hover:bg-[rgba(255,255,255,0.16)] flex items-center justify-center text-[#888888] hover:text-[#ffffff] transition-colors cursor-pointer">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="px-3 sm:px-6 pb-12 pt-4 max-w-6xl mx-auto">
        {/* Табы-пилюли */}
        <div className="flex gap-1 mb-8 border-b border-[rgba(255,255,255,0.08)] overflow-x-auto">
          <button
            onClick={() => setTab('app')}
            className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'app' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}
          >
            <Map className="w-4 h-4" /> Программа
          </button>
          {demoEnabled && <button onClick={() => setTab('demo')} className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap ${tab === 'demo' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888] hover:text-white'}`}><Search className="w-4 h-4" aria-hidden="true" /> Демопоиск</button>}
          <button
            onClick={() => setTab('base')}
            className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'base' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}
          >
            <Database className="w-4 h-4" /> База
          </button>
          <button
            onClick={() => setTab('bonus')}
            className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'bonus' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}
          >
            <Gift className="w-4 h-4" /> Бонусы
          </button>
          <button onClick={() => setTab('tasks')} className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'tasks' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}><ClipboardList className="w-4 h-4" /> Задания</button>
          {me.admin && <button onClick={() => setTab('market')} className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'market' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}><ShoppingBag className="w-4 h-4" /> Маркет <span className="rounded-full bg-[#F26522]/20 text-[#ff9b65] px-1.5 py-0.5 text-[10px] font-bold uppercase">New</span></button>}
          {me.admin && <button onClick={() => setTab('publication')} className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'publication' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}><UploadCloud className="w-4 h-4" /> Публикация <span className="rounded-full bg-[#F26522]/20 text-[#ff9b65] px-1.5 py-0.5 text-[10px] font-bold uppercase">New</span></button>}
          <button onClick={() => setTab('training')} className={`px-2 sm:px-4 py-3 -mb-px text-[13px] font-medium flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${tab === 'training' ? 'border-[#F26522] text-white' : 'border-transparent text-[#888888] hover:text-white'}`}><GraduationCap className="w-4 h-4" /> Обучение</button>
        </div>

        {/* Главная карточка */}
        <div>
          {paidBanner && (
            <p className="mb-4 text-[13px] text-[#cccccc] border-l-2 border-[#F26522] pl-4 py-2 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#F26522]" /> Ждём подтверждения оплаты…
            </p>
          )}
          {tab === 'market' && me.admin ? <Market config={config} /> : tab === 'publication' && me.admin ? <Publication config={config} /> : tab === 'demo' ? <DemoMaps /> : tab === 'training' ? <Potok userId={me.user.id} identity={me.user.username ? '@'+me.user.username : me.user.firstName || me.user.id} /> : tab === 'tasks' ? <Tasks /> : tab === 'bonus' ? (
            <Roulette
              onSubscriptionChanged={() => { refresh().catch(() => {}); }}
              onUsePromo={(code) => { setPlansPromo(code); setPlansOpen(true); }}
            />
          ) : subscribed ? (
            tab === 'base' ? <BasePanel /> : <AppPanel />
          ) : (
            <div className="text-center py-10">
              <h2 className="font-heading text-2xl font-medium tracking-[-0.02em] text-[#ffffff] sm:text-3xl">Программа Fracs Parser</h2>
              <p className="mt-2 max-w-2xl mx-auto text-[14px] text-[#cccccc]">Программа и ключ лицензии открываются после оформления подписки.</p>
              <button onClick={openPlans} className="mt-5 inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#F26522] hover:bg-[#e05a1a] text-white text-[14px] font-medium transition-colors cursor-pointer">Оформить подписку</button>
            </div>
          )}
        </div>

        <footer className="mt-6 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#888888] px-1">
          <a href="https://t.me/HelpManage" target="_blank" rel="noreferrer" className="hover:text-[#ffffff] underline underline-offset-4">Поддержка: @HelpManage</a>
          <div className="flex flex-wrap items-center gap-4">
            <a href="/privacy" className="hover:text-[#ffffff] underline underline-offset-4">Политика</a>
            <a href="/terms" className="hover:text-[#ffffff] underline underline-offset-4">Соглашение</a>
            <a href="/offer" className="hover:text-[#ffffff] underline underline-offset-4">Оферта</a>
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
