import { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, ChevronDown, ExternalLink, Image as ImageIcon, Loader2, Search, Wallet } from 'lucide-react';
import { isMarketTopupAmount, parseRubles } from '../../shared/marketTopup';
import { api } from './api';
import ApiConnection from './ApiConnection';
import type { AppConfig } from './types';

type Model = { id: string; title: string; averageRub: number; lessThan: boolean; vision: boolean };
type Account = {
  enabled: boolean;
  balanceKopecks: number;
  spentTodayKopecks?: number;
  spentTotalKopecks?: number;
  reservedPendingKopecks?: number;
  requestsTotal?: number;
  history: { id: string; amountKopecks: number; kind: string; createdAt: string }[];
};
type PendingTopup = { type: 'manual' } | { type: 'online'; method: 'cryptobot' | 'xrocket' } | null;

const rub = (n: number) => new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const provider = (id: string) =>
  ({ anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', deepseek: 'DeepSeek', xai: 'xAI', mistral: 'Mistral', meta: 'Meta' } as Record<string, string>)[
    id.split('/')[0].toLowerCase()
  ] || id.split('/')[0];
const isSafeHttps = (url: string) => /^https:\/\//i.test(url);

export default function Market({ config }: { config: AppConfig }) {
  const [models, setModels] = useState<Model[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [account, setAccount] = useState<Account | null>(null);
  const [query, setQuery] = useState('');
  const [imagesOnly, setImagesOnly] = useState(false);
  const [amount, setAmount] = useState('300');
  const [manual, setManual] = useState<{ requestId: string; supportUsername: string | null } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [invoice, setInvoice] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pendingTopup, setPendingTopup] = useState<PendingTopup>(null);

  const loadAccount = () =>
    fetch('/api/market/account', { credentials: 'same-origin' })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(setAccount)
      .catch(() => setAccount(null));

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/market/catalog', { credentials: 'same-origin', signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((d) => {
        setModels(Array.isArray(d.models) ? d.models : []);
        setState('ready');
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState('error');
      });
    void loadAccount();
    return () => ctrl.abort();
  }, []);

  const shown = useMemo(
    () =>
      models.filter(
        (m) => (!imagesOnly || m.vision) && `${m.title} ${m.id} ${provider(m.id)}`.toLowerCase().includes(query.toLowerCase().trim()),
      ),
    [models, query, imagesOnly],
  );

  const requestManualTopup = () => {
    const v = parseRubles(amount);
    if (v === null) {
      setError('Укажите сумму от 300 до 1 000 000 ₽.');
      return;
    }
    setError('');
    setPendingTopup({ type: 'manual' });
  };

  const requestOnlineTopup = (method: 'cryptobot' | 'xrocket') => {
    const value = amount.trim();
    if (!/^\d{1,7}$/.test(value) || !isMarketTopupAmount(Number(value) * 100)) {
      setError('Укажите целую сумму от 300 до 1 000 000 ₽.');
      return;
    }
    setError('');
    setPendingTopup({ type: 'online', method });
  };

  const confirmTopupAction = async () => {
    if (!pendingTopup) return;
    const action = pendingTopup;
    setPendingTopup(null);
    if (action.type === 'manual') {
      const v = parseRubles(amount);
      if (v === null) {
        setError('Укажите сумму от 300 до 1 000 000 ₽.');
        return;
      }
      setBusy(true);
      setError('');
      setInvoice('');
      try {
        const r = await fetch('/api/market/manual-topups', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amountKopecks: v }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.message);
        setManual(d);
        await loadAccount();
      } catch (e: any) {
        setError(e.message || 'Не удалось создать заявку.');
      } finally {
        setBusy(false);
      }
      return;
    }
    const value = amount.trim();
    if (!/^\d{1,7}$/.test(value) || !isMarketTopupAmount(Number(value) * 100)) {
      setError('Укажите целую сумму от 300 до 1 000 000 ₽.');
      return;
    }
    setBusy(true);
    setError('');
    setManual(null);
    setInvoice('');
    try {
      const p = await api.pay(`market_topup_${Number(value)}`, action.method);
      if (!p.confirmationUrl || !isSafeHttps(p.confirmationUrl)) throw new Error('Некорректная ссылка на оплату.');
      setInvoice(p.confirmationUrl);
    } catch (e: any) {
      setError(e.message || 'Не удалось создать счёт.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl pb-6 text-white">
      <header className="mb-6 border-b border-white/[0.08] pb-6">
        <h1 className="font-heading text-[28px] font-medium leading-tight tracking-[-0.02em] sm:text-4xl">API нейросетей</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-[#a3a3a3]">
          Выберите модель, создайте ключ и отслеживайте расходы с единого баланса.
        </p>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_316px]">
        <div className="contents">
          <section className="order-1 min-w-0 lg:col-start-1 lg:row-start-1 overflow-hidden rounded-xl border border-white/[0.08] bg-[#121212]">
            <div className="border-b border-white/[0.08] px-5 py-5 sm:px-6">
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold tracking-tight text-white">Каталог моделей</h2>
                  <p className="mt-1 text-[13px] text-[#a3a3a3]">Ориентировочная стоимость одного запроса.</p>
                </div>
                {state === 'ready' && (
                  <span className="shrink-0 text-[13px] tabular-nums text-[#a3a3a3]">
                    {shown.length} / {models.length}
                  </span>
                )}
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#0a0a0a] px-3 text-[#a3a3a3] focus-within:border-[#F26522]">
                  <Search size={16} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Найти модель"
                    aria-label="Поиск модели"
                    className="h-10 w-full bg-transparent text-[14px] text-white outline-none placeholder:text-[#6e6e6e]"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setImagesOnly(!imagesOnly)}
                  aria-pressed={imagesOnly}
                  className={`flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg border px-4 text-[13.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    imagesOnly
                      ? 'border-[#F26522] bg-[#F26522]/10 text-[#ff9b65]'
                      : 'border-white/[0.12] text-[#d4d4d4] hover:bg-white/[0.04]'
                  }`}
                >
                  <ImageIcon size={15} /> Изображения
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between px-5 pb-2 pt-3 text-[12px] text-[#a3a3a3] sm:px-6">
              <span>Модель</span>
              <span>За запрос</span>
            </div>

            {state === 'loading' ? (
              <div className="flex h-44 items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-[#F26522]" />
              </div>
            ) : state === 'error' ? (
              <p className="p-6 text-[14px] text-[#a3a3a3]">Каталог временно недоступен. Попробуйте обновить страницу.</p>
            ) : shown.length === 0 ? (
              <p className="p-6 text-[14px] text-[#a3a3a3]">Ничего не найдено. Измените поиск или фильтр.</p>
            ) : (
              <div
                role="region"
                aria-label="Список моделей, прокрутите для просмотра"
                tabIndex={0}
                className="market-models max-h-68 overflow-y-auto focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#F26522]"
              >
                <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                  {shown.map((m) => (
                    <div key={m.id} className="flex min-h-11 items-center gap-3 px-5 py-2.5 sm:px-6 hover:bg-white/[0.025] transition-colors">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-medium text-[#f5f5f5]">
                          {m.title}
                          <span className="ml-2 text-[13px] font-normal text-[#a3a3a3]">{provider(m.id)}</span>
                        </div>
                      </div>
                      {m.vision && <ImageIcon size={15} className="shrink-0 text-[#a3a3a3]" aria-label="Принимает изображения" />}
                      <div className="shrink-0 whitespace-nowrap text-right text-[13.5px] font-medium tabular-nums text-[#f5f5f5]">
                        {m.lessThan ? '<' : '≈'} {rub(m.averageRub)} ₽
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-white/[0.08] px-5 py-3 text-[12.5px] text-[#a3a3a3] sm:px-6">
              Цена зависит от объёма запроса и ответа.
            </div>
          </section>

          <div className="order-3 min-w-0 lg:col-start-1 lg:row-start-2">
            <ApiConnection onUsageChange={() => { void loadAccount(); }} />
          </div>
        </div>

        <aside className="order-2 min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <section className="rounded-xl border border-white/[0.08] bg-[#121212] p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[13px] font-medium text-[#a3a3a3]">
                <Wallet size={15} /> Баланс API
              </span>
              <button
                type="button"
                onClick={loadAccount}
                className="text-[12.5px] text-[#a3a3a3] hover:text-white underline decoration-white/25 underline-offset-4 cursor-pointer"
              >
                Обновить
              </button>
            </div>
            <div className="mt-2 text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-white">
              {account?.enabled ? `${rub(account.balanceKopecks / 100)} ₽` : '—'}
            </div>
            <p className="mt-2.5 text-[12.5px] leading-relaxed text-[#a3a3a3]">
              Списание идёт автоматически по фактическому числу токенов.
            </p>

            {account?.enabled && (
              <dl className="mt-4 divide-y divide-white/[0.07] border-t border-white/[0.08] text-[13px]">
                <div className="flex items-center justify-between py-2">
                  <dt className="text-[#a3a3a3]">Сегодня</dt>
                  <dd className="font-medium tabular-nums text-white">{rub((account.spentTodayKopecks ?? 0) / 100)} ₽</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-[#a3a3a3]">Всего потрачено</dt>
                  <dd className="font-medium tabular-nums text-white">{rub((account.spentTotalKopecks ?? 0) / 100)} ₽</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-[#a3a3a3]">Запросов</dt>
                  <dd className="font-medium tabular-nums text-white">{account.requestsTotal ?? 0}</dd>
                </div>
                {(account.reservedPendingKopecks ?? 0) > 0 && (
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#a3a3a3]">В резерве</dt>
                    <dd className="font-medium tabular-nums text-[#ff9b65]">{rub((account.reservedPendingKopecks ?? 0) / 100)} ₽</dd>
                  </div>
                )}
              </dl>
            )}

            {account?.enabled && (
              <>
                <div className="my-4 h-px bg-white/[0.08]" />
                <label className="block text-[13px] font-medium text-[#e5e5e5]">
                  Сумма пополнения
                  <div className="mt-2 flex items-center rounded-lg border border-white/[0.12] bg-[#0a0a0a] focus-within:border-[#F26522]">
                    <input
                      aria-label="Сумма пополнения, рубли"
                      value={amount}
                      onChange={(e) => { setAmount(e.target.value); setPendingTopup(null); }}
                      inputMode="decimal"
                      className="h-10 min-w-0 flex-1 bg-transparent px-3 text-[14px] tabular-nums text-white outline-none"
                    />
                    <span className="pr-3 text-[14px] text-[#a3a3a3]">₽</span>
                  </div>
                </label>
                <p className="mt-1.5 text-[12px] text-[#a3a3a3]">Минимум — 300 ₽</p>

                {pendingTopup ? (
                  <div role="status" className="mt-4 rounded-lg border border-[#F26522]/40 bg-[#0a0a0a] p-3 text-[13px] leading-relaxed text-[#e5e5e5]">
                    <p>
                      Создать {pendingTopup.type === 'manual' ? 'заявку на пополнение' : 'счёт на оплату'} на{' '}
                      <strong className="tabular-nums text-white">{amount.trim()} ₽</strong>?
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void confirmTopupAction()}
                        className="min-h-10 flex-1 rounded-lg bg-[#F26522] px-3 text-[13px] font-medium text-white hover:bg-[#e05a1a] disabled:opacity-50 cursor-pointer"
                      >
                        Подтвердить
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setPendingTopup(null)}
                        className="min-h-10 rounded-lg border border-white/[0.14] px-3 text-[13px] text-[#d4d4d4] hover:bg-white/[0.05] cursor-pointer"
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={requestManualTopup}
                      className="min-h-10 w-full rounded-lg bg-[#F26522] px-3 text-[13.5px] font-medium text-white hover:bg-[#e05a1a] disabled:opacity-50 cursor-pointer"
                    >
                      Пополнить по реквизитам
                    </button>
                    <div className="flex gap-2">
                      {config.paymentMethods?.cryptobot && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => requestOnlineTopup('cryptobot')}
                          className="min-h-10 flex-1 rounded-lg border border-white/[0.14] text-[13px] text-[#e5e5e5] hover:bg-white/[0.05] disabled:opacity-50 cursor-pointer"
                        >
                          CryptoBot
                        </button>
                      )}
                      {config.paymentMethods?.xrocket && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => requestOnlineTopup('xrocket')}
                          className="min-h-10 flex-1 rounded-lg border border-white/[0.14] text-[13px] text-[#e5e5e5] hover:bg-white/[0.05] disabled:opacity-50 cursor-pointer"
                        >
                          xRocket
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {invoice && isSafeHttps(invoice) && (
                  <p className="mt-3 text-[13.5px]">
                    <a href={invoice} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[#ff9b65] underline underline-offset-4 hover:text-white">
                      Перейти к оплате <ExternalLink size={14} />
                    </a>
                  </p>
                )}
                {error && <p role="alert" className="mt-3 text-[13px] text-[#f08a80]">{error}</p>}
                {manual && (
                  <div role="status" className="mt-4 rounded-lg border border-white/[0.12] bg-[#0a0a0a] p-3 text-[13px] leading-relaxed text-[#d4d4d4]">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      <Check size={14} className="text-[#F26522]" /> Заявка создана
                    </div>
                    <p className="mt-1.5 break-all font-mono text-[12px] text-[#c4c4c4]">Код: {manual.requestId}</p>
                    {manual.supportUsername && (
                      <a
                        href={`https://t.me/${encodeURIComponent(manual.supportUsername.replace(/^@/, ''))}?text=${encodeURIComponent('Здравствуйте! Хочу пополнить API по реквизитам. Код заявки: ' + manual.requestId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-block text-[#ff9b65] underline underline-offset-4 hover:text-white"
                      >
                        Получить реквизиты
                      </a>
                    )}
                  </div>
                )}
              </>
            )}
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#121212] px-5 py-3">
            <button
              type="button"
              onClick={() => setHistoryOpen(!historyOpen)}
              aria-expanded={historyOpen}
              className="flex min-h-11 w-full items-center justify-between text-left cursor-pointer"
            >
              <span>
                <span className="block text-[14px] font-semibold text-white">История операций</span>
                <span className="mt-0.5 block text-[12.5px] text-[#a3a3a3]">Пополнения и списания</span>
              </span>
              <ChevronDown size={17} className={`text-[#a3a3a3] transition-transform ${historyOpen ? 'rotate-180' : ''}`} />
            </button>
            {historyOpen && (
              <div className="mt-2 space-y-3 border-t border-white/[0.08] py-4">
                {!account?.history?.length ? (
                  <p className="text-[13px] text-[#a3a3a3]">Операций пока нет.</p>
                ) : (
                  account.history.map((h) => (
                    <div key={h.id} className="flex items-start gap-2.5 text-[13px]">
                      <span className="mt-0.5 text-[#a3a3a3]">
                        {h.amountKopecks > 0 ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[#e5e5e5]">
                          {h.kind === 'usage_debit' ? 'Списание API' : h.kind === 'usage_refund' ? 'Возврат резерва' : 'Пополнение'}
                        </div>
                        <div className="mt-0.5 text-[12px] tabular-nums text-[#a3a3a3]">
                          {new Date(h.createdAt).toLocaleString('ru-RU')}
                        </div>
                      </div>
                      <div className="whitespace-nowrap font-medium tabular-nums text-white">
                        {h.amountKopecks > 0 ? '+' : ''}
                        {rub(h.amountKopecks / 100)} ₽
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
