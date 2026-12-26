import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, Check, Copy, ExternalLink, FileArchive, Globe2, Loader2, ShieldCheck, UploadCloud, Wallet } from 'lucide-react';
import { api } from './api';
import { publishFox } from './mascots';
import type { AppConfig } from './types';

type SiteRow = { slug: string; url?: string; expiresAt: string };
type Status = { enabled: boolean; aiAvailable?: boolean; freeUltra: boolean; credits: number; sites: SiteRow[] };
type PublishedSite = { slug: string; url: string; expiresAt?: string; files?: number };

const isSafeHttps = (url: string) => /^https:\/\//i.test(url);
const siteUrlOf = (site: SiteRow) => {
  const candidate = site.url && isSafeHttps(site.url) ? site.url : `https://${site.slug}.fracs.pro/`;
  return isSafeHttps(candidate) ? candidate : `https://${encodeURIComponent(site.slug)}.fracs.pro/`;
};

export default function Publication({
  config,
  showBalance = false,
  unifiedBalanceKopecks,
  onBalanceChange,
  onOpenWallet,
}: {
  config: AppConfig;
  showBalance?: boolean;
  unifiedBalanceKopecks?: number;
  onBalanceChange?: () => void;
  onOpenWallet?: () => void;
}) {
  const supportUser = (config.supportUsername || 'HelpManage').replace(/^@/, '');
  const pubPriceRub = config.publicationPriceRub ?? 300;
  const pubRenewRub = config.publicationRenewPriceRub ?? 179;
  const [status, setStatus] = useState<Status | null>(null);
  const [slug, setSlug] = useState('');
  const [fileName, setFileName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [renewSlug, setRenewSlug] = useState('');
  const [payNotice, setPayNotice] = useState('');
  const [ai, setAi] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File>();
  const [report, setReport] = useState<{entry:string;pages:string[];repair:boolean;scanned:boolean;fixes:number;excluded:number;expandedBytes:number;ai:boolean}>();
  const [archive, setArchive] = useState('');
  const [fileCount, setFileCount] = useState<number | null>(null);
  const [publishedSite, setPublishedSite] = useState<PublishedSite | null>(null);
  const [copiedUrl, setCopiedUrl] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/publication/status', { credentials: 'same-origin' });
      if (!r.ok) throw new Error();
      setStatus(await r.json());
    } catch {
      setError('Не удалось загрузить данные. Обновите страницу.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function buyWithBalance() {
    setPayBusy(true);
    setError('');
    setPayNotice('');
    try {
      await api.walletPay('publication_30d');
      setPayNotice('Оплачено с баланса. Доступна +1 публикация сайта на 30 дней.');
      await load();
      onBalanceChange?.();
    } catch (e: any) {
      setError(e.message || 'Не удалось оплатить публикацию с баланса.');
    } finally {
      setPayBusy(false);
    }
  }

  async function renewSite(siteSlug: string) {
    setRenewSlug(siteSlug);
    setError('');
    setPayNotice('');
    try {
      const r = await fetch('/api/publication/renew', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: siteSlug }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'Не удалось продлить сайт.');
      setPayNotice(`Сайт ${siteSlug}.fracs.pro продлён на 30 дней с основного баланса.`);
      await load();
      onBalanceChange?.();
    } catch (e: any) {
      setError(e.message || 'Не удалось продлить сайт.');
    } finally {
      setRenewSlug('');
    }
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl((cur) => (cur === url ? '' : cur)), 2000);
    } catch {
      setError('Не удалось скопировать ссылку. Выделите адрес вручную.');
    }
  }

  async function checkArchive(file?: File, entry?:string, useAi=ai) {
    setReport(undefined);
    setSelectedFile(file);
    setError('');
    setMessage('');
    setFileName('');
    setArchive('');
    setFileCount(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip') || file.size > 2 * 1024 * 1024) {
      setError('Выберите ZIP размером до 2 МБ.');
      return;
    }
    setBusy(true);
    setFileName(file.name);
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(file);
      });
      const r = await fetch('/api/publication/archive-check', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archive: encoded, entry, ai:useAi && !entry }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.message || 'Не удалось проверить архив.');
      setArchive(encoded);
      setReport(data);
      setFileCount(typeof data.files === 'number' ? data.files : null);
      setMessage(`${data.ai ? "FracsAI" : "Проверка структуры"} · файлов: ${data.files} · ${(data.expandedBytes/1048576).toFixed(2)} МБ`);
    } catch (e: any) {
      setFileName('');
      setError(e.message || 'Не удалось проверить архив.');
    } finally {
      setBusy(false);
    }
  }

  async function publishSite() {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const r = await fetch('/api/publication/sites', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, archive, entry:report?.entry, repair:report?.repair }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.message || 'Не удалось опубликовать сайт.');
      const resolvedSlug = String(data.slug || slug);
      const rawUrl = String(data.url || `https://${resolvedSlug}.fracs.pro/`);
      const safeUrl = isSafeHttps(rawUrl) ? rawUrl : `https://${encodeURIComponent(resolvedSlug)}.fracs.pro/`;
      setReport(undefined);
      setSelectedFile(undefined);
      setPublishedSite({
        slug: resolvedSlug,
        url: safeUrl,
        expiresAt: data.expiresAt,
        files: typeof data.files === 'number' ? data.files : fileCount ?? undefined,
      });
      setArchive('');
      setFileName('');
      setFileCount(null);
      setSlug('');
      await load();
      if (data.chargedFromBalance) onBalanceChange?.();
    } catch (e: any) {
      setError(e.message || 'Не удалось опубликовать сайт.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl pb-6 text-white">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.1] pb-5">
        <div>
          <h1 className="font-heading text-[28px] font-medium leading-tight tracking-[-0.02em] sm:text-4xl">Публикация сайтов</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-[#a3a3a3]">
            Загрузите архив со статическим сайтом и выберите адрес на .fracs.pro.
          </p>
        </div>
        {status && (
          <span className="shrink-0 text-[13px] font-medium tabular-nums text-[#ff6b00]">
            {status.freeUltra ? 'Включено в подписку' : `Доступно: ${status.credits}`}
          </span>
        )}
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_316px]">
        <div className="min-w-0 space-y-5">
          {publishedSite && (
            <section role="status" className="rounded-xl border border-[#ff6b00]/55 bg-[#ff6b00]/[.04] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#ff6b00]">
                    <Check size={15} /> Сайт опубликован
                  </p>
                  <h2 className="mt-1.5 break-all text-[20px] font-semibold tracking-tight text-white">
                    {publishedSite.slug}.fracs.pro
                  </h2>
                  <p className="mt-1 text-[13px] tabular-nums text-[#d4d4d4]">
                    {typeof publishedSite.files === 'number' ? `${publishedSite.files} файлов загружено` : 'Файлы загружены'}
                    {publishedSite.expiresAt ? ` · активен до ${new Date(publishedSite.expiresAt).toLocaleDateString('ru-RU')}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={publishedSite.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#F26522] px-4 text-[13.5px] font-semibold text-white hover:bg-[#ff6b00] whitespace-nowrap"
                  >
                    Открыть сайт <ExternalLink size={15} />
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyUrl(publishedSite.url)}
                    className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/[0.16] bg-black px-4 text-[13.5px] font-medium text-white hover:border-[#ff6b00] cursor-pointer whitespace-nowrap"
                  >
                    {copiedUrl === publishedSite.url ? (
                      <>
                        <Check size={15} className="text-[#ff6b00]" /> Скопировано
                      </>
                    ) : (
                      <>
                        <Copy size={15} className="text-[#ff6b00]" /> Копировать ссылку
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>
          )}

          <section className="rounded-xl border border-white/[0.1] bg-black p-5 sm:p-6" aria-labelledby="new-site-heading">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="new-site-heading" className="font-heading text-[18px] font-medium text-white">Новая публикация</h2>
                <p className="mt-1 text-[13.5px] text-[#a3a3a3]">Укажите адрес и загрузите ZIP с готовым сайтом.</p>
              </div>
              <Globe2 className="mt-1 hidden text-[#ff6b00] sm:block" size={20} />
            </div>

            <div className="mt-5 border-t border-white/[0.1] pt-5">
              <label htmlFor="site-slug" className="text-[13.5px] font-medium text-white">Адрес сайта</label>
              <div className="mt-2 flex min-h-11 overflow-hidden rounded-lg border border-white/[0.14] bg-black focus-within:border-[#ff6b00]">
                <input
                  id="site-slug" disabled={busy}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 48))}
                  placeholder="my-site" aria-describedby="slug-help"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent px-3.5 text-[14px] text-white outline-none placeholder:text-[#6e6e6e]"
                />
                <span className="flex shrink-0 items-center border-l border-white/[0.1] px-3 text-[13.5px] text-[#a3a3a3]">.fracs.pro</span>
              </div>
              <p id="slug-help" className="mt-1.5 text-[12.5px] text-[#a3a3a3]">3–48 латинских букв и цифр. Дефис можно ставить внутри адреса.</p>
            </div>

            <div className="mt-5 border-t border-white/[0.1] pt-5">
              <h3 className="text-[13.5px] font-medium text-white">Файлы сайта</h3>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-[#ff7022]" checked={ai} disabled={busy || status?.aiAvailable === false}
                  onChange={e=>{setAi(e.target.checked);if(selectedFile) void checkArchive(selectedFile,undefined,e.target.checked)}} />
                Подготовить с FracsAI
              </label>
              <p className="mt-1 text-xs leading-relaxed text-[#aaa]">{status?.aiAvailable === false ? 'FracsAI пока недоступен. Автоматическая проверка и исправление ссылок работают без модели.' : 'FracsAI выберет главную страницу и режим исправления ссылок. Для выбора используются имена файлов.'}</p>
              <label
                className={`mt-2 flex min-h-34 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-white/[0.2] bg-black px-4 py-5 text-center transition hover:border-[#ff6b00] focus-within:outline focus-within:outline-2 focus-within:outline-[#ff6b00] ${busy ? 'pointer-events-none opacity-60' : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!busy) void checkArchive(e.dataTransfer.files?.[0]);
                }}
              >
                <span className="text-[#ff6b00]">
                  {busy ? <Loader2 size={20} className="animate-spin" /> : <UploadCloud size={22} />}
                </span>
                <span className="mt-2.5 break-all text-[14px] font-medium text-white">
                  {busy ? 'Проверяем архив…' : fileName || 'Выберите ZIP или перетащите сюда'}
                </span>
                <span className="mt-1 text-[12.5px] text-[#a3a3a3]">Статический сайт · ZIP до 2 МБ</span>
                <input
                  className="sr-only"
                  type="file"
                  accept=".zip,application/zip"
                  disabled={busy}
                  onChange={(e) => {
                    void checkArchive(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <p className="mt-2 text-[12.5px] text-[#a3a3a3]">
                HTML, CSS, JavaScript и ресурсы. Можно загрузить папку dist, build или out внутри ZIP. Серверный код и установка зависимостей не поддерживаются.
              </p>
              {status && !status.enabled && <p className="mt-3 text-sm text-[#ffba80]">Публикация временно недоступна. Проверить ZIP можно сейчас.</p>}
              {error && <p role="alert" className="mt-3 text-[13.5px] text-[#f08a80]">{error}</p>}
              {report && (
                <div className="mt-4 rounded-xl border border-white/10 p-4 text-sm">
                  <label htmlFor="site-entry">Главная страница</label>
                  <select id="site-entry" className="mt-2 block w-full rounded-lg border border-white/15 bg-black p-2" value={report.entry} disabled={busy}
                    onChange={e=>{setAi(false);void checkArchive(selectedFile,e.target.value,false)}}>
                    {report.pages.map(page=><option key={page} value={page}>{page}</option>)}
                  </select>
                  <p className="mt-2 text-xs text-[#bbb]">Исправлено ссылок: {report.fixes} · Вне выбранной папки: {report.excluded}</p>
                  <p className="mt-1 text-xs text-[#bbb]">{report.scanned?'Антивирусная проверка пройдена':'Перед публикацией FracsAI получит и проверит исходный код сайта.'}</p>
                </div>
              )}
              {message && (
                <p role="status" className="mt-3 flex items-start gap-2 text-[13.5px] text-white">
                  <Check size={16} className="mt-0.5 shrink-0 text-[#ff6b00]" />
                  {message}
                </p>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-white/[0.1] pt-5">
              <button
                type="button"
                disabled={busy || !/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) || !archive || !status?.enabled}
                onClick={() => void publishSite()}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#F26522] px-5 text-[13.5px] font-semibold text-white hover:bg-[#ff6b00] disabled:bg-transparent disabled:border disabled:border-white/[0.14] disabled:text-[#7a7a7a] cursor-pointer whitespace-nowrap"
              >
                Опубликовать сайт <ArrowUpRight size={15} />
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-white/[0.1] bg-black p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold text-white">Мои сайты</h2>
                <p className="mt-1 text-[13px] text-[#a3a3a3]">
                  {status?.sites?.length ? `Активных сайтов: ${status.sites.length}` : 'Здесь появятся опубликованные сайты.'}
                </p>
              </div>
              <FileArchive size={18} className="text-[#ff6b00]" />
            </div>
            {status?.sites?.length ? (
              <div className="mt-4 divide-y divide-white/[0.08] border-t border-white/[0.1]">
                {status.sites.map((site) => {
                  const url = siteUrlOf(site);
                  return (
                    <div key={site.slug} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[14px]">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-white">{site.slug}.fracs.pro</div>
                        <div className="mt-0.5 text-[12.5px] tabular-nums text-[#a3a3a3]">
                          до {new Date(site.expiresAt).toLocaleDateString('ru-RU')}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {showBalance && (
                          <button
                            type="button"
                            disabled={renewSlug === site.slug}
                            onClick={() => void renewSite(site.slug)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#F26522]/45 bg-[#F26522]/[.08] px-3 text-[12.5px] font-medium text-white hover:border-[#ff6b00] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            {renewSlug === site.slug ? <Loader2 size={13} className="animate-spin" /> : <Wallet size={13} className="text-[#ff6b00]" />}
                            Продлить · {pubRenewRub} ₽
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void copyUrl(url)}
                          aria-label={`Скопировать ссылку ${site.slug}.fracs.pro`}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/[0.14] px-3 text-[12.5px] text-white hover:border-[#ff6b00] cursor-pointer whitespace-nowrap"
                        >
                          {copiedUrl === url ? (
                            <>
                              <Check size={14} className="text-[#ff6b00]" /> Скопировано
                            </>
                          ) : (
                            <>
                              <Copy size={14} className="text-[#ff6b00]" /> Копировать
                            </>
                          )}
                        </button>
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#F26522] px-3 text-[12.5px] font-semibold text-white hover:bg-[#ff6b00] whitespace-nowrap"
                        >
                          Открыть <ExternalLink size={14} />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        </div>

        <aside className="space-y-5">
          <section className="rounded-xl border border-white/[0.1] bg-black p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-[#ff6b00]">Стоимость сайта</p>
                <div className="mt-2 whitespace-nowrap text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-white">300 ₽</div>
                <p className="mt-1.5 text-[13px] text-[#a3a3a3]">за первый месяц</p>
              </div>
              <img src={publishFox} alt="" className="h-18 w-18 shrink-0 object-contain" />
            </div>
            <dl className="mt-5 divide-y divide-white/[0.08] border-t border-white/[0.1] text-[13.5px]">
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-[#a3a3a3]">Продление / 30 дней</dt>
                <dd className="font-semibold tabular-nums text-white">{pubRenewRub} ₽</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-[#a3a3a3]">Доступно публикаций</dt>
                <dd className="font-semibold tabular-nums text-[#ff6b00]">{status?.freeUltra ? 'По тарифу' : status?.credits ?? 0}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-[#a3a3a3]">Домен</dt>
                <dd className="font-medium text-white">.fracs.pro</dd>
              </div>
            </dl>
            {!status?.freeUltra && (
              <div className="mt-4 space-y-2">
                {showBalance ? (
                  <>
                    <button
                      type="button"
                      disabled={payBusy}
                      onClick={() => void buyWithBalance()}
                      className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#F26522] px-4 text-[13.5px] font-semibold text-white hover:bg-[#ff6b00] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {payBusy ? <Loader2 size={15} className="animate-spin" /> : <Wallet size={15} />}
                      Купить публикацию ({pubPriceRub} ₽)
                    </button>
                    {onOpenWallet && (
                      <button
                        type="button"
                        onClick={onOpenWallet}
                        className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.14] px-4 text-[13px] font-medium text-white hover:border-[#ff6b00] cursor-pointer whitespace-nowrap"
                      >
                        Пополнить основной баланс
                      </button>
                    )}
                    {typeof unifiedBalanceKopecks === 'number' && (
                      <p className="text-center text-[12px] text-[#8a8a8a] tabular-nums">
                        Основной баланс: {(unifiedBalanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽
                      </p>
                    )}
                    <p className="text-[12px] leading-relaxed text-[#8a8a8a]">
                      Публикация и продление списываются с основного баланса; бот предупредит за 1 день до списания.
                    </p>
                  </>
                ) : (
                  <a
                    href={`https://t.me/${encodeURIComponent(supportUser)}?text=${encodeURIComponent(`Здравствуйте! Хочу оплатить публикацию сайта Fracs на 30 дней по реквизитам (${pubPriceRub} ₽).`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => { api.requestPlan('publication_30d').catch(() => {}); }}
                    className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#F26522] px-4 text-[13.5px] font-semibold text-white hover:bg-[#ff6b00] whitespace-nowrap"
                  >
                    Оплатить по реквизитам <ExternalLink size={15} />
                  </a>
                )}
                {payNotice && <p role="status" className="text-[12.5px] text-[#8fd1a8]">{payNotice}</p>}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-[#ff6b00]/45 bg-[#ff6b00]/[.04] p-5">
            <p className="text-[13px] font-semibold text-[#ff6b00]">С тарифом Ultra или Business</p>
            <p className="mt-1.5 text-[19px] font-semibold tracking-tight text-white tabular-nums">10 сайтов в месяц</p>
            <p className="mt-1 text-[13px] leading-relaxed text-[#d4d4d4]">Бесплатная публикация в рамках тарифа.</p>
            {status?.freeUltra && (
              <p className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#ff6b00]">
                <Check size={14} /> Включено в подписку
              </p>
            )}
          </section>

          <section className="border-t border-white/[0.1] pt-4 px-1">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold text-white">
              <ShieldCheck size={16} className="text-[#ff6b00]" /> После окончания срока
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#a3a3a3]">
              {showBalance
                ? 'За 1 день до окончания срока бот напомнит о списании. Если на основном балансе достаточно средств, сайт продлится автоматически; иначе остановится.'
                : 'Если не продлить сайт, он остановится. Бот будет напоминать неделю, затем файлы удалятся.'}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

