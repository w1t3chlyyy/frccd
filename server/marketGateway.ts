import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { canAccessNewFeatures, config } from './config.ts';
import { sb, useSupabase, getUser, rateLimit } from './db.ts';
import { loadMarketCatalog, loadMarketRates, type MarketModel } from './marketCatalog.ts';
import { estimateRetailMicrorub } from './marketEstimate.ts';
import { hasUnifiedApiReservation, reserveUnifiedApiUsage, settleUnifiedApiUsage } from './wallet.ts';

export const createBetaKey = () => 'fracs_live_' + crypto.randomBytes(32).toString('base64url');
export const hashBetaKey = (raw:string) => crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
export function parseBetaKey(header:string|undefined):string|null {
  const m=/^Bearer (fracs_live_[A-Za-z0-9_-]{43})$/.exec(header||'');
  return m?.[1] ?? null;
}
export function deterministicRefundId(reservationId: string): string {
  const h = crypto.createHash('sha256').update(`market-refund:${reservationId}`, 'utf8').digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
export function betaRequestError(body:any, models:MarketModel[]):string|null {
  if(!body || typeof body!=='object' || Array.isArray(body)) return 'Некорректное тело запроса.';
  if(typeof body.model!=='string' || !models.some(m=>m.id===body.model)) return 'Модель недоступна.';
  if(!Array.isArray(body.messages)||body.messages.length<1||body.messages.length>20) return 'Нужно от 1 до 20 сообщений.';
  if(body.stream!==undefined && typeof body.stream!=='boolean') return 'Некорректный параметр stream.';
  if((body.n!==undefined && body.n!==1) || (body.best_of!==undefined && body.best_of!==1)) return 'Доступен один ответ за запрос.';
  if(body.max_output_tokens!==undefined) return 'Параметр max_output_tokens не поддерживается в этом методе.';
  const max=body.max_tokens ?? body.max_completion_tokens ?? 4096;
  if(!Number.isSafeInteger(max)||max<1||max>16384 || (body.max_tokens!==undefined && body.max_completion_tokens!==undefined)) return 'Некорректный лимит ответа.';
  let size=0;try{size=Buffer.byteLength(JSON.stringify(body),'utf8')}catch{return 'Некорректное тело запроса.'}
  if(size>100_000) return 'Размер запроса должен быть меньше 100 КБ.';
  return null;
}
type Identity={userId:string;keyId:string};
type ResultStatus='completed'|'failed'|'interrupted';
type GatewayDeps={
  authorize:(hash:string)=>Promise<Identity|null>;models:()=>Promise<MarketModel[]>;
  allowed:(userId:string)=>Promise<boolean>;begin:(id:Identity,model:string)=>Promise<string>;
  finish:(runId:string,status:ResultStatus,usage:any)=>Promise<void>;
  reserve?:(id:Identity,runId:string,model:string,body:any)=>Promise<{ok:boolean;reservationId:string}>;
  settle?:(reservationId:string,runId:string,status:ResultStatus,usage:any)=>Promise<void>;
  baseUrl:string;upstreamKey:string;upstreamFetch:typeof fetch;
};
function wrap(fn:(req:Request,res:Response,next:NextFunction)=>Promise<void>) { return (req:Request,res:Response,next:NextFunction)=>{void fn(req,res,next).catch(next)}; }
const authError=(res:Response)=>res.status(401).json({error:{message:'Неверный или отключённый ключ API.',type:'authentication_error',code:'invalid_api_key'}});
function parseSseUsageLine(line: string): any | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return null;
  const raw = trimmed.slice(5).trim();
  if (!raw || raw === '[DONE]') return null;
  try {
    const p = JSON.parse(raw);
    return p?.usage ?? null;
  } catch {
    return null;
  }
}
export function createPrivateGateway(d:GatewayDeps) {
 const router=Router();
 const identity=async(req:Request,res:Response):Promise<Identity|null>=>{const key=parseBetaKey(req.get('authorization'));if(!key){authError(res);return null}const id=await d.authorize(hashBetaKey(key));if(!id){authError(res);return null}return id};
 router.get('/models',wrap(async(req,res)=>{if(!await identity(req,res))return;const models=await d.models();res.json({object:'list',data:models.map(m=>({id:m.id,object:'model',owned_by:'fracs'}))})}));
 router.post('/chat/completions',wrap(async(req,res)=>{
   const id=await identity(req,res);if(!id)return;
   const models=await d.models(), body=req.body;const invalid=betaRequestError(body,models);
   if(invalid){res.status(400).json({error:{message:invalid,type:'invalid_request_error'}});return}
   if(!d.upstreamKey){res.status(503).json({error:{message:'API временно недоступен.',type:'server_error'}});return}
   if(!await d.allowed(id.userId)){res.status(429).json({error:{message:'Превышен лимит запросов. Повторите позже.',type:'rate_limit_error'}});return}
   const run=await d.begin(id,body.model);let done=false;let usage:any=null;let reservationId:string|null=null;
   const finish=async(s:ResultStatus)=>{if(done)return;done=true;try{await d.finish(run,s,usage)}catch{console.error('[market gateway] unable to finalize run')}finally{if(reservationId&&d.settle){try{await d.settle(reservationId,run,s,usage)}catch{console.error('[market gateway] unable to settle usage')}}}};
   if(d.reserve){
     try{const reserved=await d.reserve(id,run,body.model,body);if(!reserved.ok){await finish('failed');res.status(402).json({error:{message:'Недостаточно средств на основном балансе.',type:'insufficient_balance',code:'insufficient_balance'}});return}reservationId=reserved.reservationId}
     catch{await finish('failed');res.status(503).json({error:{message:'Биллинг API временно недоступен. Запрос не отправлен.',type:'billing_unavailable'}});return}
   }
   const abort=new AbortController();const timer=setTimeout(()=>abort.abort(),250_000);
   res.on('close',()=>{if(!res.writableFinished)abort.abort()});
   try{
     const forwarded: Record<string, any> = {...body};
     if(body.max_completion_tokens!==undefined) forwarded.max_completion_tokens=Math.min(body.max_completion_tokens,4096);
     else forwarded.max_tokens=Math.min(body.max_tokens??4096,4096);
     if(body.stream===true && !forwarded.stream_options){
       forwarded.stream_options={include_usage:true};
     }
     res.set('X-Fracs-Max-Output-Tokens','4096');
     const up=await d.upstreamFetch(d.baseUrl+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${d.upstreamKey}`},body:JSON.stringify(forwarded),signal:abort.signal});
     if(!up.ok){await finish('failed');res.status(up.status===429?429:up.status===400?400:502).json({error:{message:'Не удалось выполнить запрос к модели.',type:'upstream_error'}});return}
     const type=(up.headers.get('content-type')||'').toLowerCase();
     if(body.stream===true){
       if(!type.includes('text/event-stream')||!up.body){await finish('failed');res.status(502).json({error:{message:'Потоковый ответ недоступен.',type:'upstream_error'}});return}
       res.status(200).set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});res.flushHeaders();
       const reader=up.body.getReader(),decoder=new TextDecoder();let buf='';
       for(;;){const {done:ended,value}=await reader.read();if(ended)break;if(abort.signal.aborted)throw new Error('client disconnected');res.write(Buffer.from(value));buf+=decoder.decode(value,{stream:true});let i=buf.indexOf('\n');while(i>=0){const found=parseSseUsageLine(buf.slice(0,i));if(found)usage=found;buf=buf.slice(i+1);i=buf.indexOf('\n')}if(buf.length>131072)buf='';}
       buf+=decoder.decode();
       if(buf.trim()){for(const line of buf.split('\n')){const found=parseSseUsageLine(line);if(found)usage=found;}}
       await finish('completed');res.end();return;
     }
     if(!type.includes('application/json')){await finish('failed');res.status(502).json({error:{message:'Получен неподдерживаемый ответ.',type:'upstream_error'}});return}
     const payload:any=await up.json();usage=payload?.usage??null;await finish('completed');res.status(200).json(payload);
   }catch{await finish(abort.signal.aborted?'interrupted':'failed');if(!res.headersSent)res.status(502).json({error:{message:'Запрос не выполнен. Повторите позже.',type:'upstream_error'}});else res.end()}
   finally{clearTimeout(timer)}
 }));
 return router;
}
function safeTokens(value:any):number|null {return Number.isSafeInteger(value)&&value>=0&&value<=100_000_000?value:null}
function clampOutput(value:any):number {return Number.isSafeInteger(value)&&value>=1?Math.min(value,4096):4096}
function estimatePromptTokens(body:any):number {const bytes=Buffer.byteLength(JSON.stringify(body.messages),'utf8');return Math.min(100_000_000,Math.max(1,Math.ceil(bytes/2)))}
export function microrubToKopecks(value:number|null):number {
  if(value===null||!Number.isSafeInteger(value)||value<0)throw new Error('usage estimate unavailable');
  return value===0?0:Math.ceil(value/10_000);
}
export const privateGateway = createPrivateGateway({
 baseUrl:config.rusapixUrl, upstreamKey:config.rusapixApiKey,upstreamFetch:fetch, models:loadMarketCatalog,
 authorize:async(hash)=>{
   if(!useSupabase)return null;
   const r=await sb().from('market_api_keys').select('id,user_id').eq('key_hash',hash).is('revoked_at',null).maybeSingle();
   if(r.error)throw new Error('key lookup unavailable');
   if(!r.data)return null;
   const u=await getUser(r.data.user_id);
   return u?{userId:r.data.user_id,keyId:r.data.id}:null;
 },
 allowed:async(uid)=>await rateLimit(`market-api-minute:${uid}`,30,60_000,true)&&await rateLimit(`market-api-day:${uid}`,500,86400_000,true),
 begin:async(id,model)=>{
   const rates=await loadMarketRates(model);
   const r=await sb().from('market_test_runs').insert({user_id:id.userId,api_key_id:id.keyId,model,input_rate_microrub:rates?.inputMicrorubPerMillion??null,output_rate_microrub:rates?.outputMicrorubPerMillion??null}).select('id').single();
   if(r.error||!r.data)throw new Error('run tracking unavailable');
   return r.data.id;
 },
 finish:async(id,status,usage)=>{
  const run=await sb().from('market_test_runs').select('input_rate_microrub,output_rate_microrub').eq('id',id).single();
  if(run.error || !run.data)throw new Error('run tracking unavailable');
  const a=run.data.input_rate_microrub,b=run.data.output_rate_microrub;
  const rates=Number.isSafeInteger(a)&&Number.isSafeInteger(b)?{inputMicrorubPerMillion:a,outputMicrorubPerMillion:b}:null;
  const estimate=status==='completed'?estimateRetailMicrorub(usage,rates):null;
  const r=await sb().from('market_test_runs').update({status,input_tokens:safeTokens(usage?.prompt_tokens??usage?.input_tokens),output_tokens:safeTokens(usage?.completion_tokens??usage?.output_tokens),estimated_retail_microrub:estimate,finished_at:new Date().toISOString()}).eq('id',id);
  if(r.error)throw new Error('run tracking unavailable');
 },
 reserve:async(id,runId,model,body)=>{
  const rates=await loadMarketRates(model);if(!rates)throw new Error('billing rates unavailable');
  const estMicro=estimateRetailMicrorub({prompt_tokens:estimatePromptTokens(body),completion_tokens:clampOutput(body.max_completion_tokens??body.max_tokens)},rates);
  const reserveKopecks=Math.max(1,microrubToKopecks(estMicro));
  const reservationId=crypto.randomUUID();
  const user=await getUser(id.userId);
  if(canAccessNewFeatures(user)){
   const res=await reserveUnifiedApiUsage(id.userId,reservationId,runId,model,reserveKopecks);
   return {ok:res.ok,reservationId};
  }
  const r=await sb().rpc('fracs_market_reserve_usage',{p_reservation_id:reservationId,p_user_id:id.userId,p_run_id:runId,p_amount_kopecks:reserveKopecks});
  if(r.error)throw new Error('usage reservation unavailable');
  return {ok:r.data?.ok===true,reservationId};
 },
 settle:async(reservationId,runId,status,usage)=>{
  const isUnified=await hasUnifiedApiReservation(reservationId);
  if(isUnified){
   let actual=0;
   if(status==='completed'){
    const run=await sb().from('market_test_runs').select('input_rate_microrub,output_rate_microrub').eq('id',runId).single();
    if(!run.error && run.data){
     const a=run.data.input_rate_microrub,b=run.data.output_rate_microrub;
     const rates=Number.isSafeInteger(a)&&Number.isSafeInteger(b)?{inputMicrorubPerMillion:a,outputMicrorubPerMillion:b}:null;
     const estimate=estimateRetailMicrorub(usage,rates);
     if(estimate!==null) actual=microrubToKopecks(estimate);
    }
   }
   const settled=await settleUnifiedApiUsage(reservationId,actual);
   await sb().from('market_test_runs').update({charged_kopecks:settled.chargedKopecks}).eq('id',runId);
   return;
  }
  const row=await sb().from('market_usage_reservations').select('reserved_kopecks').eq('id',reservationId).single();
  if(row.error||!row.data)throw new Error('usage reservation lookup unavailable');
  let actual=0;
  if(status==='completed'){
   const run=await sb().from('market_test_runs').select('input_rate_microrub,output_rate_microrub').eq('id',runId).single();
   if(run.error||!run.data)throw new Error('run tracking unavailable');
   const a=run.data.input_rate_microrub,b=run.data.output_rate_microrub;
   const rates=Number.isSafeInteger(a)&&Number.isSafeInteger(b)?{inputMicrorubPerMillion:a,outputMicrorubPerMillion:b}:null;
   const estimate=estimateRetailMicrorub(usage,rates);
   actual=estimate===null?row.data.reserved_kopecks:microrubToKopecks(estimate);
   actual=Math.min(actual,row.data.reserved_kopecks);
  }
  const r=await sb().rpc('fracs_market_settle_usage',{p_reservation_id:reservationId,p_actual_kopecks:actual,p_refund_request_id:deterministicRefundId(reservationId)});
  if(r.error)throw new Error('usage settlement unavailable');
  // Persist charged_kopecks gracefully even if DB migration hasn't added the column yet.
  await sb().from('market_test_runs').update({charged_kopecks:actual}).eq('id',runId);
 },
});
