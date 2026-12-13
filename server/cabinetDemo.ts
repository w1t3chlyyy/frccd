import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { requireAuth } from './auth.ts';
import { config } from './config.ts';
import { sb, useSupabase, rateLimit, isAdminTg } from './db.ts';
import { cleanText } from './util.ts';

export const cabinetDemo = Router();
const h = (fn: any): RequestHandler => (req, res, next) => { Promise.resolve(fn(req, res)).catch(next); };
const workerUrl = () => (process.env.DEMO_MAPS_WORKER_URL || '').trim().replace(/\/$/, '');
const workerToken = () => (process.env.DEMO_MAPS_WORKER_TOKEN || '').trim();
const key = () => (process.env.TURNSTILE_SITE_KEY || '').trim();
const secret = () => (process.env.TURNSTILE_SECRET_KEY || '').trim();
const publicMessage = 'Демо временно недоступно. Попробуйте позже.';
const domains = new Set(['ru','kz','by','az','kg','uz','cz','eg','it','sa','com.cy','ae','cl','qa','om','bh','kw','iq']);
function safeUrl(v: unknown): string | null {
  try { if(typeof v !== 'string' || v.length > 1000) return null; const u = new URL(v); const p = u.pathname.split('/').filter(Boolean);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname.startsWith('2gis.') || !domains.has(u.hostname.slice(5)) || p.length !== 3 || p[1] !== 'search' || !/^[a-z0-9_-]+$/i.test(p[0]) || u.search || u.hash || !decodeURIComponent(p[2]).trim() || decodeURIComponent(p[2]).length > 80) return null;
    return u.toString();
  } catch { return null; }
}
function safeResultUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try { const u = new URL(value); const domain = u.hostname.startsWith('2gis.') ? u.hostname.slice(5) : '';
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && (domains.has(domain) || domain === 'com') && /^\/(?:[^/]+\/)?firm\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname) ? u.toString() : null;
  } catch { return null; }
}

function safeYandexUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === 'yandex.ru' && !u.username && !u.password && !u.port && (u.pathname === '/maps' || u.pathname.startsWith('/maps/')) ? u.toString() : null; } catch { return null; }
}
async function getRow(userId: string) {
  const r = await sb().from('cabinet_demo_usage').select('*').eq('user_id', userId).maybeSingle();
  if (r.error) throw r.error; return r.data;
}
async function release(userId: string, runId: string) {
  const r = await sb().from('cabinet_demo_usage').delete().eq('user_id', userId).eq('run_id', runId).eq('state','running');
  if (r.error) throw r.error;
}
function sign(data: object) { const p=Buffer.from(JSON.stringify(data)).toString('base64url'); return p+'.'+crypto.createHmac('sha256',config.sessionSecret).update('cabinet-demo:'+p).digest('base64url'); }
function verify(s: unknown, uid: string): any {
  if(typeof s!=='string'||s.length>4096)return null; const [p,sig,...tail]=s.split('.'); if(!p||!sig||tail.length)return null;
  const a=Buffer.from(sig), b=Buffer.from(crypto.createHmac('sha256',config.sessionSecret).update('cabinet-demo:'+p).digest('base64url'));
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return null;
  try {const d=JSON.parse(Buffer.from(p,'base64url').toString());return d.userId===uid && Date.now()-d.at<365*24*60*60_000 ? d : null;}catch{return null;}
}
async function turnstile(token: unknown): Promise<boolean> {
  if(typeof token!=='string'||token.length>2048||!token)return false;
  const body=new URLSearchParams({secret:secret(),response:token});
  const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body,signal:AbortSignal.timeout(8000)});
  const j:any=await r.json();
  return j.success===true && j.action==='demo_maps' && ['fracs.pro','www.fracs.pro'].includes(j.hostname);
}
const enabledFor = (user: any) => process.env.DEMO_MAPS_ENABLED === 'true' || (process.env.DEMO_MAPS_ADMIN_TEST === 'true' && isAdminTg(user.tgId));
cabinetDemo.use(requireAuth);
cabinetDemo.get('/',h(async(req:any,res:any)=>{
  res.set('Cache-Control','no-store');
  if(!enabledFor(req.user)) return res.json({enabled:false});
  if(!useSupabase) return res.status(503).json({message:publicMessage});
  const row=await getRow(req.user.id);
  return res.json({enabled:true, siteKey:key()||null, state:row?.state||'available', ticket:row?.state==='running'?row.ticket:null, result:row?.state==='completed'?row.result:null});
}));
cabinetDemo.post('/start',h(async(req:any,res:any)=>{
  if(!enabledFor(req.user)) return res.status(404).json({message:publicMessage});
  if(!useSupabase||!key()||!secret()||!workerUrl()||!workerToken()) return res.status(503).json({message:publicMessage});
  if(!await rateLimit(`cabinet-demo:${req.user.id}`,8,60*60_000,true))return res.status(429).json({message:'Слишком много попыток. Повторите позже.'});
  const current=await getRow(req.user.id);
  if(current?.state==='completed') return res.status(409).json({message:'Вы уже использовали демозапуск.'});
  if(current?.state==='running' && current.ticket) return res.status(409).json({message:'Поиск уже запущен. Обновите страницу для получения результата.'});
  const urls=Array.isArray(req.body?.urls)?req.body.urls.map(safeUrl):[];
  if(!urls.length||urls.length>3||urls.some((u:any)=>!u)||new Set(urls).size!==urls.length) return res.status(400).json({message:'Выберите от одного до трёх городов и укажите нишу.'});
  if(!(await turnstile(req.body?.token).catch(()=>false)))return res.status(403).json({message:'Проверка не пройдена. Попробуйте ещё раз.'});
  const run=crypto.randomUUID(), uid=req.user.id;
  const reservation=await sb().rpc('reserve_cabinet_demo',{p_user:uid,p_run:run});
  if(reservation.error)throw reservation.error;
  if(!reservation.data){const row=await getRow(uid);return res.status(409).json({message:row?.state==='completed'?'Вы уже использовали демозапуск.':'Поиск уже запущен. Обновите страницу.'});}
  try {
    const f=req.body?.filters||{};
    const range=(v:any,max:number)=>Math.max(0,Math.min(max,Number(v)||0));
    const wr=await fetch(`${workerUrl()}/api/internal/trial/jobs`,{method:'POST',headers:{Authorization:`Bearer ${workerToken()}`,'Content-Type':'application/json'},body:JSON.stringify({urls,max_records:50,auto_yandex:true,clean:true,filters:{require_no_website:f.require_no_website!==false,require_phone:f.require_phone===true,require_telegram:f.require_telegram===true,require_social:f.require_social===true,require_email:f.require_email===true,dedup_franchises:f.dedup_franchises===true,dedup_across_niches:true,min_rating:range(f.min_rating,5),min_reviews:range(f.min_reviews,100000)},advanced:{disable_images:true,memory_limit:128,skip_404_response:true,delay_between_clicks:0}}),signal:AbortSignal.timeout(90000)});
    const w:any=await wr.json().catch(()=>({})); if(!wr.ok||typeof w.jobId!=='string') {await release(uid,run);return res.status(wr.status===409?409:502).json({message:wr.status===409?'Парсер занят, попробуйте немного позже.':publicMessage});}
    const ticket=sign({userId:uid,runId:run,jobId:w.jobId,at:Date.now()});
    const saved=await sb().from('cabinet_demo_usage').update({ticket}).eq('user_id',uid).eq('run_id',run).eq('state','running').select('run_id');
    if(saved.error || !saved.data?.length) throw saved.error||new Error('reservation lost');
    return res.json({status:'running',ticket});
  } catch(e) {console.error('[cabinet demo start]',e); await release(uid,run).catch(()=>{}); return res.status(502).json({message:publicMessage});}
}));
cabinetDemo.post('/status',h(async(req:any,res:any)=>{
  if(!enabledFor(req.user)) return res.status(404).json({message:publicMessage});
  if(!useSupabase||!workerUrl()||!workerToken())return res.status(503).json({message:publicMessage});
  const t=verify(req.body?.ticket,req.user.id); if(!t)return res.status(400).json({message:'Задание устарело. Запустите поиск заново.'});
  const row=await getRow(req.user.id); if(!row||row.run_id!==t.runId)return res.status(409).json({message:'Задание устарело.'});
  if(row.state==='completed')return res.json({status:'done',result:row.result});
  try {
    const wr=await fetch(`${workerUrl()}/api/internal/trial/jobs/${encodeURIComponent(t.jobId)}`,{headers:{Authorization:`Bearer ${workerToken()}`},signal:AbortSignal.timeout(10000)});
    if(wr.status===404){await release(req.user.id,t.runId);return res.json({status:'error',message:'Задание потеряно после перезапуска сервера. Попытка сохранена.'});}
    if(!wr.ok)throw new Error(`worker ${wr.status}`); const w:any=await wr.json();
    if(w.status==='running')return res.json({status:'running',count:Math.min(15,Number(w.count)||0)});
    if(w.status!=='done'||!Array.isArray(w.records)) {await release(req.user.id,t.runId);return res.json({status:'error',message:'Поиск не завершился. Попытка сохранена.'});}
    const result=w.records.slice(0,15).map((r:any)=>({name:cleanText(r.name,200)||'Без названия',address:cleanText([r.address,r.district,r.city].filter(Boolean).join(', '),300),phone:cleanText(r.contacts?.phone||r.phone,80),rating:r.rating!==null&&r.rating!==undefined&&r.rating!==''&&Number.isFinite(Number(r.rating))?Number(r.rating):null,url:safeResultUrl(r.url),ymaps:safeYandexUrl(r.ymaps),ymaps_status:['matched','not_found','mismatch'].includes(r.ymaps_status)?r.ymaps_status:null}));
    if(!result.length){await release(req.user.id,t.runId);return res.json({status:'empty',message:'Организации по заданным условиям не найдены. Попробуйте другую нишу, город или ослабьте фильтры. Попытка сохранена.'});}
    const saved=await sb().from('cabinet_demo_usage').update({state:'completed',result,ticket:null,updated_at:new Date().toISOString()}).eq('user_id',req.user.id).eq('run_id',t.runId).eq('state','running').select('result');
    if(saved.error)throw saved.error; if(saved.data?.length)return res.json({status:'done',result:saved.data[0].result});
    const current=await getRow(req.user.id); if(current?.run_id===t.runId&&current.state==='completed')return res.json({status:'done',result:current.result});
    return res.status(409).json({message:'Задание устарело.'});
  }catch(e){console.error('[cabinet demo status]',e);return res.status(502).json({message:'Не удалось проверить состояние. Попробуйте ещё раз.'});}
}));
