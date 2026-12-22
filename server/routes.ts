import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { config, loadTokenPacks } from './config.ts';
import {
  sb, useSupabase, claimTrial, countSearchesSince, getActiveFeatures, getEducation, getPlans, getSearch, getTraining, hasUsedTrial, insertSearch, isSubscribed, listSearches, newId, ping, rateLimit, recentSearches, validatePromoCode,
  type SearchRecord, type User,
} from './db.ts';
import { authRouter, requireAuth } from './auth.ts';
import { notify, checkChannelSubs, getBotUsername } from './bot.ts';
import { parseCooldownMessage } from './parseCooldown.ts';
import { findCity, searchCities } from './cities.ts';
import { getRows, headRows, searchMaps, searchTg, summarize } from './providers.ts';
import type { MapsRow, TgRow } from './providers.ts';
import { createPayment, handleCryptoBotWebhook, handleXRocketWebhook, type PaymentMethod } from './payments.ts';
import { cronHandler } from './cron.ts';
import { rouletteState, spinRoulette, RouletteCooldownError } from './roulette.ts';
import { cleanText, norm } from './util.ts';
import { listTasksForUser, saveTaskSubmission, claimParseSlot, finishParseSlot } from './db.ts';
import { drainTaskNotifications } from './tasks.ts';
import { hasPotokAccess } from './db.ts';
import { POTOK_LESSONS } from './potokCourse.ts';
import { cabinetDemo } from './cabinetDemo.ts';
import { loadMarketCatalog } from './marketCatalog.ts';
import { createBetaKey, hashBetaKey } from './marketGateway.ts';
import { isMarketTopupAmount } from './marketBilling.ts';
import { ArchiveError, collectStaticArchive, inspectStaticArchive, MAX_ARCHIVE_BYTES } from './publicationArchive.ts';
import { reviewStaticSiteWithFracsAi } from './publicationAi.ts';

const api = Router();

const h = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
  try { await fn(req, res, next); } catch (e) { next(e); }
};

const requirePrivatePreviewOwner: RequestHandler = (req, res, next) => {
  if (!req.user || req.user.tgId !== config.adminTgId) return res.status(403).json({ error: 'forbidden' });
  next();
};

const publicationEnabled = () => true;
const marketFinanceReady = () => Boolean(config.supabaseUrl && config.supabaseKey);
const contentTypeForSitePath = (path:string) => { const ext=path.toLowerCase().split('.').pop()||''; return ({html:'text/html; charset=utf-8',htm:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',json:'application/json; charset=utf-8',txt:'text/plain; charset=utf-8',md:'text/markdown; charset=utf-8',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',ico:'image/x-icon',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',webmanifest:'application/manifest+json',map:'application/json'} as Record<string,string>)[ext] || 'application/octet-stream'; };
const blockedSiteSlugs = new Set(['www','api','app','admin','mail','smtp','imap','pop','ftp','cdn','static','assets','support','help','ns1','ns2','autodiscover','webmail']);
api.post('/publication/archive-check', requireAuth, requirePrivatePreviewOwner, h(async (req, res) => {
  if (!(await rateLimit(`publication-check:${req.user!.id}`, 20, 60*60_000, true))) return void res.status(429).json({message:'Слишком много проверок. Попробуйте позже.'});
  const raw = req.body?.archive;
  if (typeof raw !== 'string' || raw.length > Math.ceil(MAX_ARCHIVE_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) return void res.status(400).json({message:'Выберите ZIP размером до 2 МБ.'});
  const data = Buffer.from(raw, 'base64');
  try { const report = await inspectStaticArchive(data); res.json({ok:true, ...report}); }
  catch (e) { if (e instanceof ArchiveError) return void res.status(400).json({message:e.message}); throw e; }
}));
api.get('/publication/status', requireAuth, requirePrivatePreviewOwner, h(async (req, res) => {
  const freeUltra = req.user!.planId === 'ultra' && isSubscribed(req.user!);
  if (!publicationEnabled()) return void res.json({ enabled:false, freeUltra, credits:0, sites:[] });
  const [credits, sites] = await Promise.all([
    sb().from('publication_credits').select('id', {count:'exact',head:true}).eq('user_id',req.user!.id).is('consumed_at',null),
    sb().from('published_sites').select('slug,expires_at').eq('user_id',req.user!.id).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(100),
  ]);
  if (credits.error || sites.error) throw new Error('publication status unavailable');
  res.json({ enabled:true, freeUltra, credits:credits.count ?? 0, sites:(sites.data ?? []).map((s:any)=>({slug:s.slug,expiresAt:s.expires_at})) });
}));
api.post('/publication/sites', requireAuth, requirePrivatePreviewOwner, h(async (req, res) => {
  if (!publicationEnabled()) return void res.status(503).json({error:'unavailable',message:'Публикация пока недоступна.'});
  const slug = typeof req.body?.slug === 'string' ? req.body.slug.trim().toLowerCase() : '';
  const raw = req.body?.archive;
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) || blockedSiteSlugs.has(slug)) return void res.status(400).json({error:'invalid_slug',message:'Введите 3–48 латинских букв, цифр или дефисов.'});
  if (typeof raw !== 'string' || raw.length > Math.ceil(MAX_ARCHIVE_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) return void res.status(400).json({error:'invalid_archive',message:'Выберите ZIP размером до 2 МБ.'});
  if (!(await rateLimit(`publication:${req.user!.id}`,20,86400_000,true))) return void res.status(429).json({error:'rate_limited',message:'Достигнут суточный лимит публикаций.'});
  const archive = Buffer.from(raw, 'base64');
  let collected;
  try { collected = await collectStaticArchive(archive); }
  catch (e) { if (e instanceof ArchiveError) return void res.status(400).json({error:'invalid_archive',message:e.message}); throw e; }
  const files = collected.files.map(file => ({path:file.path, contentBase64:file.content.toString('base64'), contentType: contentTypeForSitePath(file.path)}));
  const index = collected.files.find(file => file.path.toLowerCase() === 'index.html');
  if (!index) return void res.status(400).json({error:'invalid_archive',message:'В архиве нужен index.html.'});
  const result = await sb().rpc('fracs_publish_site_30d',{p_user_id:req.user!.id,p_slug:slug,p_html:index.content.toString('utf8'),p_files:files});
  if (result.error) {
    // Never expose a raw server stack to the cabinet, but keep the real RPC
    // reason in Vercel logs so a schema/data problem can be fixed precisely.
    console.error('[publication] publish RPC failed', {
      code: result.error.code,
      message: result.error.message,
      details: result.error.details,
      hint: result.error.hint,
    });
    const rpcMessage = String(result.error.message || '');
    if (/invalid slug/i.test(rpcMessage)) return void res.status(400).json({error:'invalid_slug',message:'Введите корректное имя сайта.'});
    if (/invalid html|invalid site files?|invalid site file/i.test(rpcMessage)) return void res.status(400).json({error:'invalid_archive',message:'Архив не прошёл проверку содержимого.'});
    if (/duplicate key|unique constraint|slug/i.test(rpcMessage) && result.error.code === '23505') return void res.status(409).json({error:'slug_taken',message:'Этот адрес уже занят. Выберите другое имя.'});
    return void res.status(503).json({error:'publication_unavailable',message:'Не удалось завершить публикацию. Попробуйте ещё раз.'});
  }
  const data = result.data;
  if (data?.status === 'payment_required') return void res.status(402).json({error:'payment_required',message:'Для публикации нужна оплата или активный Ultra.'});
  if (data?.status === 'slug_taken') return void res.status(409).json({error:'slug_taken',message:'Этот адрес уже занят. Выберите другое имя.'});
  if (data?.status !== 'published' || typeof data?.expires_at !== 'string') throw new Error('invalid publication result');
  res.json({ok:true, url:`https://${slug}.fracs.pro/`, expiresAt:data.expires_at, files:collected.report.files});
}));

api.get('/market/account', requireAuth, requirePrivatePreviewOwner, h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.json({enabled:false,balanceKopecks:0,history:[]});
  const [wallet,ledger]=await Promise.all([
    sb().from('market_wallets').select('balance_kopecks').eq('user_id',req.user!.id).maybeSingle(),
    sb().from('market_ledger').select('id,amount_kopecks,kind,created_at').eq('user_id',req.user!.id).order('created_at',{ascending:false}).limit(50),
  ]);
  if(wallet.error||ledger.error) throw new Error('market account unavailable');
  res.json({enabled:true,balanceKopecks:wallet.data?.balance_kopecks||0,history:(ledger.data||[]).map((row:any)=>({id:row.id,amountKopecks:row.amount_kopecks,kind:row.kind,createdAt:row.created_at}))});
}));
api.post('/market/manual-topups', requireAuth, requirePrivatePreviewOwner, h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({error:'unavailable',message:'Пополнение API ещё не подключено.'});
  const amount=req.body?.amountKopecks;
  if (!isMarketTopupAmount(amount)) return void res.status(400).json({error:'bad_amount',message:'Сумма от 300 до 1 000 000 ₽.'});
  const payment=await createPayment(req.user!,Math.round(Number(amount)/100),'market',req.body?.method as PaymentMethod);
  res.json(payment);
}));
api.post('/market/manual-topups/:id/confirm', requireAuth, requirePrivatePreviewOwner, h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({error:'unavailable',message:'Пополнение API ещё не подключено.'});
  const paymentId=String(req.params.id||'');
  const payment=await sb().from('payments').select('id,user_id,amount_rub,status,purpose').eq('id',paymentId).eq('user_id',req.user!.id).maybeSingle();
  if(payment.error||!payment.data) return void res.status(404).json({error:'not_found',message:'Платёж не найден.'});
  if(payment.data.status!=='paid') return void res.status(409).json({error:'not_paid',message:'Платёж ещё не подтверждён.'});
  const amount=Number(payment.data.amount_rub)*100;
  const {data,error}=await sb().from('market_wallets').upsert({user_id:req.user!.id,balance_kopecks:amount},{onConflict:'user_id',ignoreDuplicates:false}).select().maybeSingle();
  if(error) throw error;
  await sb().from('market_ledger').insert({user_id:req.user!.id,amount_kopecks:amount,kind:'topup',payment_id:paymentId});
  res.json({ok:true,balanceKopecks:data?.balance_kopecks||amount});
}));
export default api;
