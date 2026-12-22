import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, FileCode2, Loader2 } from 'lucide-react';
import { api } from './api';
import { publishFox } from './mascots';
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
  const checkArchive = async (file?: File) => {
    setError(''); setMessage('');
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip') || file.size > 2 * 1024 * 1024) { setError('Выберите ZIP размером до 2 МБ.'); return; }
    setBusy('archive');
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(file);
      });
      const response = await fetch('/api/publication/archive-check', {method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({archive:encoded})});
      const data = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(data.message || 'Не удалось проверить архив.');
      setMessage(`Техническая проверка пройдена: файлов — ${data.files}. Архив не сохранён и не опубликован.`);
    } catch(e:any) { setError(e.message || 'Не удалось проверить архив.'); }
    finally { setBusy(''); }
  };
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
  return <div className="mx-auto max-w-6xl pb-10 text-[#eee]">
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6"><div><div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-[.14em] text-[#ff6b00]">Fracs <span className="h-1 w-1 rounded-full bg-[#ff6b00]"/> Закрытый доступ</div><h1 className="text-[30px] font-semibold tracking-[-.04em] sm:text-4xl">Публикация сайтов</h1><p className="mt-2 max-w-xl text-sm leading-6 text-[#aaaaaa]">Размещение сайта на поддомене fracs.pro.</p></div><span className="rounded-md border border-[#ff6b00] bg-[#151515] px-3 py-1.5 text-xs text-[#ff6b00]">Тестовая версия</span></div>
    {!status ? <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-[#ff6b00]" /></div> : !status.enabled ? <div className="mt-5 space-y-4">
      <div className="flex items-center justify-between gap-5 rounded-xl border border-white/10 bg-[#151515] p-6"><div><span className="text-xs font-medium uppercase tracking-[.12em] text-[#ff6b00]">Закрытая версия</span><h2 className="mt-2 text-lg font-semibold">Публикация готовится</h2><p className="mt-2 max-w-xl text-sm leading-6 text-[#aaa]">Пока можно проверить структуру ZIP. Размещение и антивирусная проверка ещё не подключены.</p></div><img src={publishFox} alt="" className="hidden h-28 w-28 rounded-lg object-cover sm:block"/></div>
      <section className="rounded-xl border border-white/10 bg-[#151515] p-6" aria-labelledby="archive-heading"><h2 id="archive-heading" className="text-lg font-semibold">Проверить архив</h2><p className="mt-2 max-w-xl text-sm leading-6 text-[#aaa]">ZIP до 2 МБ с готовым статическим сайтом и файлом index.html в корне. Проверяем структуру и размер файлов — не вирусы. Серверные проекты пока не поддерживаются.</p><label className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[#ff6b00] px-4 py-2 text-sm font-semibold text-black focus-within:outline focus-within:outline-2 focus-within:outline-white"><FileCode2 size={16}/>{busy === 'archive' ? 'Проверяем…' : 'Выбрать ZIP'}<input className="sr-only" type="file" accept=".zip,application/zip" disabled={!!busy} onChange={e=>{void checkArchive(e.target.files?.[0]); e.target.value='';}} /></label><p className="mt-3 text-xs leading-5 text-[#999]">Файл не сохраняется и не публикуется.</p>{error && <p role="alert" className="mt-4 text-sm text-[#ff8533]">{error}</p>}{message && <p role="status" className="mt-4 text-sm text-[#ddd]">{message}</p>}</section>
      <div className="grid gap-4 sm:grid-cols-3"><div className="rounded-xl border border-white/10 bg-[#151515] p-5"><p className="text-sm text-[#aaa]">Первый месяц</p><p className="mt-2 text-2xl font-semibold">300 ₽</p><p className="mt-2 text-xs leading-5 text-[#858585]">За один сайт на 30 дней</p></div><div className="rounded-xl border border-white/10 bg-[#151515] p-5"><p className="text-sm text-[#aaa]">Продление</p><p className="mt-2 text-2xl font-semibold">179 ₽</p><p className="mt-2 text-xs leading-5 text-[#858585]">За каждые следующие 30 дней</p></div><div className="rounded-xl border border-white/10 bg-[#151515] p-5"><p className="text-sm text-[#aaa]">С тарифом Ultra</p><p className="mt-2 text-2xl font-semibold">10 сайтов</p><p className="mt-2 text-xs leading-5 text-[#858585]">Бесплатно за месяц</p></div></div>
      <div className="rounded-xl border border-white/10 bg-[#151515] p-6"><h2 className="text-sm font-semibold">Если продление не оплачено</h2><p className="mt-2 text-sm leading-6 text-[#aaa]">Сайт остановится. В течение недели бот будет напоминать о продлении, затем файлы удалятся. Автоматизация пока не подключена.</p></div>
      </div> : <>
      <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6">
        <h2 className="font-semibold text-lg">Доступ к публикации</h2>
        <p className="mt-2 text-sm text-[#aaa]">{status.freeUltra ? 'У вас активен Ultra: публикация бесплатна.' : `Доступно оплаченных публикаций: ${status.credits}.`}</p>
        {!status.freeUltra && <div className="mt-4 flex flex-wrap gap-2">
          {config.paymentMethods?.cryptobot && <button disabled={!!busy} onClick={()=>pay('cryptobot')} className="rounded-xl bg-[#ff6b00] px-4 py-2 text-sm font-semibold disabled:opacity-50">Оплатить через CryptoBot</button>}
          {config.paymentMethods?.xrocket && <button disabled={!!busy} onClick={()=>pay('xrocket')} className="rounded-xl border border-white/20 px-4 py-2 text-sm font-medium disabled:opacity-50">Оплатить через xRocket</button>}
          {!config.paymentMethods?.cryptobot && !config.paymentMethods?.xrocket && <span className="text-sm text-[#aaa]">Онлайн-оплата временно недоступна.</span>}
        </div>}
        {invoiceUrl && <p className="mt-4 text-sm text-[#ccc]">Счёт создан. <a className="text-[#ff8533] underline" href={invoiceUrl} target="_blank" rel="noreferrer">Перейти к оплате</a>. После подтверждения баланс обновится.</p>}
      </div>
      <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6">
        <h2 className="font-semibold text-lg">Новый сайт</h2><p className="mt-2 text-sm text-[#aaa]">Пока поддерживается один готовый HTML-файл до 1,2 МБ с ресурсами внутри. ZIP-архивы и серверная часть не поддерживаются.</p>
        <label className="mt-5 block text-sm text-[#ccc]">Адрес сайта<input value={slug} onChange={e=>setSlug(e.target.value.toLowerCase())} maxLength={48} placeholder="my-site" className="mt-2 block w-full max-w-md rounded-xl border border-white/15 bg-black px-4 py-3 outline-none focus:border-[#ff6b00]" /></label><p className="mt-2 text-xs text-[#999]">{slug || 'my-site'}.fracs.pro · латинские буквы, цифры и дефисы</p>
        <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/20 px-4 py-3 text-sm"><FileCode2 size={16} />{fileName || 'Выбрать HTML-файл'}<input className="sr-only" type="file" accept=".html,text/html" onChange={e=>chooseFile(e.target.files?.[0])} /></label>
        <div><button disabled={!!busy || !html || !slug || (!status.freeUltra && status.credits < 1)} onClick={publish} className="mt-5 rounded-xl bg-[#ff6b00] px-5 py-3 text-sm font-semibold disabled:opacity-40">{busy === 'publish' ? 'Публикуем…' : 'Опубликовать на 30 дней'}</button></div>
      </div>
      {status.sites.length > 0 && <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6"><h2 className="font-semibold text-lg">Мои сайты</h2><div className="mt-3 space-y-3">{status.sites.map(site=><div key={site.slug} className="flex flex-wrap justify-between gap-2 text-sm"><a href={`https://${site.slug}.fracs.pro/`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-[#ff8533]">{site.slug}.fracs.pro <ExternalLink size={14} /></a><span className="text-[#aaa]">до {new Date(site.expiresAt).toLocaleDateString('ru-RU')}</span></div>)}</div></div>}
    </>}
    {(status?.enabled || !status) && <>{error && <p role="alert" className="mt-5 text-sm text-[#ff8533]">{error}</p>}{message && <p role="status" className="mt-5 text-sm text-[#ccc]">{message}</p>}</>}
  </div>;
}
