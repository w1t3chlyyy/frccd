import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2, Search, X } from 'lucide-react';

type City = { name: string; code: string; domain: string; country_code: string };
type Row = { name: string; address: string; phone: string; rating: number | null; url: string | null; ymaps?: string | null; ymaps_status?: 'matched' | 'not_found' | 'mismatch' | null };
declare global { interface Window { turnstile?: { render: (el: HTMLElement, opts: any) => string; reset: (id: string) => void; remove: (id: string) => void }; } }
async function request(path: string, body?: unknown) {
  const r = await fetch('/api/cabinet-demo' + path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e: any = new Error(data.message || 'Произошла ошибка. Повторите попытку.'); e.status = r.status; throw e; }
  return data;
}
const field = 'w-full rounded-md border border-white/20 bg-transparent px-3 py-2.5 text-[15px] text-white placeholder:text-[#888] outline-none focus:border-[#f26522] focus-visible:ring-2 focus-visible:ring-[#f26522]/30 disabled:opacity-50';
function mapLink(value: string | null | undefined, source: '2gis' | 'yandex'): string | null {
  if (!value) return null;
  try { const u = new URL(value); const allowed = source === '2gis' ? /^2gis\.(?:ru|com|kz|by|az|kg|uz|cz|eg|it|sa|com\.cy|ae|cl|qa|om|bh|kw|iq)$/.test(u.hostname) : u.hostname === 'yandex.ru'; return u.protocol === 'https:' && allowed && !u.username && !u.password && !u.port ? u.toString() : null; } catch { return null; }
}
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
  const locked = busy || rows !== null;
  return <section className="max-w-6xl">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.1] pb-5"><div><h1 className="font-heading text-[28px] font-medium tracking-[-0.02em] text-white sm:text-4xl">Демопоиск</h1><p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-[#a3a3a3]">До 15 организаций из 2ГИС с автоматической проверкой в Яндекс Картах. В полной программе результатов и фильтров больше.</p></div><span className="text-[13px] font-medium text-[#ff6b00] whitespace-nowrap">Один запуск на аккаунт</span></header>
    <div className="grid gap-8 lg:grid-cols-[minmax(300px,370px)_minmax(0,1fr)] lg:gap-10">
      <div>
        <h2 className="font-heading text-[18px] font-medium text-white">Настройки поиска</h2>
        {rows && !query && <p className="mt-2 text-[13.5px] text-[#a3a3a3]">Результаты сохранены. Параметры прошлого поиска не сохраняются.</p>}
        <div className="relative mt-4"><label htmlFor="demo-query" className="text-[13.5px] text-white">Ниша</label><input id="demo-query" className={field+' mt-1.5'} placeholder="Например, рестораны" maxLength={80} value={query} onFocus={() => setQueryOpen(true)} onBlur={() => window.setTimeout(() => setQueryOpen(false), 150)} onChange={e => {setQuery(e.target.value);setQueryOpen(true);setActiveHint(-1);}} onKeyDown={e => { if (e.key === 'Escape') setQueryOpen(false); if (queryOpen && hints.length && e.key === 'ArrowDown') { e.preventDefault(); setActiveHint(i => Math.min(i + 1, hints.length - 1)); } if (queryOpen && hints.length && e.key === 'ArrowUp') { e.preventDefault(); setActiveHint(i => Math.max(i - 1, 0)); } if (queryOpen && e.key === 'Enter' && activeHint >= 0 && hints[activeHint]) { e.preventDefault(); selectHint(hints[activeHint]); } }} disabled={locked} role="combobox" aria-autocomplete="list" aria-expanded={queryOpen && hints.length > 0} aria-controls="demo-hints" aria-activedescendant={queryOpen && activeHint >= 0 ? `demo-hint-${activeHint}` : undefined}/>
          {queryOpen && hints.length > 0 && <div id="demo-hints" role="listbox" className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-white/15 bg-[#070707] shadow-xl">{hints.map((hint,i) => <button type="button" key={hint} id={`demo-hint-${i}`} role="option" aria-selected={i === activeHint} onMouseDown={e => e.preventDefault()} onClick={() => selectHint(hint)} className={`block min-h-10 w-full px-3 py-2 text-left text-[14px] hover:bg-white/[0.08] cursor-pointer ${i === activeHint ? 'bg-white/[0.08]' : ''}`}>{hint}</button>)}</div>}
        </div>
        <div className="relative mt-3"><label htmlFor="demo-city" className="text-[13.5px] text-white">Города <span className="text-[#a3a3a3]">· до 3</span></label><input id="demo-city" className={field+' mt-1.5'} value={citySearch} onFocus={() => setCityOpen(true)} onBlur={() => window.setTimeout(() => setCityOpen(false), 150)} onChange={e => {setCitySearch(e.target.value);setCityOpen(true);}} disabled={locked || picked.length >= 3} placeholder={picked.length >= 3 ? 'Выбрано 3 города' : 'Начните вводить город'} autoComplete="off"/>
          {cityOpen && matches.length > 0 && <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-white/15 bg-[#070707] shadow-xl">{matches.map(c => <button type="button" key={c.domain+c.code} className="block min-h-10 w-full px-3 py-2 text-left text-[14px] hover:bg-white/[0.08] cursor-pointer" onMouseDown={e=>e.preventDefault()} onClick={() => {setPicked([...picked,c]);setCitySearch('');setCityOpen(false);}}>{c.name} <span className="text-[#a3a3a3]">{c.country_code.toUpperCase()}</span></button>)}</div>}
          {picked.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{picked.map(c => <button type="button" key={c.domain+c.code} disabled={locked} onClick={() => setPicked(picked.filter(p => p !== c))} aria-label={`Удалить город ${c.name}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#ff6b00]/45 px-2.5 text-[13px] text-white disabled:opacity-50 cursor-pointer">{c.name}<X size={14} className="text-[#ff6b00]"/></button>)}</div>}
        </div>
        <div className="mt-5 border-t border-white/[0.1] pt-4"><h3 className="text-[13.5px] font-semibold text-white">Фильтры</h3><div className="mt-2 grid grid-cols-2 gap-x-2">{checks.map(([k,label]) => <label key={k} className={`flex min-h-9 cursor-pointer items-center gap-2 text-[13.5px] leading-5 text-[#e5e5e5] ${k === 'dedup_franchises' ? 'col-span-2' : ''}`}><input type="checkbox" className="h-4 w-4 shrink-0 accent-[#ff6b00]" disabled={locked} checked={filters[k]} onChange={e => setFilters({...filters,[k]:e.target.checked})}/>{label}</label>)}</div>
          <div className="mt-3 grid grid-cols-2 gap-3"><label className="text-[13.5px] text-white">Рейтинг от<input type="number" min="0" max="5" step="0.1" disabled={locked} className={field+' mt-1.5 tabular-nums'} value={filters.min_rating} onChange={e => setFilters({...filters,min_rating:Number(e.target.value)})}/></label><label className="text-[13.5px] text-white">Отзывов от<input type="number" min="0" max="100000" disabled={locked} className={field+' mt-1.5 tabular-nums'} value={filters.min_reviews} onChange={e => setFilters({...filters,min_reviews:Number(e.target.value)})}/></label></div>
        </div>
        <div className="mt-4 overflow-x-auto" ref={node}/>
        {!siteKey && !busy && !rows && <p className="mt-2 text-[13.5px] text-[#a3a3a3]">Демо временно недоступно.</p>}
        <button type="button" disabled={locked || !siteKey} onClick={start} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#F26522] px-5 text-[14px] font-semibold text-white hover:bg-[#ff6b00] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6b00] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer">{rows ? 'Демозапуск использован' : busy ? <><Loader2 size={17} className="animate-spin motion-reduce:animate-none"/> Ищем и проверяем…</> : <><Search size={16}/> Запустить демо</>}</button>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[#a3a3a3]">При ошибке или пустом результате попытка сохраняется.</p>
        {error && <p role="alert" className="mt-3 rounded-lg border border-[#f08a80]/40 bg-black px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#ffd4cf]">{error}</p>}
      </div>
      <aside className={'min-w-0 border-t border-white/[0.1] pt-5 lg:border-t-0 lg:border-l lg:pl-8 lg:pt-0' + (rows ? ' order-first lg:order-none' : '')} aria-live="polite" aria-label="Результаты поиска">
        <div className="flex items-baseline justify-between gap-4"><h2 className="font-heading text-[18px] font-medium text-white">Результаты</h2><span className="text-[13px] font-medium tabular-nums text-[#ff6b00]">{rows ? `${rows.length} из 15` : 'до 15'}</span></div>
        {rows ? <><p className="mt-2 text-[13.5px] leading-relaxed text-[#a3a3a3]">Демозапуск использован. Если Яндекс не нашёл организацию, она остаётся в списке.</p><div className="mt-4 border-t border-white/[0.1]">{rows.map((r,i) => { const search = [r.name,r.address].filter(Boolean).join(' '); const gisSearch = 'https://2gis.ru/search/' + encodeURIComponent(search); const ymapsSearch = 'https://yandex.ru/maps/?text=' + encodeURIComponent(search); const gis = mapLink(r.url, '2gis'); const ymaps = mapLink(r.ymaps, 'yandex'); return <article key={i} className="border-b border-white/[0.1] py-4"><div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h3 className="font-semibold text-white">{r.name}</h3>{r.rating != null && <span className="text-[13.5px] font-medium tabular-nums text-[#ff6b00]">★ {r.rating}</span>}</div><p className="mt-1 text-[13.5px] leading-relaxed text-[#a3a3a3]">{r.address || 'Адрес не указан'}</p>{r.phone && <p className="mt-1 text-[13.5px] tabular-nums text-white">{r.phone}</p>}<div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-[13.5px]"><a href={gis || gisSearch} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[#ff6b00] hover:text-white whitespace-nowrap">{gis ? '2ГИС' : 'Найти в 2ГИС'} <ExternalLink size={13}/></a><a href={ymaps || ymapsSearch} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[#ff6b00] hover:text-white whitespace-nowrap">{ymaps && r.ymaps_status === 'matched' ? 'Яндекс Карты' : 'Найти в Яндекс Картах'} <ExternalLink size={13}/></a></div>{(r.ymaps_status === 'not_found' || r.ymaps_status === 'mismatch') && <p className="mt-2 text-[12.5px] text-[#a3a3a3]">Совпадение в Яндекс Картах не подтверждено.</p>}</article>; })}</div></> : <div className="py-12 text-[14px] text-[#a3a3a3]">{busy ? <><span className="text-white">Ищем и проверяем организации.</span><p className="mt-2 tabular-nums">Кандидатов найдено: {count}. Результаты появятся после проверки.</p></> : 'Укажите параметры поиска и запустите демо.'}</div>}
      </aside>
    </div>
  </section>;
}
