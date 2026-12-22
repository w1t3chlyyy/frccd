import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, FileCode2, Loader2, UploadCloud } from 'lucide-react';
import { api } from './api';
import type { AppConfig } from './types';

type Status = { enabled: boolean; freeUltra: boolean; credits: number; sites: { slug: string; expiresAt: string }[] };
export default function Publication({ config }: { config: AppConfig }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [slug, setSlug] = useState(''); const [html, setHtml] = useState(''); const [fileName, setFileName] = useState('');
  const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState('');
  const [invoiceUrl, setInvoiceUrl] = useState(''); const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const load = useCallback(async () => {
    const r = await fetch('/api/publication/status', { credentials:'same-origin' });
    if (!r.ok) throw new Error('Не удалось получить состояние публикаций.');
    setStatus(await r.json());
  }, []);
  useEffect(() => { load().catch(() => setError('Не удалось получить состояние публикаций.')); }, [load]);
  useEffect(() => {
    if (!invoiceUrl && !new URLSearchParams(window.location.search).has('publication_paid')) return;
    let tries = 0;
    timer.current = setInterval(() => { load().catch(()=>{}); if (++tries >= 45 && timer.current) clearInterval(timer.current); }, 4000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [invoiceUrl,load]);
  const pay = async (method:'cryptobot'|'xrocket') => {
    setBusy(method); setError(''); setMessage('');
    try { const payment = await api.pay('publication_30d', method); if (!payment.confirmationUrl) throw new Error('Не удалось получить ссылку на оплату.'); setInvoiceUrl(payment.confirmationUrl); }
    catch (e:any) { setError(e.message || 'Не удалось создать счёт.'); }
    finally { setBusy(''); }
  };
  const chooseFile = async (file?:File) => {
    setError(''); setMessage(''); setHtml(''); setFileName(''); if (!file) return;
    if (!file.name.toLowerCase().endsWith('.html') || file.size > 1_200_000) { setError('Выберите HTML-файл размером до 1,2 МБ.'); return; }
    try { const text = await file.text(); if (!/<html[\s>]/i.test(text)) throw new Error('Нужен готовый HTML-файл с тегом html.'); setHtml(text); setFileName(file.name); }
    catch (e:any) { setError(e.message || 'Не удалось прочитать файл.'); }
  };
  const publish = async () => {
    setBusy('publish'); setError(''); setMessage('');
    try {
      const r = await fetch('/api/publication/sites',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({slug,html})});
      const data = await r.json().catch(()=>({})); if (!r.ok) throw new Error(data.message || 'Не удалось опубликовать сайт.');
      setMessage(`Сайт опубликован: ${data.url}`); setSlug(''); setHtml(''); setFileName(''); await load();
    } catch (e:any) { setError(e.message || 'Не удалось опубликовать сайт.'); }
    finally { setBusy(''); }
  };
  return <div className="max-w-4xl mx-auto">
    <div className="rounded-3xl border border-[#f26522]/20 bg-[#17100c] p-6 sm:p-9">
      <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[.16em] text-[#ff9b65]"><UploadCloud size={15} /> Fracs</span>
      <h1 className="mt-4 text-3xl sm:text-5xl font-semibold tracking-tight">Публикация сайтов</h1>
      <p className="mt-4 text-sm sm:text-base text-[#bdb7b3] leading-relaxed max-w-xl">Один сайт по адресу вида site.fracs.pro: первые 30 дней — 300 ₽, продление — 179 ₽ за следующие 30 дней.</p>
      <div className="mt-6 flex flex-wrap gap-3"><span className="rounded-full bg-[#f26522] px-4 py-2 text-sm font-semibold">300 ₽ за первые 30 дней</span><span className="rounded-full border border-white/15 px-4 py-2 text-sm text-[#ddd]">Бесплатно на Ultra</span></div>
    </div>
    {!status ? <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-[#f26522]" /></div> : !status.enabled ? <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6"><h2 className="font-semibold">Раздел готовится</h2><p className="mt-2 text-sm text-[#aaa]">Публикация и оплата пока недоступны: проверка файлов и приватный доступ к сайтам ещё не готовы.</p></div> : <>
      <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6">
        <h2 className="font-semibold text-lg">Доступ к публикации</h2>
        <p className="mt-2 text-sm text-[#aaa]">{status.freeUltra ? 'У вас активен Ultra: публикация бесплатна.' : `Доступно оплаченных публикаций: ${status.credits}.`}</p>
        {!status.freeUltra && <div className="mt-4 flex flex-wrap gap-2">
          {config.paymentMethods?.cryptobot && <button disabled={!!busy} onClick={()=>pay('cryptobot')} className="rounded-xl bg-[#f26522] px-4 py-2 text-sm font-semibold disabled:opacity-50">Оплатить через CryptoBot</button>}
          {config.paymentMethods?.xrocket && <button disabled={!!busy} onClick={()=>pay('xrocket')} className="rounded-xl border border-white/20 px-4 py-2 text-sm font-medium disabled:opacity-50">Оплатить через xRocket</button>}
          {!config.paymentMethods?.cryptobot && !config.paymentMethods?.xrocket && <span className="text-sm text-[#aaa]">Онлайн-оплата временно недоступна.</span>}
        </div>}
        {invoiceUrl && <p className="mt-4 text-sm text-[#ccc]">Счёт создан. <a className="text-[#ff9b65] underline" href={invoiceUrl} target="_blank" rel="noreferrer">Перейти к оплате</a>. После подтверждения баланс обновится.</p>}
      </div>
      <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6">
        <h2 className="font-semibold text-lg">Новый сайт</h2><p className="mt-2 text-sm text-[#aaa]">Пока поддерживается один готовый HTML-файл до 1,2 МБ с ресурсами внутри. ZIP-архивы и серверная часть не поддерживаются.</p>
        <label className="mt-5 block text-sm text-[#ccc]">Адрес сайта<input value={slug} onChange={e=>setSlug(e.target.value.toLowerCase())} maxLength={48} placeholder="my-site" className="mt-2 block w-full max-w-md rounded-xl border border-white/15 bg-black px-4 py-3 outline-none focus:border-[#f26522]" /></label><p className="mt-2 text-xs text-[#999]">{slug || 'my-site'}.fracs.pro · латинские буквы, цифры и дефисы</p>
        <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/20 px-4 py-3 text-sm"><FileCode2 size={16} />{fileName || 'Выбрать HTML-файл'}<input className="sr-only" type="file" accept=".html,text/html" onChange={e=>chooseFile(e.target.files?.[0])} /></label>
        <div><button disabled={!!busy || !html || !slug || (!status.freeUltra && status.credits < 1)} onClick={publish} className="mt-5 rounded-xl bg-[#f26522] px-5 py-3 text-sm font-semibold disabled:opacity-40">{busy === 'publish' ? 'Публикуем…' : 'Опубликовать на 30 дней'}</button></div>
      </div>
      {status.sites.length > 0 && <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6"><h2 className="font-semibold text-lg">Мои сайты</h2><div className="mt-3 space-y-3">{status.sites.map(site=><div key={site.slug} className="flex flex-wrap justify-between gap-2 text-sm"><a href={`https://${site.slug}.fracs.pro/`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-[#ff9b65]">{site.slug}.fracs.pro <ExternalLink size={14} /></a><span className="text-[#aaa]">до {new Date(site.expiresAt).toLocaleDateString('ru-RU')}</span></div>)}</div></div>}
    </>}
    {error && <p role="alert" className="mt-5 text-sm text-[#ff9b65]">{error}</p>}{message && <p role="status" className="mt-5 text-sm text-[#ccc]">{message}</p>}
  </div>;
}
