import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, Check, FileArchive, Globe2, Loader2, ShieldCheck, UploadCloud } from 'lucide-react';
import { publishFox } from './mascots';
import type { AppConfig } from './types';

type Status = { enabled: boolean; freeUltra: boolean; credits: number; sites: { slug: string; expiresAt: string }[] };

export default function Publication({ config: _config }: { config: AppConfig }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [slug, setSlug] = useState('');
  const [fileName, setFileName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [archive, setArchive] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/publication/status', { credentials: 'same-origin' });
      if (!r.ok) throw new Error();
      setStatus(await r.json());
    } catch { setError('Не удалось загрузить данные. Обновите страницу.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function checkArchive(file?: File) {
    setError(''); setMessage(''); setFileName(''); setArchive('');
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip') || file.size > 2 * 1024 * 1024) {
      setError('Выберите ZIP размером до 2 МБ.'); return;
    }
    setBusy(true); setFileName(file.name);
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(file);
      });
      const r = await fetch('/api/publication/archive-check', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archive: encoded }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.message || 'Не удалось проверить архив.');
      setArchive(encoded);
      setMessage(`Архив принят · ${data.files} файлов. Можно публиковать.`);
    } catch (e: any) { setFileName(''); setError(e.message || 'Не удалось проверить архив.'); }
    finally { setBusy(false); }
  }

  async function publishSite() {
    setError(''); setBusy(true);
    try {
      const r = await fetch('/api/publication/sites', { method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body:JSON.stringify({slug, archive}) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.message || 'Не удалось опубликовать сайт.');
      setMessage(`Сайт опубликован: ${data.url}`); setArchive(''); await load();
    } catch (e:any) { setError(e.message || 'Не удалось опубликовать сайт.'); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-6xl pb-12 text-white">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
      <div><p className="text-[11px] font-semibold uppercase tracking-[.16em] text-[#ff751a]">Fracs / Публикация</p><h1 className="mt-2 text-[30px] font-semibold leading-tight tracking-[-.045em] sm:text-4xl">Ваш сайт в сети</h1><p className="mt-2 text-sm leading-6 text-[#aaa]">Загрузите архив и выберите адрес для сайта.</p></div>
    </header>

    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_310px]">
      <div className="min-w-0 space-y-5">
        <section className="rounded-xl border border-white/10 bg-[#141414] p-5 sm:p-6" aria-labelledby="new-site-heading">
          <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-medium text-[#ff751a]">НОВЫЙ САЙТ</p><h2 id="new-site-heading" className="mt-2 text-xl font-semibold tracking-tight">Создать публикацию</h2><p className="mt-1 text-sm leading-6 text-[#aaa]">Подготовьте адрес и загрузите файлы сайта.</p></div><Globe2 className="mt-1 hidden text-[#ff751a] sm:block" size={22}/></div>
          <div className="mt-6 border-t border-white/10 pt-5">
            <label htmlFor="site-slug" className="text-sm font-semibold">Адрес сайта</label>
            <div className="mt-2 flex min-h-12 overflow-hidden rounded-lg border border-white/15 bg-[#0b0b0b] focus-within:border-[#ff751a]"><input id="site-slug" value={slug} onChange={e => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0,48))} placeholder="my-site" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 bg-transparent px-3.5 text-sm text-white outline-none placeholder:text-[#777]"/><span className="flex shrink-0 items-center border-l border-white/10 px-3 text-sm text-[#aaa]">.fracs.pro</span></div>
            <p className="mt-2 text-xs leading-5 text-[#999]">Латинские буквы, цифры и дефисы.</p>
          </div>
          <div className="mt-6 border-t border-white/10 pt-5">
            <h3 className="text-sm font-semibold">Файлы сайта</h3>
            <label className={`mt-2 flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-white/20 bg-[#101010] px-4 py-5 text-center transition hover:border-[#ff751a]/70 focus-within:outline focus-within:outline-2 focus-within:outline-[#ff751a] ${busy ? 'pointer-events-none opacity-60' : ''}`} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)void checkArchive(e.dataTransfer.files?.[0]);}}>
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/[.06] text-[#ff751a]">{busy ? <Loader2 size={19} className="animate-spin"/> : <UploadCloud size={20}/>}</span>
              <span className="mt-3 break-all text-sm font-medium">{busy ? 'Проверяем архив…' : fileName || 'Выберите ZIP или перетащите сюда'}</span>
              <span className="mt-1 text-xs text-[#999]">Готовый статический сайт · ZIP до 2 МБ</span>
              <input className="sr-only" type="file" accept=".zip,application/zip" disabled={busy} onChange={e=>{void checkArchive(e.target.files?.[0]);e.target.value='';}}/>
            </label>
            <p className="mt-2 text-xs leading-5 text-[#999]">В архиве должен быть готовый статический сайт с файлом index.html в корне или в одной общей папке.</p>
            {error && <p role="alert" className="mt-3 text-sm leading-6 text-[#ff985c]">{error}</p>}
            {message && <p role="status" className="mt-3 flex items-start gap-2 text-sm leading-6 text-[#ddd]"><Check size={16} className="mt-1 shrink-0 text-[#ff751a]"/>{message}</p>}
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-white/10 pt-5"><button disabled={busy || !slug || !archive} onClick={() => void publishSite()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#ff751a] px-5 text-sm font-semibold text-black hover:bg-[#ff985c] disabled:bg-[#383838] disabled:text-[#aaa]">Опубликовать сайт <ArrowUpRight size={16}/></button></div>
        </section>
        <section className="rounded-xl border border-white/10 bg-[#141414] p-5 sm:p-6"><div className="flex items-center justify-between gap-3"><div><h2 className="text-base font-semibold">Мои сайты</h2><p className="mt-1 text-sm text-[#999]">Здесь появятся ваши публикации.</p></div><FileArchive size={20} className="text-[#777]"/></div>{status?.sites?.length ? <div className="mt-4 divide-y divide-white/10 border-t border-white/10">{status.sites.map(site=><div key={site.slug} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><a className="text-[#ff985c] underline underline-offset-4" href={`https://${site.slug}.fracs.pro/`} target="_blank" rel="noreferrer">{site.slug}.fracs.pro</a><span className="text-[#aaa]">до {new Date(site.expiresAt).toLocaleDateString('ru-RU')}</span></div>)}</div> : null}</section>
      </div>
      <aside className="space-y-4">
        <section className="overflow-hidden rounded-xl border border-white/10 bg-[#191919] p-5"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-[.1em] text-[#aaa]">Стоимость сайта</p><div className="mt-3 whitespace-nowrap text-4xl font-semibold tracking-[-.05em]">300 ₽</div><p className="mt-1 text-sm text-[#aaa]">за первый месяц</p></div><img src={publishFox} alt="" className="h-20 w-20 shrink-0 object-contain"/></div><div className="mt-5 space-y-3 border-t border-white/10 pt-4 text-sm"><div className="flex items-center justify-between gap-3"><span className="text-[#aaa]">Продление / 30 дней</span><span className="font-semibold">179 ₽</span></div><div className="flex items-center justify-between gap-3"><span className="text-[#aaa]">Адрес</span><span className="font-medium">.fracs.pro</span></div></div></section>
        <section className="rounded-xl border border-[#ff751a]/30 bg-[#ff751a]/[.06] p-5"><p className="text-xs font-semibold uppercase tracking-[.1em] text-[#ff985c]">С тарифом Ultra</p><p className="mt-2 text-xl font-semibold tracking-tight">10 сайтов в месяц</p><p className="mt-1 text-sm leading-6 text-[#bbb]">Бесплатная публикация в рамках тарифа.</p>{status?.freeUltra && <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#ff985c]"><Check size={14}/> Ultra активен</p>}</section>
        <section className="rounded-xl border border-white/10 bg-[#141414] p-5"><ShieldCheck size={19} className="text-[#aaa]"/><h2 className="mt-3 text-sm font-semibold">После окончания срока</h2><p className="mt-2 text-sm leading-6 text-[#aaa]">Если не продлить сайт, он остановится. Бот будет напоминать неделю, затем файлы удалятся.</p></section>
      </aside>
    </div>
  </div>;
}
