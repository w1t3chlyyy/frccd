import { useEffect, useState } from 'react';
import { Globe, KeyRound, Loader2, Sparkles } from 'lucide-react';
import { api } from './api';
import type { AppConfig } from './types';

type Model = { id: string; title: string; priceIn: number; priceOut: number; vision: boolean };
type Account = {enabled:boolean;balanceKopecks:number;history:{id:string;amountKopecks:number;kind:string;createdAt:string}[]};
const rub = (n: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(n);

export default function Market({config}:{config:AppConfig}) {
  const [items, setItems] = useState<Model[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [account,setAccount]=useState<Account|null>(null);
  const [amount,setAmount]=useState('300'); const [request,setRequest]=useState<{requestId:string;supportUsername:string|null}|null>(null); const [error,setError]=useState(''); const [busy,setBusy]=useState(false); const [invoice,setInvoice]=useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/market/catalog', { credentials: 'same-origin', signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error('catalog unavailable'); return r.json(); })
      .then(data => { setItems(Array.isArray(data.models) ? data.models : []); setStatus('ready'); })
      .catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    fetch('/api/market/account',{credentials:'same-origin',signal:controller.signal}).then(r=>r.ok?r.json():null).then(setAccount).catch(()=>{});
    return () => controller.abort();
  }, []);
  const requestTransfer=async()=>{
    const match=amount.trim().match(/^(\d{1,7})(?:[.,](\d{1,2}))?$/);
    const amountKopecks=match?Number(match[1])*100+Number((match[2]||'').padEnd(2,'0')):0;
    if(amountKopecks<100||amountKopecks>100_000_000){setError('Укажите сумму от 1 до 1 000 000 ₽.');return;}
    setBusy(true);setError('');
    try { const r=await fetch('/api/market/manual-topups',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({amountKopecks})}); const d=await r.json();if(!r.ok)throw new Error(d.message||'Не удалось создать заявку.');setRequest(d); }
    catch(e:any){setError(e.message||'Не удалось создать заявку.');}finally{setBusy(false);}
  };

  const onlineTopup=async(method:'cryptobot'|'xrocket')=>{
    if(!/^[1-9]\d{0,6}$/.test(amount.trim())||Number(amount)>1_000_000 || (method==='xrocket' && Number(amount)<100)){setError(method==='xrocket' ? 'Для xRocket укажите целую сумму от 100 до 1 000 000 ₽.' : 'Для онлайн-оплаты укажите целую сумму от 1 до 1 000 000 ₽.');return;}
    setBusy(true);setError('');setInvoice('');
    try {const p=await api.pay(`market_topup_${Number(amount)}`,method);if(!p.confirmationUrl)throw new Error('Не удалось получить ссылку на оплату.');setInvoice(p.confirmationUrl);}
    catch(e:any){setError(e.message||'Не удалось создать счёт.');}finally{setBusy(false);}
  };

  return <div className="max-w-5xl mx-auto">
    <div className="rounded-3xl border border-[#f26522]/20 bg-[#17100c] p-6 sm:p-9">
      <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[.16em] text-[#ff9b65]"><Sparkles size={15} /> Fracs Market</span>
      <h1 className="mt-4 text-3xl sm:text-5xl font-semibold tracking-tight">API нейросетей</h1>
      <p className="mt-4 max-w-2xl text-sm sm:text-base text-[#bdb7b3] leading-relaxed">Модели для текста и других задач — в одном кабинете. Оплата за использование, без отдельной подписки.</p>
      <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm text-[#ccc]"><KeyRound size={15} /> Подключение API готовится</div>
    </div>
    {account?.enabled && <div className="mt-5 rounded-2xl border border-white/10 bg-[#111] p-6">
      <h2 className="text-lg font-semibold">Баланс API: {rub(account.balanceKopecks/100)} ₽</h2>
      <p className="mt-2 text-sm text-amber-300">Закрытый тест: оплата реальная. API ещё не подключён, поэтому потратить баланс пока нельзя.</p><p className="mt-2 text-sm text-[#aaa]">Перевод по реквизитам зачисляется после проверки администратором. Обновите страницу после оплаты. Сумма в криптовалюте рассчитывается по курсу и округляется.</p>
      <div className="mt-4 flex flex-wrap gap-2"><input aria-label="Сумма пополнения, рубли" value={amount} onChange={e=>setAmount(e.target.value)} inputMode="decimal" className="rounded-xl border border-white/15 bg-black px-4 py-2" /><button disabled={busy} onClick={requestTransfer} className="rounded-xl bg-[#f26522] px-4 py-2 text-sm font-semibold disabled:opacity-50">По реквизитам</button>{config.paymentMethods?.cryptobot && <button disabled={busy} onClick={()=>onlineTopup('cryptobot')} className="rounded-xl border border-white/20 px-4 py-2 text-sm disabled:opacity-50">CryptoBot</button>}{config.paymentMethods?.xrocket && <button disabled={busy} onClick={()=>onlineTopup('xrocket')} className="rounded-xl border border-white/20 px-4 py-2 text-sm disabled:opacity-50">xRocket</button>}</div>
      {invoice && <p className="mt-3 text-sm"><a href={invoice} target="_blank" rel="noreferrer" className="text-[#ff9b65] underline">Перейти к оплате</a> · баланс пополнится после подтверждения платежа.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
      {request && <div role="status" className="mt-4 text-sm text-[#ccc]"><p>Заявка создана. Укажите код перевода: <code>{request.requestId}</code></p>{request.supportUsername && <a className="mt-2 inline-block text-[#ff9b65] underline" target="_blank" rel="noreferrer" href={`https://t.me/${encodeURIComponent(request.supportUsername.replace(/^@/,''))}?text=${encodeURIComponent('Здравствуйте! Хочу пополнить API по реквизитам. Код заявки: '+request.requestId)}`}>Получить реквизиты в поддержке</a>}</div>}
      {account.history.length>0 && <div className="mt-5"><h3 className="font-medium">История операций</h3><div className="mt-2 space-y-2 text-sm">{account.history.map(h=><div key={h.id} className="flex justify-between gap-2 text-[#aaa]"><span>{h.kind==='usage_debit'?'Расход API':h.kind==='usage_refund'?'Возврат':'Пополнение'} · {new Date(h.createdAt).toLocaleString('ru-RU')}</span><span>{h.amountKopecks>0?'+':''}{rub(h.amountKopecks/100)} ₽</span></div>)}</div></div>}
    </div>}
    <div className="mt-9 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold">Модели</h2><p className="mt-1 text-sm text-[#999]">Цена в рублях за 1 млн токенов. Вход и выход оплачиваются отдельно.</p></div></div>
    {status === 'loading' ? <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-[#f26522]" /></div> : status === 'error' ? <p className="py-8 text-sm text-[#aaa]">Не удалось загрузить каталог. Попробуйте позже.</p> : <div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{items.map(model => <div key={model.id} className="rounded-2xl border border-white/10 bg-[#111] p-5"><div className="flex items-start justify-between gap-2"><h3 className="font-medium">{model.title}</h3>{model.vision && <span className="text-xs text-[#aaa]">Изображения</span>}</div><div className="mt-5 flex justify-between text-sm text-[#aaa]"><span>Вход</span><span className="text-white">{rub(model.priceIn)} ₽</span></div><div className="mt-2 flex justify-between text-sm text-[#aaa]"><span>Выход</span><span className="text-white">{rub(model.priceOut)} ₽</span></div></div>)}</div>}
    <div className="mt-8 rounded-2xl border border-white/10 bg-[#111] p-6 flex items-center gap-4"><div className="rounded-xl bg-white/5 p-3 text-[#aaa]"><Globe size={22} /></div><div><div className="font-semibold">Домены</div><p className="mt-1 text-sm text-[#999]">Скоро появятся</p></div></div>
  </div>;
}
