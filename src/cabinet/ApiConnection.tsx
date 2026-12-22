import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Loader2, Terminal } from 'lucide-react';
import { marketFox } from './mascots';

type KeyInfo = { id:string; label:string; created_at:string };
type Run = { id:string; model:string; status:string; input_tokens:number|null; output_tokens:number|null; estimated_retail_microrub:number|null; created_at:string };
type KeyData = { available:boolean; keys:KeyInfo[]; runs:Run[] };
const storagePrefix = 'fracs_api_key:';

function readStoredKey(id:string):string {
  try { return window.localStorage.getItem(storagePrefix + id) || ''; } catch { return ''; }
}
function storeKey(id:string, value:string) {
  try { window.localStorage.setItem(storagePrefix + id, value); } catch { /* private mode/storage disabled */ }
}
function mask(value:string) {
  if (!value) return 'Ключ сохранён на сервере · полный ключ доступен на устройстве создания';
  return `${value.slice(0, 12)}${'•'.repeat(18)}${value.slice(-6)}`;
}

export default function ApiConnection() {
  const [data,setData]=useState<KeyData|null>(null),[key,setKey]=useState(''),[keyId,setKeyId]=useState(''),[showKey,setShowKey]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[copied,setCopied]=useState('');
  const base=`${window.location.origin}/api/market/v1`;
  async function load() {
    const r=await fetch('/api/market/keys',{credentials:'same-origin'});
    if(!r.ok)throw new Error('Не удалось загрузить ключи.');
    const next:KeyData=await r.json();
    setData(next);
    const saved=next.keys.map(k=>({ id:k.id, value:readStoredKey(k.id) })).find(item=>item.value);
    if(saved){setKeyId(saved.id);setKey(saved.value);}
  }
  useEffect(()=>{void load().catch(e=>setError(e.message))},[]);
  async function create(){
    if(!window.confirm('Создать ключ? Запросы пока тестовые: расходуют средства поставщика, с баланса API не списываются. Лимит — 10 в сутки и 2 в минуту, ответ — до 4096 токенов; изображения не проверены.'))return;
    setBusy(true);setError('');
    try{const r=await fetch('/api/market/keys',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Не удалось создать ключ.');const id=d.record?.id||'';if(id)storeKey(id,d.key);setKeyId(id);setKey(d.key);setShowKey(true);await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  async function rotate(id:string){
    if(!window.confirm('Перевыпустить ключ? Старый ключ сразу перестанет работать, а новый появится только один раз на этом устройстве.'))return;
    setBusy(true);setError('');
    try{const r=await fetch(`/api/market/keys/${id}/rotate`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.message||'Не удалось перевыпустить ключ.');const nextId=d.record?.id||'';if(nextId)storeKey(nextId,d.key);try{window.localStorage.removeItem(storagePrefix+id)}catch{}setKeyId(nextId);setKey(d.key);setShowKey(true);await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  async function revoke(id:string){
    if(!window.confirm('Отключить этот ключ? Подключения с ним перестанут работать.'))return;
    setBusy(true);setError('');
    try{const r=await fetch(`/api/market/keys/${id}/revoke`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});if(!r.ok)throw new Error('Не удалось отключить ключ.');try{window.localStorage.removeItem(storagePrefix+id)}catch{}setKey('');setKeyId('');await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  async function copy(v:string,name:string){try{await navigator.clipboard.writeText(v);setCopied(name);setTimeout(()=>setCopied(''),2000)}catch{setError('Не удалось скопировать. Выделите текст вручную.')}}
  const estimate = (micro:number|null) => micro === null || !Number.isSafeInteger(micro) || micro < 0 ? null : (micro / 1_000_000).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:6}) + ' ₽';
  const currentMasked=useMemo(()=>mask(key),[key]);
  const copyButton=(v:string,n:string)=><button type="button" onClick={()=>void copy(v,n)} aria-label={`Скопировать ${n}`} className="shrink-0 rounded-lg p-2 text-[#aaa] hover:bg-white/10 hover:text-white">{copied===n?<Check size={16}/>:<Copy size={16}/>}</button>;
  return <section className="rounded-xl border border-white/10 bg-[#171717] p-5 sm:p-6">
    <div className="flex items-start justify-between gap-4"><div><div className="text-xs font-medium uppercase tracking-[.12em] text-[#ff751a]">Подключение</div><h2 className="mt-2 text-xl font-semibold tracking-tight">API Fracs для любого приложения</h2><p className="mt-2 max-w-xl text-sm leading-6 text-[#aaa]">OpenAI-совместимый адрес: подключайте ключ к парсеру, своему коду, IDE или любому сервису с поддержкой Custom API.</p></div><img src={marketFox} alt="" className="hidden h-20 w-20 rounded-lg object-cover sm:block"/></div>
    <div className="mt-5 grid gap-3 sm:grid-cols-2"><div><div className="mb-2 text-xs text-[#aaa]">Base URL</div><div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#101010] pl-3"><code className="min-w-0 flex-1 break-all py-2 text-xs text-[#ddd]">{base}</code>{copyButton(base,'адрес')}</div></div><div><div className="mb-2 text-xs text-[#aaa]">Формат авторизации</div><div className="flex min-h-9 items-center rounded-lg border border-white/10 bg-[#101010] px-3"><code className="text-xs text-[#ddd]">Authorization: Bearer &lt;ключ&gt;</code></div></div></div>
    <div className="mt-5 border-t border-white/10 pt-5"><div className="flex items-center gap-2 text-sm font-semibold"><Terminal size={16} className="text-[#ff751a]"/> Быстрое подключение</div><ol className="mt-3 list-decimal space-y-1 pl-5 text-xs leading-5 text-[#aaa]"><li>Создайте ключ и вставьте его в поле API key в нужном приложении.</li><li>Укажите Base URL и выберите модель из <code className="text-[#ddd]">/models</code>.</li><li>Отправляйте запросы в формате <code className="text-[#ddd]">/chat/completions</code>.</li></ol></div>
    <div className="mt-5 flex flex-wrap items-center gap-3"><button disabled={busy||!data?.available} onClick={()=>void create()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#f26522] px-5 text-sm font-semibold text-white hover:bg-[#ff8533] disabled:opacity-50">{busy?<Loader2 size={16} className="animate-spin"/>:<KeyRound size={16}/>} Создать ключ</button>{data&&!data.available&&<span className="text-xs text-[#999]">API временно недоступен.</span>}</div>
    {key&&<div className="mt-4 rounded-lg border border-[#f26522]/30 bg-[#101010] p-3"><div className="mb-2 flex items-center justify-between gap-3"><p className="text-xs text-[#ff985c]">Ключ не исчезнет после выхода: активная запись хранится в кабинете. Секрет показывается и сохраняется на этом устройстве.</p><button type="button" onClick={()=>setShowKey(v=>!v)} className="shrink-0 text-xs text-[#ddd] underline underline-offset-4">{showKey?'Скрыть':'Показать'}</button></div><div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all text-xs text-white">{showKey?key:currentMasked}</code>{showKey&&copyButton(key,'ключ')}</div></div>}
    {error&&<p role="alert" className="mt-3 text-xs text-[#ff985c]">{error}</p>}
    {Boolean(data?.keys.length)&&<div className="mt-5 border-t border-white/10 pt-4"><div className="mb-3 text-xs font-medium text-[#bbb]">Активные ключи</div>{data?.keys.map(k=>{const stored=readStoredKey(k.id);return <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs"><div className="min-w-0"><div className="text-[#ddd]">{stored?mask(stored):'Ключ API · полный секрет скрыт'}</div><div className="mt-1 text-[#777]">{k.label} · создан {new Date(k.created_at).toLocaleDateString('ru-RU')}</div></div><div className="flex items-center gap-3"><button disabled={busy} onClick={()=>void rotate(k.id)} className="text-[#ff8533] hover:text-white disabled:opacity-50">Перевыпустить</button><button disabled={busy} onClick={()=>void revoke(k.id)} className="text-[#777] hover:text-white disabled:opacity-50">Отключить</button></div></div>})}</div>}
    {Boolean(data?.runs.length)&&<div className="mt-4 border-t border-white/10 pt-4"><div className="mb-3 text-xs font-medium text-[#bbb]">Последние запросы</div>{data?.runs.slice(0,5).map(run=><div key={run.id} className="flex justify-between gap-3 py-1.5 text-xs text-[#999]"><span className="truncate">{run.model}</span><span className="shrink-0 text-right">{run.status==='completed'?'Выполнен':run.status==='started'?'В работе':'Не завершён'}{estimate(run.estimated_retail_microrub) && <> · ≈ {estimate(run.estimated_retail_microrub)}</>} · {new Date(run.created_at).toLocaleDateString('ru-RU')}</span></div>)}<p className="mt-2 text-xs text-[#777]">Ориентировочная стоимость запроса может отличаться от итоговой.</p></div>}
  </section>;
}
