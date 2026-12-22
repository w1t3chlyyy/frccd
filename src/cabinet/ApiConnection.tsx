import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Loader2 } from 'lucide-react';
import { marketFox } from './mascots';

type KeyInfo = { id:string; label:string; created_at:string };
type Run = { id:string; model:string; status:string; input_tokens:number|null; output_tokens:number|null; created_at:string };
type KeyData = { available:boolean; keys:KeyInfo[]; runs:Run[] };

export default function ApiConnection() {
  const [data,setData]=useState<KeyData|null>(null),[key,setKey]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[copied,setCopied]=useState('');
  const base=`${window.location.origin}/api/market/v1`;
  async function load() { const r=await fetch('/api/market/keys',{credentials:'same-origin'});if(!r.ok)throw new Error('Не удалось загрузить ключи.');setData(await r.json()); }
  useEffect(()=>{void load().catch(e=>setError(e.message))},[]);
  async function create(){setBusy(true);setError('');try{const r=await fetch('/api/market/keys',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Не удалось создать ключ.');setKey(d.key);await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}}
  async function revoke(id:string){if(!window.confirm('Отключить этот ключ? Подключения с ним перестанут работать.'))return;setBusy(true);setError('');try{const r=await fetch(`/api/market/keys/${id}/revoke`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});if(!r.ok)throw new Error('Не удалось отключить ключ.');setKey('');await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}}
  async function copy(v:string,name:string){try{await navigator.clipboard.writeText(v);setCopied(name);setTimeout(()=>setCopied(''),2000)}catch{setError('Не удалось скопировать. Выделите текст вручную.')}}
  const copyButton=(v:string,n:string)=><button type="button" onClick={()=>void copy(v,n)} aria-label={`Скопировать ${n}`} className="shrink-0 rounded-md p-2 text-[#aaa] hover:bg-white/10 hover:text-white">{copied===n?<Check size={16}/>:<Copy size={16}/>}</button>;
  return <section className="rounded-xl border border-white/10 bg-[#151515] p-5 sm:p-6">
    <div className="flex items-start justify-between gap-4"><div><div className="text-xs font-medium uppercase tracking-[.12em] text-[#d58a61]">Подключение</div><h2 className="mt-2 text-lg font-semibold tracking-tight">Свой API в парсере</h2><p className="mt-2 max-w-lg text-sm leading-6 text-[#aaa]">Закрытая проверка для владельца. В парсере подключение своего API доступно с тарифа Pro.</p></div><img src={marketFox} alt="" className="hidden h-20 w-20 rounded-lg object-cover sm:block"/></div>
    <div className="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/[.06] p-3 text-xs leading-5 text-amber-200/90">Тестовые запросы расходуют баланс у поставщика, а не баланс маркета. До 10 запросов в сутки и 2 в минуту, ответ — до 4096 токенов. Это ещё не готовый платный API.</div>
    <div className="mt-5"><div className="mb-2 text-xs text-[#aaa]">Base URL</div><div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#101010] pl-3"><code className="min-w-0 flex-1 break-all py-2 text-xs text-[#ddd]">{base}</code>{copyButton(base,'адрес')}</div></div>
    <ol className="mt-4 list-decimal space-y-1 pl-5 text-xs leading-5 text-[#aaa]"><li>Создайте ключ ниже и сохраните его: он показывается один раз.</li><li>В настройках AI-агента парсера выберите провайдера Custom.</li><li>Укажите Base URL и ключ, выберите модель и проверьте подключение.</li></ol>
    <div className="mt-5 flex flex-wrap items-center gap-3"><button disabled={busy||!data?.available} onClick={()=>void create()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#ee7b40] px-4 text-sm font-semibold text-[#1a100a] hover:bg-[#fa915c] disabled:opacity-50">{busy?<Loader2 size={16} className="animate-spin"/>:<KeyRound size={16}/>} Создать ключ</button>{data&&!data.available&&<span className="text-xs text-[#999]">Тест пока недоступен.</span>}</div>
    {key&&<div className="mt-4 rounded-lg border border-[#d99361]/30 bg-[#231912] p-3"><p className="mb-2 text-xs text-[#efb28d]">Сохраните ключ сейчас. После закрытия страницы его нельзя будет увидеть снова.</p><div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all text-xs text-white">{key}</code>{copyButton(key,'ключ')}</div></div>}
    {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
    {Boolean(data?.keys.length)&&<div className="mt-5 border-t border-white/10 pt-4"><div className="mb-3 text-xs font-medium text-[#bbb]">Активные ключи</div>{data?.keys.map(k=><div key={k.id} className="flex items-center justify-between gap-3 py-2 text-xs"><span className="text-[#aaa]">{k.label} · {new Date(k.created_at).toLocaleDateString('ru-RU')}</span><button disabled={busy} onClick={()=>void revoke(k.id)} className="text-[#e7a07b] hover:text-white disabled:opacity-50">Отключить</button></div>)}</div>}
    {Boolean(data?.runs.length)&&<div className="mt-4 border-t border-white/10 pt-4"><div className="mb-3 text-xs font-medium text-[#bbb]">Последние тесты</div>{data?.runs.slice(0,5).map(run=><div key={run.id} className="flex justify-between gap-3 py-1.5 text-xs text-[#999]"><span className="truncate">{run.model}</span><span className="shrink-0">{run.status==='completed'?'Выполнен':run.status==='started'?'В работе':'Не завершён'} · {new Date(run.created_at).toLocaleDateString('ru-RU')}</span></div>)}<p className="mt-2 text-xs text-[#777]">Расчёт стоимости тестов и списание с баланса маркета ещё не подключены.</p></div>}
  </section>;
}
