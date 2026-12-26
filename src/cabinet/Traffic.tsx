import {audienceOptions, cityOptions} from './audienceOptions';
import { useEffect, useState } from 'react';

import {filters,categories,placements} from '../../shared/traffic';
const field='mt-1 block w-full rounded-lg border border-white/15 bg-[#151515] px-3 py-2 text-white';
type Draft={name:string;chat:string;total:number;daily:number;start:string;end:string;spread:boolean;returns:boolean;filters:Record<string,string>;placements:Record<string,string>;excluded:string[]};
const empty:Draft={name:'',chat:'',total:100,daily:0,start:'',end:'',spread:false,returns:false,filters:{},placements:{},excluded:[]};

export default function Traffic({userId,bot,manager,balance,onWallet,onPaid}:{userId:string;bot?:string;manager?:string;balance:number;onWallet?:()=>void;onPaid:()=>void}){
 const [d,set]=useState<Draft>(empty);
 const [verified,verify]=useState(''),[msg,message]=useState(''),[busy,wait]=useState(false);
 const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
 const [view,setView]=useState<'new'|'list'>('new'),[orders,setOrders]=useState<any[]>([]),[listError,setListError]=useState('');
 const load=async(restore=false)=>{try{const r=await fetch('/api/traffic/orders');if(!r.ok)throw 0;const j=await r.json();setOrders(j.orders);setListError('');if(restore&&j.draft)set({...empty,...j.draft})}catch{setListError('Не удалось загрузить заказы.')}};
 useEffect(()=>{void load(true)},[userId]);
 const update=(patch:Partial<Draft>)=>{set({...d,...patch});setRequestId(crypto.randomUUID());message('')};
 async function submit(){wait(true);try{const r=await fetch('/api/traffic/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...d,requestId,start:d.start?new Date(d.start).toISOString():'',end:d.end?new Date(d.end).toISOString():''})});const j=await r.json();if(!r.ok)throw Error(j.message||'Ошибка отправки');message('Заказ оплачен и передан менеджеру.');onPaid();await load();setRequestId(crypto.randomUUID());setView('list');}catch(e){message(e instanceof Error?e.message:'Ошибка связи')}finally{wait(false)}}
 const active=Object.values(d.filters).filter(v=>v.trim()).length;
 async function check(){
   wait(true);message('');
   try{const r=await fetch('/api/traffic/check-chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat:d.chat.trim()})});const j=await r.json();if(!r.ok)throw Error(j.message||'Ошибка проверки');verify(d.chat);message('Подключено: '+j.title)}
   catch(e){verify('');message(e instanceof Error?e.message:'Ошибка связи')}finally{wait(false)}
 }
 const cost=(15+active)*d.total,short=balance<cost*100;
 const names:Record<string,string>={review:'На проверке',active:'В работе',done:'Завершён',rejected:'Отклонён, деньги возвращены'};
 return <section className="text-white text-[15px] space-y-6 pb-10">
 <div className="flex items-center gap-6 border-b border-white/10">{([['new','Новый заказ'],['list','Мои заказы']] as const).map(([v,t])=><button key={v} type="button" onClick={()=>{setView(v);if(v==='list')void load()}} className={'pb-3 border-b-2 '+(view===v?'border-[#F26522]':'border-transparent text-neutral-400')}>{t}</button>)}</div>
 {view==='list'?<div>{listError?<p>{listError}</p>:!orders.length?<p className="text-neutral-400">Заказов пока нет.</p>:orders.map(o=><div key={o.id} className="grid gap-2 sm:grid-cols-4 py-3 border-b border-white/10"><div>{o.title}<div className="text-neutral-400">{o.chat}</div></div><div>{o.joined} из {o.total}<progress className="block w-32 h-1 accent-[#F26522]" max={o.total} value={o.joined}/></div><div>{o.sum.toLocaleString('ru-RU')} ₽</div><div>{names[o.status]}</div></div>)}</div>
 :<div><form className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" onSubmit={e=>{e.preventDefault();void fetch('/api/traffic/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(r=>message(r.ok?'Черновик сохранён.':'Не удалось сохранить черновик.')).catch(()=>message('Ошибка связи'))}}><div className="space-y-5">
 <div className="rounded-md border border-white/10 p-6">
 <h2 className="text-xl">Канал или чат</h2><p className="my-2 text-sm text-neutral-400">Добавьте {bot?'@'+bot:'бота Fracs'} администратором с правом приглашать пользователей. Войдите через Telegram администратора площадки.</p>
 <label>Адрес или числовой ID<input disabled={busy} className={field} value={d.chat} placeholder="@channel или -100…" onChange={e=>{verify('');update({chat:e.target.value})}}/></label>
 <button type="button" disabled={busy||!d.chat} onClick={check} className="mt-3 rounded-lg bg-[#fff] px-4 py-2 text-black">{busy?'Проверяем…':'Проверить подключение'}</button></div>
 <label className="block">Название заказа<input required maxLength={100} className={field} value={d.name} onChange={e=>update({name:e.target.value})}/></label>
 <div className="grid gap-4 sm:grid-cols-2">{(['total','daily'] as const).map(k=><label key={k}>{k==='total'?'Подписчиков всего':'Лимит в день · 0 без лимита'}<input type="number" required min={k==='total'?1:0} max={k==='daily'?d.total:1000000} className={field} value={d[k]} onChange={e=>update({[k]:Number(e.target.value)})}/></label>)}</div>
 <details className="traffic-options"><summary>Фильтры аудитории · {active}</summary>
 <div className="mt-4 grid gap-3 sm:grid-cols-2">{Object.keys(audienceOptions).map(k=>{
 const values=k==='Города'?cityOptions[d.filters['Страны']]||[]:audienceOptions[k];
 const value=d.filters[k]||'';
 return <label key={k}>{k==='Страны'?'Регион или страна':k}<select className={field} disabled={k==='Города'&&!values.length} value={value} onChange={e=>{
 const next={...d.filters,[k]:e.target.value};if(k==='Страны' && !(cityOptions[e.target.value]||[]).includes(next['Города']))delete next['Города'];update({filters:next})
 }}><option value="">{k==='Города'&&!values.length?'Сначала выберите географию':'Любые'}</option>{value&&!values.includes(value)&&<option value={value}>{value} · из черновика</option>}{values.map(v=><option key={v}>{v}</option>)}</select></label>
 })}</div>
 <p className="mt-5 mb-2 text-neutral-400">Нажимайте на признак: любой → да → нет</p><div className="flex flex-wrap gap-2">{filters.map((k,i)=>i<5||[16,17].includes(i)?null:<button type="button" key={k} onClick={()=>update({filters:{...d.filters,[k]:!d.filters[k]?'Да':d.filters[k]==='Да'?'Нет':''}})} className={'rounded-md border px-3 py-1.5 '+(d.filters[k]?'border-[#F26522] text-white':'border-white/15 text-neutral-400')}>{k}{d.filters[k]?': '+d.filters[k].toLowerCase():''}</button>)}</div></details>
 <details className="traffic-options"><summary>Площадки и исключённые тематики</summary><div className="my-4 grid gap-3 sm:grid-cols-2">{placements.map(k=><label key={k}>{k}<select className={field} value={d.placements[k]||'Везде'} onChange={e=>update({placements:{...d.placements,[k]:e.target.value}})}>{['Везде','Везде, кроме своих','Только свои','Не показывать'].map(v=><option key={v}>{v}</option>)}</select></label>)}</div><p>Исключить тематики</p><div className="mt-2 grid grid-cols-2 gap-2">{categories.map(k=><label key={k}><input type="checkbox" checked={d.excluded.includes(k)} onChange={e=>update({excluded:e.target.checked?[...d.excluded,k]:d.excluded.filter(v=>v!==k)})}/> {k}</label>)}</div></details>
 <details className="traffic-options"><summary>Расписание и возвраты</summary>{(['start','end'] as const).map(k=><label className="mt-3 block" key={k}>{k==='start'?'Начало':'Завершение'}<input type="datetime-local" min={k==='end'?d.start:undefined} className={field} value={d[k]} onChange={e=>update({[k]:e.target.value})}/></label>)}{(['spread','returns'] as const).map(k=><label key={k} className="mt-3 block"><input type="checkbox" checked={d[k]} onChange={e=>update({[k]:e.target.checked})}/> {k==='spread'?'Распределять в течение дня':'Возвращать ушедших'}</label>)}</details>
</div><aside className="h-fit lg:sticky lg:top-6 rounded-md border border-white/10 p-6 space-y-3">
 <p className="text-neutral-400">15 ₽ + {active} ₽ за фильтры × {d.total}</p><p className="text-3xl font-semibold tabular-nums">{cost.toLocaleString('ru-RU')} ₽</p>
 <p className="text-neutral-400">На балансе {(balance/100).toLocaleString('ru-RU')} ₽</p>
 {short&&onWallet&&<button type="button" onClick={onWallet} className="w-full rounded-md border border-[#F26522] px-4 py-2">Пополнить баланс</button>}
 <button type="button" onClick={e=>{if(e.currentTarget.form!.reportValidity())void submit()}} disabled={busy||short||!verified||verified!==d.chat} className="w-full rounded-md bg-[#F26522] px-4 py-2 font-semibold text-black disabled:opacity-40">Оплатить и отправить</button>
 {verified!==d.chat||!verified?<p className="text-neutral-400">Сначала проверьте подключение канала.</p>:null}
 <button className="w-full rounded-md border border-white/15 px-4 py-2">Сохранить черновик</button></aside></form></div>}
 <a className="text-[#F26522]" href={"https://t.me/"+(manager||"HelpManage").replace(/^@/,"")}>Написать менеджеру</a><p role="status">{msg}</p></section>
}
