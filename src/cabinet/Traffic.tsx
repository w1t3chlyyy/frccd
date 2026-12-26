import { useState } from 'react';

import {filters,categories,placements} from '../../shared/traffic';
const field='mt-1 block w-full rounded-lg border border-white/15 bg-[#151515] px-3 py-2 text-white';
type Draft={name:string;chat:string;total:number;daily:number;start:string;end:string;spread:boolean;returns:boolean;filters:Record<string,string>;placements:Record<string,string>;excluded:string[]};
const empty:Draft={name:'',chat:'',total:100,daily:0,start:'',end:'',spread:false,returns:false,filters:{},placements:{},excluded:[]};

export default function Traffic({userId,bot,manager}:{userId:string;bot?:string;manager?:string}){
 const key='fracs:traffic:draft:'+userId;
 const [d,set]=useState<Draft>(()=>{try{return {...empty,...JSON.parse(localStorage.getItem(key)||'{}')}}catch{return empty}});
 const [verified,verify]=useState(''),[msg,message]=useState(''),[busy,wait]=useState(false);
 const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
 const update=(patch:Partial<Draft>)=>{set({...d,...patch});setRequestId(crypto.randomUUID());message('')};
 async function submit(){wait(true);try{const r=await fetch('/api/traffic/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...d,requestId,start:d.start?new Date(d.start).toISOString():'',end:d.end?new Date(d.end).toISOString():''})});const j=await r.json();if(!r.ok)throw Error(j.message||'Ошибка отправки');message('Заявка '+j.id+' передана менеджеру.');}catch(e){message(e instanceof Error?e.message:'Ошибка связи')}finally{wait(false)}}
 const active=Object.values(d.filters).filter(v=>v.trim()).length;
 async function check(){
   wait(true);message('');
   try{const r=await fetch('/api/traffic/check-chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat:d.chat.trim()})});const j=await r.json();if(!r.ok)throw Error(j.message||'Ошибка проверки');verify(d.chat);message('Подключено: '+j.title)}
   catch(e){verify('');message(e instanceof Error?e.message:'Ошибка связи')}finally{wait(false)}
 }
 return <section className="mx-auto max-w-4xl space-y-6 p-4 text-white">
 <h1 className="text-3xl font-semibold">Трафик</h1><p className="text-neutral-300">Привлекайте качественный трафик из большой сети площадок по всему Telegram. Подберите аудиторию для своего канала или чата.</p>
 <div className="rounded-2xl border border-white/15 p-5">
 <h2 className="text-xl">Канал или чат</h2><p className="my-2 text-sm text-neutral-400">Добавьте {bot?'@'+bot:'бота Fracs'} администратором с правом приглашать пользователей. Войдите через Telegram администратора площадки.</p>
 <label>Адрес или числовой ID<input disabled={busy} className={field} value={d.chat} placeholder="@channel или -100…" onChange={e=>{verify('');update({chat:e.target.value})}}/></label>
 <button disabled={busy||!d.chat} onClick={check} className="mt-3 rounded-lg bg-white px-4 py-2 text-black">{busy?'Проверяем…':'Проверить подключение'}</button></div>
 <form className="space-y-5" onSubmit={e=>{e.preventDefault();if((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='send'){void submit();return}try{localStorage.setItem(key,JSON.stringify(d));message('Черновик сохранён в этом браузере.')}catch{message('Не удалось сохранить черновик.')}}}>
 <label className="block">Название заказа<input required maxLength={100} className={field} value={d.name} onChange={e=>update({name:e.target.value})}/></label>
 <div className="grid gap-4 sm:grid-cols-2">{(['total','daily'] as const).map(k=><label key={k}>{k==='total'?'Подписчиков всего':'Лимит в день · 0 без лимита'}<input type="number" required min={k==='total'?1:0} max={k==='daily'?d.total:1000000} className={field} value={d[k]} onChange={e=>update({[k]:Number(e.target.value)})}/></label>)}</div>
 <details className="rounded-xl border border-white/15 p-4"><summary>Фильтры аудитории · {active}</summary>
 <div className="mt-4 grid gap-3 sm:grid-cols-2">{filters.map((k,i)=><label key={k}>{k}{i<5||[16,17].includes(i)?<input className={field} placeholder="Любые" value={d.filters[k]||''} onChange={e=>update({filters:{...d.filters,[k]:e.target.value}})}/>:<select className={field} value={d.filters[k]||''} onChange={e=>update({filters:{...d.filters,[k]:e.target.value}})}><option value="">Любой</option><option>Да</option><option>Нет</option></select>}</label>)}</div></details>
 <details className="rounded-xl border border-white/15 p-4"><summary>Площадки и исключённые тематики</summary><div className="my-4 grid gap-3 sm:grid-cols-2">{placements.map(k=><label key={k}>{k}<select className={field} value={d.placements[k]||'Везде'} onChange={e=>update({placements:{...d.placements,[k]:e.target.value}})}>{['Везде','Везде, кроме своих','Только свои','Не показывать'].map(v=><option key={v}>{v}</option>)}</select></label>)}</div><p>Исключить тематики</p><div className="mt-2 grid grid-cols-2 gap-2">{categories.map(k=><label key={k}><input type="checkbox" checked={d.excluded.includes(k)} onChange={e=>update({excluded:e.target.checked?[...d.excluded,k]:d.excluded.filter(v=>v!==k)})}/> {k}</label>)}</div></details>
 <details className="rounded-xl border border-white/15 p-4"><summary>Расписание и возвраты</summary>{(['start','end'] as const).map(k=><label className="mt-3 block" key={k}>{k==='start'?'Начало':'Завершение'}<input type="datetime-local" min={k==='end'?d.start:undefined} className={field} value={d[k]} onChange={e=>update({[k]:e.target.value})}/></label>)}{(['spread','returns'] as const).map(k=><label key={k} className="mt-3 block"><input type="checkbox" checked={d[k]} onChange={e=>update({[k]:e.target.checked})}/> {k==='spread'?'Распределять в течение дня':'Возвращать ушедших'}</label>)}</details>
 <div className="rounded-2xl bg-[#201811] p-5"><p>{15+active} ₽ за подписчика · {active} платных фильтров</p><strong className="text-2xl">{((15+active)*d.total).toLocaleString('ru-RU')} ₽</strong><p className="my-2 text-sm">Заказ на размещение в сети площадок Telegram передаётся менеджеру Fracs.{verified?' Права бота подтверждены.':''}</p><button className="rounded-lg bg-[#f26522] px-4 py-2">Сохранить черновик</button> <button disabled={busy||verified!==d.chat||!verified} value="send" className="rounded-lg bg-white px-4 py-2 text-black disabled:opacity-40">Отправить заказ</button></div></form><a className="text-orange-400" href={"https://t.me/"+(manager||"HelpManage").replace(/^@/,"")}>Написать менеджеру</a><p role="status">{msg}</p></section>
}

