import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ExternalLink, ListFilter, Loader2, MapPin, Search, ShieldCheck, Sparkles, X } from 'lucide-react';

type City = { name: string; code: string; domain: string; country_code: string };
type Row = { name: string; address: string; phone: string; rating: number | null; url: string | null };
declare global { interface Window { turnstile?: { render: (el: HTMLElement, opts: any) => string; reset: (id: string) => void; remove: (id: string) => void }; } }
async function request(path: string, body?: unknown) {
  const r = await fetch('/api/cabinet-demo' + path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e: any = new Error(data.message || 'Произошла ошибка. Повторите попытку.'); e.status = r.status; throw e; }
  return data;
}
const field = 'w-full rounded-xl border border-white/15 bg-[#171717] px-4 py-3.5 text-[15px] text-white placeholder:text-[#777] outline-none transition-colors focus:border-[#f26522] focus-visible:ring-2 focus-visible:ring-[#f26522]/40 disabled:opacity-50';
const panel = 'rounded-2xl border border-white/10 bg-[#111] p-5 sm:p-6';
const checks = [['require_no_website','Без сайта'], ['require_phone','С телефоном'], ['require_telegram','С Telegram'], ['require_social','С соцсетями'], ['require_email','С email'], ['dedup_franchises','Убрать повторяющиеся сети']] as const;

export default function DemoMaps() {
  const [cities, setCities] = useState<City[]>([]), [rubrics, setRubrics] = useState<string[]>([]), [picked, setPicked] = useState<City[]>([]), [citySearch, setCitySearch] = useState(''), [query, setQuery] = useState('');
  const [queryOpen, setQueryOpen] = useState(false), [cityOpen, setCityOpen] = useState(false), [activeHint, setActiveHint] = useState(-1);
  const [filters, setFilters] = useState({ require_no_website: true, require_phone: false, require_telegram: false, require_social: false, require_email: false, dedup_franchises: false, min_rating: 0, min_reviews: 0 });
  const [siteKey, setSiteKey] = useState(''), [token, setToken] = useState(''), [ticket, setTicket] = useState(''), [rows, setRows] = useState<Row[] | null>(null), [busy, setBusy] = useState(false), [count, setCount] = useState(0), [error, setError] = useState('');
  const node = useRef<HTMLDivElement>(null), widget = useRef('');
  useEffect(() => {
    fetch('/demo-data/cities.json').then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(setCities).catch(() => setError('Не удалось загрузить список городов.'));
    fetch('/demo-data/rubrics.json').then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(setRubrics).catch(() => {});
    request('/').then(d => { setSiteKey(d.siteKey || ''); if (d.result) setRows(d.result); if (d.ticket) { setTicket(d.ticket); setBusy(true); } else if (d.state === 'running') setError('Предыдущий поиск ещё запускается. Обновите страницу чуть позже.'); }).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    if (!siteKey || rows || busy || !node.current) return;
    let alive = true;
    const render = () => { if (alive && node.current && window.turnstile && !widget.current) widget.current = window.turnstile.render(node.current, { sitekey: siteKey, action: 'demo_maps', callback: (t: string) => setToken(t), 'expired-callback': () => setToken(''), 'error-callback': () => setToken('') }); };
    let script = document.getElementById('fracs-turnstile') as HTMLScriptElement | null;
    if (!script) { script = document.createElement('script'); script.id = 'fracs-turnstile'; script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; script.async = true; document.head.appendChild(script); }
    script.addEventListener('load', render); render();
    return () => { alive = false; script?.removeEventListener('load', render); if (widget.current) { window.turnstile?.remove(widget.current); widget.current = ''; } };
  }, [siteKey, rows, busy]);
  useEffect(() => {
    if (!ticket || !busy) return;
    let live = true, timer: number, failures = 0;
    const poll = async () => { try {
      const d = await request('/status', { ticket }); if (!live) return;
      if (d.status === 'running') { failures = 0; setError(''); setCount(d.count || 0); timer = window.setTimeout(poll, 2500); return; }
      setBusy(false); setTicket(''); if (d.status === 'done') setRows(d.result); else setError(d.message || 'Поиск не завершился. Попытка сохранена.');
    } catch (e: any) { if (live) { if (e.status >= 400 && e.status < 500) { setBusy(false); setTicket(''); setError(e.message); } else if (++failures >= 5) { setBusy(false); setError('Сервер временно недоступен. Обновите страницу позже, чтобы проверить результат.'); } else { setError(e.message + ' Повторяем проверку…'); timer = window.setTimeout(poll, 6000); } } } };
    poll(); return () => { live = false; clearTimeout(timer); };
  }, [ticket, busy]);
  async function start() {
    setError(''); if (!picked.length || !query.trim()) { setError('Укажите нишу и выберите до трёх городов.'); return; }
    if (!token) { setError('Пройдите проверку Cloudflare.'); return; }
    setBusy(true); setCount(0);
    try { const urls = picked.map(c => `https://2gis.${c.domain}/${c.code}/search/${encodeURIComponent(query.trim())}`); const d = await request('/start', { urls, filters, token }); setTicket(d.ticket); }
    catch (e: any) { setBusy(false); setError(e.message); setToken(''); if (widget.current) window.turnstile?.reset(widget.current); }
  }
  const needle = query.trim().toLocaleLowerCase('ru');
  const hints = needle.length >= 2 ? rubrics.filter(r => r.toLocaleLowerCase('ru').includes(needle)).sort((a,b) => Number(!a.toLocaleLowerCase('ru').startsWith(needle)) - Number(!b.toLocaleLowerCase('ru').startsWith(needle))).slice(0, 7) : [];
  const matches = citySearch.trim() ? cities.filter(c => c.name.toLowerCase().includes(citySearch.trim().toLowerCase()) && !picked.some(p => p.code === c.code && p.domain === c.domain)).slice(0, 8) : [];
  const selectHint = (value: string) => { setQuery(value); setQueryOpen(false); setActiveHint(-1); };
  return <section className="max-w-6xl">
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[.16em] text-[#ff9a5b]"><Sparkles size={15} aria-hidden="true" /> Демо · один запуск на аккаунт</div>
    <div className="mt-4 max-w-3xl"><h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">Попробуйте парсер</h1><p className="mt-4 text-[15px] leading-7 text-[#b6b6b6]">Найдём до 15 организаций через 2ГИС и автоматически проверим их в Яндекс Картах. Это демо: в программе возможностей и результатов намного больше.</p></div>
    <div className="mt-8 grid items-start gap-4 lg:grid-cols-[minmax(320px,.9fr)_minmax(0,1.1fr)]">
      <div className={panel}>
        <div className="flex items-start gap-3"><span className="rounded-xl bg-[#f26522]/15 p-2.5 text-[#ff9a5b]"><Search size={20}/></span><div><h2 className="text-lg font-semibold">Что ищем?</h2><p className="mt-1 text-sm leading-6 text-[#aaa]">Укажите нишу и города для поиска</p></div></div>
        {rows && !query && <p className="mt-5 text-sm leading-6 text-[#aaa]">Результаты сохранены. Параметры прошлого поиска не сохраняются.</p>}
        <div className="relative mt-6"><label htmlFor="demo-query" className="text-sm font-medium">Ниша</label><input id="demo-query" className={field+' mt-2'} placeholder="Например, пекарни" maxLength={80} value={query} onFocus={() => setQueryOpen(true)} onBlur={() => window.setTimeout(() => setQueryOpen(false), 150)} onChange={e => {setQuery(e.target.value);setQueryOpen(true);setActiveHint(-1);}} onKeyDown={e => { if (e.key === 'Escape') setQueryOpen(false); if (queryOpen && hints.length && e.key === 'ArrowDown') { e.preventDefault(); setActiveHint(i => Math.min(i + 1, hints.length - 1)); } if (queryOpen && hints.length && e.key === 'ArrowUp') { e.preventDefault(); setActiveHint(i => Math.max(i - 1, 0)); } if (queryOpen && e.key === 'Enter' && activeHint >= 0 && hints[activeHint]) { e.preventDefault(); selectHint(hints[activeHint]); } }} disabled={busy || !!rows} role="combobox" aria-autocomplete="list" aria-expanded={queryOpen && hints.length > 0} aria-controls="demo-hints" aria-activedescendant={queryOpen && activeHint >= 0 ? `demo-hint-${activeHint}` : undefined}/>
          {queryOpen && hints.length > 0 && <div id="demo-hints" role="listbox" className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-white/15 bg-[#202020] shadow-xl">{hints.map((hint,i) => <button type="button" key={hint} id={`demo-hint-${i}`} role="option" aria-selected={i === activeHint} onMouseDown={e => e.preventDefault()} onClick={() => selectHint(hint)} className={`flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm text-[#ddd] hover:bg-white/10 ${i === activeHint ? 'bg-white/10' : ''}`}><Search size={15} className="shrink-0 text-[#999]"/>{hint}</button>)}</div>}
          <p className="mt-2 text-xs leading-5 text-[#999]">Можно выбрать подсказку или ввести свой запрос.</p>
        </div>
        <div className="relative mt-5"><label htmlFor="demo-city" className="text-sm font-medium">Города <span className="font-normal text-[#999]">· до 3</span></label><div className="relative mt-2"><MapPin size={18} className="pointer-events-none absolute left-4 top-4 text-[#999]"/><input id="demo-city" className={field+' pl-11'} value={citySearch} onFocus={() => setCityOpen(true)} onBlur={() => window.setTimeout(() => setCityOpen(false),150)} onChange={e => { setCitySearch(e.target.value); setCityOpen(true); }} disabled={busy || !!rows || picked.length >= 3} placeholder={picked.length >= 3 ? 'Выбрано 3 города' : 'Начните вводить город'} autoComplete="off"/></div>
          {cityOpen && matches.length > 0 && <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-white/15 bg-[#202020] shadow-xl">{matches.map(c => <button type="button" key={c.domain+c.code} className="block min-h-11 w-full px-4 py-2 text-left text-sm hover:bg-white/10" onMouseDown={e=>e.preventDefault()} onClick={() => {setPicked([...picked,c]);setCitySearch('');setCityOpen(false);}}>{c.name} <span className="text-[#aaa]">{c.country_code.toUpperCase()}</span></button>)}</div>}
          {picked.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{picked.map(c => <button type="button" key={c.domain+c.code} disabled={busy || !!rows} onClick={() => setPicked(picked.filter(p => p !== c))} aria-label={`Удалить город ${c.name}`} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[#f26522]/40 bg-[#f26522]/10 px-3 text-sm text-[#ffab75] disabled:opacity-50">{c.name}<X size={14}/></button>)}</div>}
        </div>
        <div className="mt-6 border-t border-white/10 pt-5" aria-label="Фильтры поиска"><div className="flex items-start gap-3"><span className="rounded-xl bg-white/5 p-2.5 text-[#ddd]"><ListFilter size={20}/></span><div><h2 className="text-lg font-semibold">Фильтры</h2><p className="mt-1 text-sm leading-6 text-[#aaa]">Необязательно · уточняют поиск</p></div></div>
        <div className="mt-5 space-y-1">{checks.map(([k,label]) => <label key={k} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm text-[#ddd] hover:bg-white/5"><input type="checkbox" className="h-4 w-4 accent-[#f26522]" disabled={busy || !!rows} checked={filters[k]} onChange={e => setFilters({...filters,[k]:e.target.checked})}/>{label}</label>)}</div>
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/10 pt-5"><label className="text-sm text-[#ddd]">Рейтинг от <input type="number" min="0" max="5" step="0.1" disabled={busy || !!rows} className={field+' mt-2'} value={filters.min_rating} onChange={e => setFilters({...filters,min_rating:Number(e.target.value)})}/></label><label className="text-sm text-[#ddd]">Отзывов от <input type="number" min="0" max="100000" disabled={busy || !!rows} className={field+' mt-2'} value={filters.min_reviews} onChange={e => setFilters({...filters,min_reviews:Number(e.target.value)})}/></label></div>
        <p className="mt-4 text-xs leading-5 text-[#999]">Чем больше фильтров, тем меньше может быть результатов.</p>
        </div>
        <div className="mt-6 flex items-start gap-3 border-t border-white/10 pt-5"><ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#ff9a5b]"/><p className="text-sm leading-6 text-[#aaa]">Автоматически проверяем организации в Яндекс Картах. Закрытые исключаем; при включённом фильтре — также организации с найденным сайтом.</p></div>
        <div className="mt-5 overflow-x-auto" ref={node}/>
        {!siteKey && !busy && !rows && <p className="mt-2 text-sm text-[#aaa]">Демо временно недоступно.</p>}
        <button type="button" disabled={busy || !!rows || !siteKey} onClick={start} className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#f26522] px-6 py-3 font-semibold text-white transition-colors hover:bg-[#df591b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9a5b] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">{rows ? 'Демозапуск использован' : busy ? <><Loader2 size={18} className="animate-spin motion-reduce:animate-none"/> Поиск и проверка… найдено {count}</> : <><Search size={18}/> Запустить демо <ArrowUpRight size={16}/></>}</button>
        <p className="mt-3 text-xs leading-5 text-[#999]">Если поиск не завершится или ничего не найдёт, попытка сохранится.</p>
        {error && <p role="alert" className="mt-4 rounded-xl border border-orange-300/20 bg-orange-300/10 px-4 py-3 text-sm leading-6 text-orange-200">{error}</p>}
      </div>
      <aside className={panel + ' min-h-[330px]' + (rows ? ' order-first lg:order-none' : '')} aria-live="polite" aria-label="Результаты поиска">
        <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Результаты</h2><p className="mt-1 text-sm leading-6 text-[#aaa]">{rows ? `Найдено организаций: ${rows.length}` : 'Здесь появятся найденные организации'}</p></div><span className="rounded-full border border-white/10 px-3 py-1 text-xs text-[#bbb]">{rows ? `${rows.length} / 15` : 'до 15'}</span></div>
        {rows ? <><p className="mt-4 text-sm leading-6 text-[#aaa]">Демозапуск использован. Если Яндекс не найдёт организацию, она останется в списке.</p><div className="mt-5 grid gap-3">{rows.map((r,i) => <article key={i} className="rounded-xl border border-white/10 bg-[#171717] p-4 sm:p-5"><div className="text-base font-semibold">{r.name}</div><div className="mt-1 text-sm leading-6 text-[#aaa]">{r.address || 'Адрес не указан'}{r.rating != null ? ` · ★ ${r.rating}` : ''}</div>{r.phone && <p className="mt-3 text-sm">{r.phone}</p>}{r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm text-[#ff9a5b] hover:text-white">Открыть в 2ГИС <ExternalLink size={14}/></a>}</article>)}</div></> : <div className="flex min-h-[240px] flex-col items-center justify-center px-4 text-center"><span className="rounded-2xl bg-white/5 p-4 text-[#a0a0a0]">{busy ? <Loader2 size={25} className="animate-spin motion-reduce:animate-none"/> : <Search size={25}/>}</span><p className="mt-4 text-sm font-medium text-[#ddd]">{busy ? 'Ищем и проверяем организации' : 'Пока здесь пусто'}</p><p className="mt-2 max-w-xs text-sm leading-6 text-[#999]">{busy ? `Кандидатов найдено: ${count}. Результаты появятся после проверки.` : 'Настройте параметры поиска и запустите демо.'}</p></div>}
      </aside>
    </div>
  </section>;
}
