import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { canAccessNewFeatures, config, loadTokenPacks } from './config.ts';
import {
  sb, useSupabase, claimTrial, countSearchesSince, getActiveFeatures, getEducation, getPlans, getSearch, getTraining, hasUsedTrial, insertSearch, isSubscribed, listSearches, newId, ping, rateLimit, recentSearches, validatePromoCode,
  type SearchRecord, type User,
} from './db.ts';
import { authRouter, requireAuth } from './auth.ts';
import { notify, checkChannelSubs, getBotUsername, tg } from './bot.ts';
import { parseCooldownHours, parseCooldownMessage } from './parseCooldown.ts';
import {
  getTeamStatus,
  isBusinessOwner,
  joinTeamByCode,
  leaveTeam,
  regenerateTeamCode,
  removeTeamMember,
  resolveEffectiveSubscription,
  resolveEffectiveUser,
} from './team.ts';
import { findCity, searchCities } from './cities.ts';
import { getRows, headRows, searchMaps, searchTg, summarize } from './providers.ts';
import type { MapsRow, TgRow } from './providers.ts';
import { createPayment, handleCryptoBotWebhook, handleXRocketWebhook, payWithBalance, type PaymentMethod } from './payments.ts';
import {
  applyReferralCode,
  awardReferralCommission,
  createRequisitesRequest,
  creditWallet,
  debitWallet,
  getBonusQuotaToday,
  getLocalMarketAccount,
  getLocalPublicationCredits,
  getReferralStatus,
  getUnifiedApiStats,
  getWallet,
  isWalletTopupAmount,
  LIMIT_PACKS,
  PUBLICATION_PRICE_RUB,
  PUBLICATION_RENEW_PRICE_RUB,
  WALLET_TOPUP_MAX_RUB,
  WALLET_TOPUP_MIN_RUB,
} from './wallet.ts';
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
import { isMarketTopupAmount } from '../shared/marketTopup.ts';
import { marketFinanceReady } from './marketAdmin.ts';
import {reviewPublicationCode} from './publicationAi.ts';
import { preparePublication, decodeArchive } from './preparePublication.ts';
import { ArchiveError, MAX_ARCHIVE_BYTES } from './publicationArchive.ts';
import { getSiteReview, listSiteReviews } from './reviews.ts';

export const api = Router();

const h = (fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

const requireNewFeatures: RequestHandler = (req, res, next) => {
  if (!canAccessNewFeatures(req.user)) {
    return void res.status(403).json({ error: 'feature_unavailable', message: 'Эта функция пока доступна только администратору.' });
  }
  next();
};

/** Ограничивает число из пользовательского ввода диапазоном [min, max]; fallback d. */
const num = (v: unknown, min: number, max: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
/** Булев флаг только при строгом true — прочее (строка «true»/число) не проходит. */
const flag = (v: unknown) => v === true;

/** Белый список опций, которые пересылаем Chrome-worker'у: остальное из req.body
 *  игнорируем, чтобы клиент не мог протолкнуть произвольные поля/filters/advanced. */
function trialOptions(body: any) {
  const f = body?.filters || {}, a = body?.advanced || {};
  return {
    filters: {
      dedup_franchises: flag(f.dedup_franchises), dedup_across_niches: f.dedup_across_niches !== false,
      require_phone: flag(f.require_phone), require_telegram: flag(f.require_telegram ?? f.require_whatsapp),
      require_social: flag(f.require_social), require_email: flag(f.require_email),
      require_website: false, require_no_website: true,
      min_rating: num(f.min_rating, 0, 5, 0), min_reviews: num(f.min_reviews, 0, 100000, 0),
    },
    advanced: {
      disable_images: true, skip_404_response: a.skip_404_response !== false,
      delay_between_clicks: num(a.delay_between_clicks, 0, 5000, 0),
      columns_per_entity: num(a.columns_per_entity, 1, 5, 3),
    },
  };
}

api.use('/auth', authRouter);
api.use('/cabinet-demo', cabinetDemo);

api.get('/tasks', requireAuth, h(async (req, res) => {
  res.json({ items: await listTasksForUser(req.user!.id) });
}));
api.post('/tasks/:id/submissions', requireAuth, h(async (req, res) => {
  const id = req.params.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return void res.status(400).json({error:'bad_task'});
  if (!config.botToken || !config.adminTgId) return void res.status(503).json({error:'review_unavailable',message:'Проверка временно недоступна.'});
  if (!(await rateLimit(`task-submit:${req.user!.id}`,10,60*60_000,true))) return void res.status(429).json({error:'rate_limited',message:'Слишком много попыток. Попробуйте позже.'});
  const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim() : '';
  const raw = typeof req.body?.screenshot === 'string' ? req.body.screenshot : '';
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!caption || caption.length>1000 || !match || match[2].length > 2_800_000) return void res.status(400).json({error:'invalid_submission',message:'Нужны подпись и PNG, JPG или WebP до 2 МБ.'});
  const image = Buffer.from(match[2],'base64'); const mime = match[1];
  const valid = mime==='image/png' ? image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : mime==='image/jpeg' ? image[0]===0xff && image[1]===0xd8 && image[2]===0xff : image.subarray(0,4).toString()==='RIFF' && image.subarray(8,12).toString()==='WEBP';
  if (!valid || image.length>2*1024*1024) return void res.status(400).json({error:'invalid_image',message:'Неподдерживаемый или слишком большой файл.'});
  try { await saveTaskSubmission(req.user!.id,id,caption,image,mime); }
  catch (e:any) { if (String(e?.message).includes('already submitted')) return void res.status(409).json({error:'already_submitted',message:'Задание уже отправлено или одобрено.'}); throw e; }
  await drainTaskNotifications().catch(e => console.error('[tasks] send:',e));
  res.json({ok:true});
}));

// Static-only publication: ZIPs are structurally constrained and never execute on the API origin.
const publicationEnabled = () => process.env.FRACS_PUBLISH_ENABLED !== 'false';
const contentTypeForSitePath = (path:string) => { const ext=path.toLowerCase().split('.').pop()||''; return ({html:'text/html; charset=utf-8',htm:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',json:'application/json; charset=utf-8',txt:'text/plain; charset=utf-8',md:'text/markdown; charset=utf-8',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',ico:'image/x-icon',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',webmanifest:'application/manifest+json',map:'application/json',avif:'image/avif',webm:'video/webm',mp4:'video/mp4',mp3:'audio/mpeg',wav:'audio/wav',xml:'application/xml',wasm:'application/wasm'} as Record<string,string>)[ext] || 'application/octet-stream'; };
const blockedSiteSlugs = new Set(['www','api','app','admin','mail','smtp','imap','pop','ftp','cdn','static','assets','support','help','ns1','ns2','autodiscover','webmail']);
api.post('/publication/archive-check', requireAuth, h(async (req, res) => {
  if (!(await rateLimit(`publication-check:${req.user!.id}`, 20, 60*60_000, true))) return void res.status(429).json({message:'Слишком много проверок. Попробуйте позже.'});
  const raw = req.body?.archive;

  try {
    const {report} = await preparePublication(decodeArchive(raw,MAX_ARCHIVE_BYTES), {
      ai:req.body?.ai === true, entry:req.body.entry, repair:req.body.repair
    });
    res.json({ok:true, ...report});
  }
  catch (e) { if (e instanceof ArchiveError) return void res.status(400).json({message:e.message}); throw e; }
}));
api.get('/publication/status', requireAuth, h(async (req, res) => {
  const eff = await resolveEffectiveSubscription(req.user!);
  const freeUltra = (eff.planId === 'ultra' || eff.planId === 'business') && eff.active;
  if (!publicationEnabled() || !useSupabase) {
    const localCredits = canAccessNewFeatures(req.user) ? await getLocalPublicationCredits(req.user!.id) : 0;
    return void res.json({ enabled: false, freeUltra, credits: localCredits, sites: [] });
  }
  const [credits, sites] = await Promise.all([
    sb().from('publication_credits').select('id', {count:'exact',head:true}).eq('user_id',req.user!.id).is('consumed_at',null),
    sb().from('published_sites').select('slug,expires_at').eq('user_id',req.user!.id).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(100),
  ]);
  if (credits.error || sites.error) throw new Error('publication status unavailable');
  res.json({ enabled:true, aiAvailable:!!config.rusapixApiKey, freeUltra, credits:credits.count ?? 0, sites:(sites.data ?? []).map((s:any)=>({slug:s.slug,url:`https://${s.slug}.fracs.pro/`,expiresAt:s.expires_at})) });
}));
api.post('/publication/sites', requireAuth, h(async (req, res) => {
  if (!publicationEnabled() || !useSupabase) return void res.status(503).json({error:'unavailable',message:'Публикация временно недоступна.'});
  const slug = typeof req.body?.slug === 'string' ? req.body.slug.trim().toLowerCase() : '';
  const raw = req.body?.archive;
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) || blockedSiteSlugs.has(slug)) return void res.status(400).json({error:'invalid_slug',message:'Введите 3–48 латинских букв, цифр или дефисов.'});

  if (!(await rateLimit(`publication:${req.user!.id}`,20,86400_000,true))) return void res.status(429).json({error:'rate_limited',message:'Достигнут суточный лимит публикаций.'});

  let collected;
  try { collected = await preparePublication(decodeArchive(raw,MAX_ARCHIVE_BYTES), {entry:req.body.entry, repair:req.body.repair}); await reviewPublicationCode(collected.files); }
  catch (e) { if (e instanceof ArchiveError) return void res.status(400).json({error:'invalid_archive',message:e.message}); throw e; }
  const files = collected.files.map(file => ({path:file.path, contentBase64:file.content.toString('base64'), contentType: contentTypeForSitePath(file.path)}));
  const index = collected.files.find(file => file.path.toLowerCase() === 'index.html');
  if (!index) return void res.status(400).json({error:'invalid_archive',message:'В архиве нужен index.html.'});
  // Mirror the publish RPC constraints so a bad archive gets a precise message here.
  const emptyFile = files.find(file => file.contentBase64.length === 0);
  if (emptyFile) return void res.status(400).json({error:'invalid_archive',message:`Файл «${emptyFile.path}» пустой. Уберите пустые файлы из архива.`});
  const badFile = files.find(file => !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$/.test(file.path) || file.path.includes('..'));
  if (badFile) return void res.status(400).json({error:'invalid_archive',message:`Имя файла «${badFile.path}» содержит недопустимые символы. Допустимы латиница, цифры, точки, дефисы и слэши.`});
  if (Buffer.byteLength(JSON.stringify(files), 'utf8') > 11_500_000) return void res.status(400).json({error:'invalid_archive',message:'Суммарный размер файлов сайта слишком большой для публикации.'});
  let chargedFromBalance = false;
  let pubOrderId = '';
  let insertedCreditId: string | null = null;
  const eff = await resolveEffectiveSubscription(req.user!);
  const freeUltra = (eff.planId === 'ultra' || eff.planId === 'business') && eff.active;
  const showNew = canAccessNewFeatures(req.user);
  if (showNew && !freeUltra) {
    const cr = await sb().from('publication_credits').select('id', { count: 'exact', head: true }).eq('user_id', req.user!.id).is('consumed_at', null);
    if (cr.error) return void res.status(503).json({message:'Не удалось проверить доступные публикации.'});
    if ((cr.count ?? 0) === 0) {
      pubOrderId = newId();
      try {
        await debitWallet(req.user!.id, PUBLICATION_PRICE_RUB * 100, 'purchase_publication', `Публикация сайта ${slug}.fracs.pro (30 дн.)`, `pub-direct:${pubOrderId}`, slug);
      } catch (e: any) {
        return void res.status(e.status || 402).json({ error: e.code || 'insufficient_balance', message: e.message || 'Недостаточно средств на основном балансе.' });
      }
      const ins = await sb().from('publication_credits').insert({ id: pubOrderId, user_id: req.user!.id }).select('id').single();
      if (ins.error || !ins.data) {
        await creditWallet(req.user!.id, PUBLICATION_PRICE_RUB * 100, 'refund', `Возврат: публикация ${slug}.fracs.pro`, `pub-direct-ref:${pubOrderId}`, slug).catch(() => {});
        return void res.status(503).json({ error: 'publication_unavailable', message: 'Не удалось списать публикацию. Средства возвращены на баланс.' });
      }
      insertedCreditId = String(ins.data.id);
      chargedFromBalance = true;
    }
  }
  const rollbackDirectCharge = async () => {
    if (!chargedFromBalance) return;
    if (insertedCreditId) {
      // A concurrent successful publication may have used this credit.
      const removed = await sb().from('publication_credits').delete().eq('id', insertedCreditId)
        .eq('user_id',req.user!.id).is('consumed_at', null).select('id');
      if (removed.error) throw new Error('publication credit rollback unavailable');
      if (!removed.data?.length) return;
    }
    await creditWallet(req.user!.id, PUBLICATION_PRICE_RUB * 100, 'refund', `Возврат: публикация ${slug}.fracs.pro`, `pub-direct-ref:${pubOrderId}`, slug).catch(() => {});
  };
  const result = await sb().rpc('fracs_publish_site_30d',{p_user_id:req.user!.id,p_slug:slug,p_html:index.content.toString('utf8'),p_files:files});
  if (result.error) {
    await rollbackDirectCharge();
    console.error('[publication] publish RPC failed', { code: result.error.code, message: result.error.message, details: result.error.details, hint: result.error.hint });
    const rpcMessage = String(result.error.message || '');
    if (/invalid slug/i.test(rpcMessage)) return void res.status(400).json({error:'invalid_slug',message:'Введите корректное имя сайта.'});
    if (/invalid html|invalid site files?|invalid site file/i.test(rpcMessage)) return void res.status(400).json({error:'invalid_archive',message:'Архив не прошёл проверку содержимого.'});
    if (/duplicate key|unique constraint|slug/i.test(rpcMessage) && result.error.code === '23505') return void res.status(409).json({error:'slug_taken',message:'Этот адрес уже занят. Выберите другое имя.'});
    return void res.status(503).json({error:'publication_unavailable',message:'Не удалось завершить публикацию. Попробуйте ещё раз.'});
  }
  const data = result.data;
  if (data?.status === 'payment_required') { await rollbackDirectCharge(); return void res.status(402).json({error:'payment_required',message:'Недостаточно средств на основном балансе.'}); }
  if (data?.status === 'slug_taken') { await rollbackDirectCharge(); return void res.status(409).json({error:'slug_taken',message:'Этот адрес уже занят. Выберите другое имя.'}); }
  if (data?.status !== 'published' || typeof data?.expires_at !== 'string') { await rollbackDirectCharge(); throw new Error('invalid publication result'); }
  if (chargedFromBalance && pubOrderId) {
    await awardReferralCommission(req.user!.id, PUBLICATION_PRICE_RUB * 100, `Публикация сайта ${slug}.fracs.pro`, `pub:${pubOrderId}`).catch((e) => console.error('[ref] pub-direct:', e));
  }
  res.json({ok:true, slug, url:`https://${slug}.fracs.pro/`, expiresAt:data.expires_at, files:collected.report.files, chargedFromBalance});
}));

api.post('/publication/renew', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!publicationEnabled() || !useSupabase) return void res.status(503).json({ error: 'unavailable', message: 'Продление временно недоступно.' });
  const slug = typeof req.body?.slug === 'string' ? req.body.slug.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) return void res.status(400).json({ error: 'invalid_slug', message: 'Некорректный адрес сайта.' });
  if (!(await rateLimit(`pub-renew:${req.user!.id}`, 10, 10 * 60_000))) return void res.status(429).json({ error: 'rate_limited', message: 'Слишком часто. Подождите немного.' });
  const existing = await sb().from('published_sites').select('slug,expires_at').eq('slug', slug).eq('user_id', req.user!.id).maybeSingle();
  if (existing.error) throw new Error('publication lookup failed');
  if (!existing.data) return void res.status(404).json({ error: 'not_found', message: 'Сайт не найден.' });
  const orderId = newId();
  const amountKopecks = PUBLICATION_RENEW_PRICE_RUB * 100;
  const title = `Продление сайта ${slug}.fracs.pro (30 дн.)`;
  try {
    await debitWallet(req.user!.id, amountKopecks, 'purchase_publication', title, `pub-renew:${orderId}`, slug);
  } catch (e: any) {
    return void res.status(e.status || 402).json({ error: e.code || 'insufficient_balance', message: e.message || 'Недостаточно средств на основном балансе.' });
  }
  const baseMs = Math.max(Date.now(), Date.parse(String(existing.data.expires_at || '')) || Date.now());
  const nextExpires = new Date(baseMs + 30 * 86400_000).toISOString();
  const upd = await sb().from('published_sites').update({ expires_at: nextExpires }).eq('slug', slug).eq('user_id', req.user!.id);
  if (upd.error) {
    await creditWallet(req.user!.id, amountKopecks, 'refund', `Возврат: ${title}`, `pub-renew-ref:${orderId}`, slug).catch(() => {});
    return void res.status(503).json({ error: 'unavailable', message: 'Не удалось продлить сайт. Средства возвращены на баланс.' });
  }
  await awardReferralCommission(req.user!.id, amountKopecks, title, `pub-renew:${orderId}`).catch((e) => console.error('[ref] pub-renew:', e));
  res.json({ ok: true, slug, expiresAt: nextExpires, wallet: await getWallet(req.user!.id) });
}));

api.get('/market/account', requireAuth, h(async (req, res) => {
  const showNew = canAccessNewFeatures(req.user);
  const unifiedWallet = showNew ? await getWallet(req.user!.id) : null;
  if (showNew && unifiedWallet) {
    const apiStats = getUnifiedApiStats(unifiedWallet);
    let legacyMarketBalanceKopecks = 0;
    if (marketFinanceReady() && useSupabase) {
      const legacy = await sb().from('market_wallets').select('balance_kopecks').eq('user_id', req.user!.id).maybeSingle();
      legacyMarketBalanceKopecks = Math.max(0, Number(legacy.data?.balance_kopecks) || 0);
    } else {
      const local = await getLocalMarketAccount(req.user!.id);
      legacyMarketBalanceKopecks = Math.max(0, local.balanceKopecks);
    }
    return void res.json({
      enabled: true,
      unifiedMode: true,
      balanceKopecks: unifiedWallet.balanceKopecks,
      unifiedBalanceKopecks: unifiedWallet.balanceKopecks,
      legacyMarketBalanceKopecks,
      spentTodayKopecks: apiStats.spentTodayKopecks,
      spentTotalKopecks: apiStats.spentTotalKopecks,
      reservedPendingKopecks: 0,
      requestsTotal: apiStats.requestsTotal,
      history: apiStats.history,
    });
  }
  if (!marketFinanceReady() || !useSupabase) {
    return void res.json({ enabled: false, balanceKopecks: 0, history: [] });
  }
  const [wallet,ledger,reservations]=await Promise.all([
    sb().from('market_wallets').select('balance_kopecks').eq('user_id',req.user!.id).maybeSingle(),
    sb().from('market_ledger').select('id,amount_kopecks,kind,created_at').eq('user_id',req.user!.id).order('created_at',{ascending:false}).limit(50),
    sb().from('market_usage_reservations').select('reserved_kopecks,charged_kopecks,status,created_at').eq('user_id',req.user!.id).order('created_at',{ascending:false}).limit(1000),
  ]);
  if(wallet.error||ledger.error) throw new Error('market account unavailable');
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  let spentTodayKopecks = 0;
  let spentTotalKopecks = 0;
  let reservedPendingKopecks = 0;
  let requestsTotal = 0;
  if (!reservations.error && Array.isArray(reservations.data)) {
    for (const row of reservations.data as any[]) {
      if (row.status === 'settled') {
        const charged = Math.max(0, Number(row.charged_kopecks) || 0);
        spentTotalKopecks += charged;
        requestsTotal += 1;
        if (Date.parse(row.created_at) >= todayStart.getTime()) spentTodayKopecks += charged;
      } else if (row.status === 'pending') {
        reservedPendingKopecks += Math.max(0, Number(row.reserved_kopecks) || 0);
      }
    }
  } else {
    // Fallback calculation from ledger rows if reservations table is unavailable.
    for (const row of (ledger.data || []) as any[]) {
      if (row.kind === 'usage_debit' || row.kind === 'usage_refund') {
        const net = -Number(row.amount_kopecks || 0);
        spentTotalKopecks += net;
        if (Date.parse(row.created_at) >= todayStart.getTime()) spentTodayKopecks += net;
      }
    }
    spentTotalKopecks = Math.max(0, spentTotalKopecks);
    spentTodayKopecks = Math.max(0, spentTodayKopecks);
  }
  res.json({
    enabled:true,
    balanceKopecks:wallet.data?.balance_kopecks||0,
    spentTodayKopecks,
    spentTotalKopecks,
    reservedPendingKopecks,
    requestsTotal,
    history:(ledger.data||[]).map((row:any)=>({id:row.id,amountKopecks:row.amount_kopecks,kind:row.kind,createdAt:row.created_at})),
  });
}));
api.post('/market/manual-topups', requireAuth, h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({error:'unavailable',message:'Пополнение API ещё не подключено.'});
  const amount=req.body?.amountKopecks;
  if (!isMarketTopupAmount(amount)) return void res.status(400).json({error:'bad_amount',message:'Сумма от 300 до 1 000 000 ₽.'});
  if (!(await rateLimit(`market-manual:${req.user!.id}`,5,10*60_000,true))) return void res.status(429).json({error:'rate_limited',message:'Слишком много заявок. Повторите позже.'});
  const result=await sb().from('market_manual_topups').insert({user_id:req.user!.id,amount_kopecks:amount}).select('id').single();
  if(result.error||!result.data) throw new Error('manual topup unavailable');
  const id=result.data.id;
  if (config.adminTgId > 0) {
    try { await notify(config.adminTgId,`Заявка на пополнение API по реквизитам\nСумма: ${(amount/100).toLocaleString('ru-RU')} ₽\nКлиент: ${req.user!.username?'@'+req.user!.username:req.user!.firstName}\nКод перевода: ${id}\nПодтвердите только после сверки суммы и кода в переводе.`); }
    catch { console.error('[market] topup notification failed'); }
  }
  res.json({requestId:id,supportUsername:config.supportUsername || null});
}));

api.get('/market/keys', requireAuth, h(async (req, res) => {
  if (!useSupabase || !config.rusapixApiKey) return void res.json({available:false,keys:[],runs:[]});
  const [keys,runs,reservations]=await Promise.all([
    sb().from('market_api_keys').select('id,label,created_at').eq('user_id',req.user!.id).is('revoked_at',null).order('created_at',{ascending:false}).limit(20),
    sb().from('market_test_runs').select('id,model,status,input_tokens,output_tokens,estimated_retail_microrub,created_at').eq('user_id',req.user!.id).order('created_at',{ascending:false}).limit(20),
    sb().from('market_usage_reservations').select('run_id,charged_kopecks,reserved_kopecks,status').eq('user_id',req.user!.id).order('created_at',{ascending:false}).limit(100),
  ]);
  if(keys.error||runs.error) throw new Error('market key data unavailable');
  const chargeByRun = new Map<string, { charged_kopecks: number | null; reserved_kopecks: number | null; billing_status: string }>();
  if (!reservations.error && Array.isArray(reservations.data)) {
    for (const r of reservations.data as any[]) {
      if (r.run_id && !chargeByRun.has(r.run_id)) {
        chargeByRun.set(r.run_id, {
          charged_kopecks: r.charged_kopecks == null ? null : Number(r.charged_kopecks),
          reserved_kopecks: r.reserved_kopecks == null ? null : Number(r.reserved_kopecks),
          billing_status: String(r.status || ''),
        });
      }
    }
  }
  const enrichedRuns = (runs.data || []).map((run: any) => {
    const bill = chargeByRun.get(run.id);
    return {
      ...run,
      charged_kopecks: bill?.charged_kopecks ?? null,
      reserved_kopecks: bill?.reserved_kopecks ?? null,
      billing_status: bill?.billing_status ?? null,
    };
  });
  res.json({available:true,keys:keys.data||[],runs:enrichedRuns});
}));
api.post('/market/keys', requireAuth, h(async (req, res) => {
  if (!useSupabase || !config.rusapixApiKey) return void res.status(503).json({message:'API временно недоступен.'});
  if (!(await rateLimit(`market-key-create:${req.user!.id}`,10,86400_000,true))) return void res.status(429).json({message:'Слишком много новых ключей. Повторите позже.'});
  const key=createBetaKey();
  const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim().slice(0, 60) : 'Ключ API';
  const r=await sb().from('market_api_keys').insert({user_id:req.user!.id,key_hash:hashBetaKey(key),label}).select('id,label,created_at').single();
  if(r.error||!r.data) throw new Error('market key create unavailable');
  res.json({key,record:r.data});
}));
api.post('/market/keys/:id/rotate', requireAuth, h(async (req, res) => {
  if (!useSupabase || !config.rusapixApiKey) return void res.status(503).json({message:'API временно недоступен.'});
  const id=req.params.id;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return void res.status(400).json({message:'Некорректный ключ.'});
  if (!(await rateLimit(`market-key-rotate:${req.user!.id}`,10,86400_000,true))) return void res.status(429).json({message:'Слишком много перевыпусков ключей. Попробуйте позже.'});
  const key=createBetaKey();
  const created=await sb().from('market_api_keys').insert({user_id:req.user!.id,key_hash:hashBetaKey(key),label:'Ключ API'}).select('id,label,created_at').single();
  if(created.error||!created.data) throw new Error('market key rotate unavailable');
  const revoked=await sb().from('market_api_keys').update({revoked_at:new Date().toISOString()}).eq('id',id).eq('user_id',req.user!.id).is('revoked_at',null).select('id').maybeSingle();
  if(revoked.error||!revoked.data){
    await sb().from('market_api_keys').update({revoked_at:new Date().toISOString()}).eq('id',created.data.id).eq('user_id',req.user!.id).is('revoked_at',null);
    return void res.status(revoked.error?500:404).json({message:revoked.error?'Не удалось перевыпустить ключ.':'Ключ уже отключён.'});
  }
  res.json({key,record:created.data});
}));
api.post('/market/keys/:id/revoke', requireAuth, h(async (req, res) => {
  if (!useSupabase) return void res.status(503).json({message:'API временно недоступен.'});
  const id=req.params.id;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return void res.status(400).json({message:'Некорректный ключ.'});
  const r=await sb().from('market_api_keys').update({revoked_at:new Date().toISOString()}).eq('id',id).eq('user_id',req.user!.id).is('revoked_at',null);
  if(r.error) throw new Error('market key revoke unavailable');
  res.json({ok:true});
}));

api.get('/market/catalog', requireAuth, h(async (req, res) => {
  if (!(await rateLimit(`market-catalog:${req.user!.id}`, 120, 60_000, true))) return void res.status(429).json({error:'rate_limited'});
  try { res.json({ models: await loadMarketCatalog() }); }
  catch { res.status(503).json({ error: 'catalog_unavailable', message: 'Каталог временно недоступен.' }); }
}));

api.get('/health', h(async (_req, res) => {
  res.json({ ok: true, db: await ping().catch(() => false) });
}));

api.get('/config', h(async (req, res) => {
  const showNew = canAccessNewFeatures(req.user);
  if (config.newFeaturesAdminOnly) {
    res.set('Cache-Control', 'private, no-store');
  }
  const allPlans = await getPlans();
  const plans = showNew ? allPlans : allPlans.filter((p) => p.id !== 'business');
  res.json({
    payment: config.paymentProvider,
    paymentMethods: {
      cryptobot: Boolean(config.cryptobotToken),
      xrocket: Boolean(config.xrocketKey),
      requisites: true,
    },
    supportUsername: config.supportUsername,
    botUsername: await getBotUsername().catch(() => ''),
    plans,
    education: await getEducation(),
    tokenPacks: loadTokenPacks(),
    newFeaturesEnabled: showNew,
    ...(showNew ? {
      limitPacks: LIMIT_PACKS,
      publicationPriceRub: PUBLICATION_PRICE_RUB,
      publicationRenewPriceRub: PUBLICATION_RENEW_PRICE_RUB,
      walletMinTopupRub: WALLET_TOPUP_MIN_RUB,
    } : {}),
    adminUsername: config.adminUsername || undefined,
  });
}));

/** Публичный список тарифов и пакетов токенов — для десктопной программы (модалка подписки
 *  дёргает локальный Flask /api/plans, который проксирует сюда) и для любого внешнего клиента. */
api.get('/plans', h(async (req, res) => {
  const showNew = canAccessNewFeatures(req.user);
  if (config.newFeaturesAdminOnly) {
    res.set('Cache-Control', 'private, no-store');
  }
  const allPlans = await getPlans();
  const plans = showNew ? allPlans : allPlans.filter((p) => p.id !== 'business');
  res.json({ ok: true, plans, tokenPacks: loadTokenPacks() });
}));

/** Public testimonials. The screenshot itself is served separately so the list stays small. */
api.get('/reviews', h(async (_req, res) => {
  const reviews = await listSiteReviews();
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.json({
    items: reviews.map(({ id, authorLine, text, createdAt }) => ({
      id, authorLine, text, createdAt, imageUrl: `/api/reviews/${id}/image`,
    })),
  });
}));

api.get('/reviews/:id/image', h(async (req, res) => {
  const review = await getSiteReview(req.params.id);
  if (!review) return void res.sendStatus(404);
  res.set({
    'Content-Type': review.mime,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Disposition': 'inline',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(Buffer.from(review.imageBase64, 'base64'));
}));

// Public content for the Cloudflare worker. JSON only, never executed on the main origin.
api.get('/published-site/:slug', h(async (req, res) => {
  const slug=req.params.slug;
  const requested = typeof req.query.path === 'string' ? req.query.path : 'index.html';
  const path = requested.replace(/^\/+/, '').normalize('NFC');
  if(!useSupabase || !/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) || !path || path.includes('..') || path.includes('\\') || path.startsWith('.')) return void res.sendStatus(404);
  const r=await sb().from('published_sites').select('html,files,expires_at').eq('slug',slug).gt('expires_at',new Date().toISOString()).maybeSingle();
  if(r.error)throw r.error;
  if(!r.data)return void res.sendStatus(404);
  const files = Array.isArray(r.data.files) ? r.data.files : [];
  const found = files.find((file:any)=>file?.path===path)
    ?? (!path.split('/').at(-1)?.includes('.') ? files.find((file:any)=>file?.path===path+'.html') : undefined);
  if(found && typeof found.contentBase64==='string') {
    res.set('Cache-Control','public, max-age=60');
    return void res.json({contentBase64:found.contentBase64,contentType:found.contentType||contentTypeForSitePath(path),expiresAt:r.data.expires_at});
  }
  if(path.toLowerCase()==='index.html' && typeof r.data.html==='string' && r.data.html) {
    res.set('Cache-Control','public, max-age=60');
    return void res.json({contentBase64:Buffer.from(r.data.html,'utf8').toString('base64'),contentType:'text/html; charset=utf-8',expiresAt:r.data.expires_at});
  }
  res.sendStatus(404);
}));

api.get('/cities', (req, res) => {
  res.json({ items: searchCities(String(req.query.q || '').slice(0, 40), 8) });
});

api.post('/payments/cryptobot/webhook', h(async (req, res) => {
  try {
    await handleCryptoBotWebhook(req.body, (req as any).rawBody, req.get('crypto-pay-api-signature') || '');
  } catch (e) {
    console.error('[cryptobot]', e);
    return void res.sendStatus(500);
  }
  res.sendStatus(200);
}));

api.post('/payments/xrocket/webhook', h(async (req, res) => {
  try {
    await handleXRocketWebhook(req.body, (req as any).rawBody, {
      legacySig: req.get('rocket-pay-signature') || '',
      signature: req.get('signature') || '',
      timestamp: req.get('signature-timestamp') || '',
    });
  } catch (e) {
    console.error('[xrocket]', e);
    return void res.sendStatus(500);
  }
  res.sendStatus(200);
}));

api.all('/cron/cleanup', h(cronHandler));

const usedToday = (u: User) => countSearchesSince(u.id, 86400_000);

api.get('/me', h(async (req, res) => {
  const u = req.user;
  if (!u) return void res.json({ user: null });
  const showNew = canAccessNewFeatures(u);
  const [mapsTrialUsed, tgTrialUsed, eff, plans, wallet, bonusQuotaToday] = await Promise.all([
    hasUsedTrial(u.id, 'maps'),
    hasUsedTrial(u.id, 'tg'),
    resolveEffectiveSubscription(u),
    getPlans(),
    showNew ? getWallet(u.id) : Promise.resolve(null),
    showNew ? getBonusQuotaToday(u.id) : Promise.resolve(0),
  ]);
  const effectiveUser: User = eff.active ? { ...u, subscriptionUntil: eff.until, planId: eff.planId } : u;
  const features = await getActiveFeatures(effectiveUser);
  const admin = config.adminTgId > 0 && u.tgId === config.adminTgId;
  const unlimitedParse = admin || (eff.active && (eff.planId === 'business' || features.includes('unlimited_parse')));
  const cooldownHours = admin || unlimitedParse ? 0 : (eff.active ? parseCooldownHours(eff.planId) : 6);
  const planObj = eff.planId ? plans.find((p) => p.id === eff.planId) : undefined;
  const origin = trustedOrigin(req);
  const [team, referral] = showNew
    ? await Promise.all([getTeamStatus(u, origin), getReferralStatus(u, origin)])
    : [undefined, undefined];
  res.json({
    user: {
      id: u.id,
      firstName: u.firstName,
      username: u.username,
      email: u.email,
      tgId: u.tgId,
      createdAt: u.createdAt,
      avatarUrl: u.tgId != null || u.email ? `/api/me/avatar?v=${encodeURIComponent(u.id.slice(0, 8))}` : null,
    },
    admin,
    newFeaturesEnabled: showNew,
    subscription: {
      active: eff.active,
      until: eff.until,
      planId: eff.active ? eff.planId : null,
      planTitle: eff.active ? (planObj?.title ?? eff.planId ?? null) : null,
      viaTeam: eff.viaTeam,
    },
    features,
    cooldownHours,
    unlimitedParse,
    ...(showNew && team ? { team } : {}),
    ...(showNew && wallet ? {
      wallet: {
        balanceKopecks: wallet.balanceKopecks,
        totalDepositedKopecks: wallet.totalDepositedKopecks,
        totalSpentKopecks: wallet.totalSpentKopecks,
        totalReferralEarnedKopecks: wallet.totalReferralEarnedKopecks,
      },
    } : {}),
    ...(showNew && referral ? { referral } : {}),
    channelsRequired: !(await checkChannelSubs(u.tgId)),
    trial: { maps: !mapsTrialUsed, tg: !tgTrialUsed },
    quota: {
      used: await usedToday(u),
      limit: unlimitedParse ? null : config.dailySearchLimit + bonusQuotaToday,
      baseLimit: config.dailySearchLimit,
      bonusToday: bonusQuotaToday,
      unlimited: unlimitedParse,
    },
  });
}));

// Кэш аватарок (TG / Gravatar) в памяти: не спамим Bot API и не раскрываем токен/email клиенту.
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_HIT_TTL = 60 * 60_000;
const AVATAR_MISS_TTL = 10 * 60_000;
const avatarCache = new Map<string, { at: number; ok: boolean; mime?: string; data?: Buffer }>();
const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

async function fetchTelegramAvatar(tgId: number): Promise<{ mime: string; data: Buffer } | null> {
  if (!config.botToken) return null;
  try {
    const photos = await tg('getUserProfilePhotos', { user_id: tgId, limit: 1 }, 6_000);
    const sizes = photos?.ok ? photos.result?.photos?.[0] : null;
    if (!Array.isArray(sizes) || !sizes.length) return null;
    const pick = sizes.length >= 2 ? sizes[1] : sizes[0];
    if (typeof pick?.file_id !== 'string' || !pick.file_id) return null;
    const fileInfo = await tg('getFile', { file_id: pick.file_id }, 6_000);
    const filePath = fileInfo?.ok ? String(fileInfo.result?.file_path || '') : '';
    if (!filePath || filePath.includes('..') || !/^[A-Za-z0-9_./-]+$/.test(filePath)) return null;
    const imgResp = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${filePath}`, {
      signal: AbortSignal.timeout(6_000),
    });
    if (!imgResp.ok) return null;
    const rawMime = (imgResp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const mime = ALLOWED_AVATAR_MIMES.has(rawMime)
      ? rawMime
      : filePath.toLowerCase().endsWith('.png')
        ? 'image/png'
        : filePath.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';
    const len = Number(imgResp.headers.get('content-length') || 0);
    if (len > AVATAR_MAX_BYTES) return null;
    const buf = Buffer.from(await imgResp.arrayBuffer());
    if (!buf.length || buf.length > AVATAR_MAX_BYTES) return null;
    return { mime, data: buf };
  } catch {
    return null;
  }
}

async function fetchEmailAvatar(email: string): Promise<{ mime: string; data: Buffer } | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) return null;
  try {
    const hash = crypto.createHash('sha256').update(normalized).digest('hex');
    const resp = await fetch(`https://www.gravatar.com/avatar/${hash}?s=160&d=404`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!resp.ok) return null;
    const mime = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AVATAR_MIMES.has(mime)) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (!buf.length || buf.length > AVATAR_MAX_BYTES) return null;
    return { mime, data: buf };
  } catch {
    return null;
  }
}

api.get('/me/avatar', requireAuth, h(async (req, res) => {
  const u = req.user!;
  const key = u.id;
  const cached = avatarCache.get(key);
  const now = Date.now();
  if (cached && now - cached.at < (cached.ok ? AVATAR_HIT_TTL : AVATAR_MISS_TTL)) {
    if (!cached.ok || !cached.data || !cached.mime) return void res.sendStatus(404);
    res.set({
      'Content-Type': cached.mime,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    return void res.send(cached.data);
  }
  let found: { mime: string; data: Buffer } | null = null;
  if (u.tgId != null) {
    found = await fetchTelegramAvatar(u.tgId);
  }
  if (!found && u.email) {
    found = await fetchEmailAvatar(u.email);
  }
  if (avatarCache.size > 500) {
    const oldestKey = avatarCache.keys().next().value;
    if (oldestKey) avatarCache.delete(oldestKey);
  }
  if (!found) {
    avatarCache.set(key, { at: now, ok: false });
    return void res.sendStatus(404);
  }
  avatarCache.set(key, { at: now, ok: true, mime: found.mime, data: found.data });
  res.set({
    'Content-Type': found.mime,
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(found.data);
}));

/* ── Команда и реферальное приглашение (тариф Business, до 3 участников) ── */
function trustedOrigin(req: Request): string {
  if (/^https?:\/\//i.test(config.appUrl) && !/localhost:3000/i.test(config.appUrl)) return config.appUrl;
  const host = String(req.get('host') || '');
  if (host && config.allowedHosts.includes(host)) return `${req.protocol}://${host}`;
  return config.appUrl;
}
const teamOrigin = trustedOrigin;

api.get('/team', requireAuth, requireNewFeatures, h(async (req, res) => {
  res.json(await getTeamStatus(req.user!, teamOrigin(req)));
}));

api.post('/team/regenerate', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!isBusinessOwner(req.user!)) {
    return void res.status(403).json({ error: 'business_required', message: 'Реферальные приглашения доступны на тарифе Business.' });
  }
  if (!(await rateLimit(`team-regen:${req.user!.id}`, 10, 10 * 60_000))) {
    return void res.status(429).json({ error: 'rate_limited', message: 'Слишком часто. Подождите немного.' });
  }
  await regenerateTeamCode(req.user!.id);
  res.json(await getTeamStatus(req.user!, teamOrigin(req)));
}));

api.post('/team/join', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!(await rateLimit(`team-join:${req.user!.id}`, 15, 10 * 60_000))) {
    return void res.status(429).json({ error: 'rate_limited', message: 'Слишком много попыток. Подождите немного.' });
  }
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const result = await joinTeamByCode(req.user!, code);
  if (!result.ok) {
    return void res.status(result.status).json({ error: result.error, message: result.message });
  }
  res.json({ ok: true, alreadyMember: Boolean(result.alreadyMember), ownerName: result.ownerName });
}));

api.delete('/team/members/:memberId', requireAuth, requireNewFeatures, h(async (req, res) => {
  const result = await removeTeamMember(req.user!, String(req.params.memberId || ''));
  if (!result.ok) {
    return void res.status(result.status).json({ error: result.error, message: result.message });
  }
  res.json(await getTeamStatus(req.user!, teamOrigin(req)));
}));

api.post('/team/leave', requireAuth, requireNewFeatures, h(async (req, res) => {
  const result = await leaveTeam(req.user!);
  if (!result.ok) {
    return void res.status(result.status).json({ error: result.error, message: result.message });
  }
  res.json({ ok: true });
}));

/* ── Единый баланс и реферальная программа (15% с покупок друзей) ── */
api.get('/wallet', requireAuth, requireNewFeatures, h(async (req, res) => {
  const [wallet, bonusQuotaToday] = await Promise.all([
    getWallet(req.user!.id),
    getBonusQuotaToday(req.user!.id),
  ]);
  res.json({ ...wallet, bonusQuotaToday, limitPacks: LIMIT_PACKS, minTopupRub: WALLET_TOPUP_MIN_RUB, maxTopupRub: WALLET_TOPUP_MAX_RUB });
}));

api.post('/wallet/topup', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!(await rateLimit(`wallet-topup:${req.user!.id}`, 10, 10 * 60_000))) {
    return void res.status(429).json({ error: 'rate_limited', message: 'Слишком много попыток. Подождите немного.' });
  }
  const amountRub = Math.round(Number(req.body?.amountRub));
  if (!isWalletTopupAmount(amountRub)) {
    return void res.status(400).json({ error: 'bad_amount', message: `Сумма пополнения: от ${WALLET_TOPUP_MIN_RUB} до ${WALLET_TOPUP_MAX_RUB.toLocaleString('ru-RU')} ₽.` });
  }
  const rawMethod = req.body?.method;
  const method: 'cryptobot' | 'xrocket' | undefined =
    rawMethod === 'cryptobot' || rawMethod === 'xrocket' ? rawMethod : undefined;
  try {
    res.json(await createPayment(req.user!, `wallet_topup_${amountRub}`, method));
  } catch (e: any) {
    console.error('[wallet/topup]', e);
    res.status(e.status || 502).json({ error: 'payment', message: e.status ? e.message : 'Не удалось создать счёт на пополнение.' });
  }
}));

api.post('/wallet/pay', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!(await rateLimit(`wallet-pay:${req.user!.id}`, 20, 10 * 60_000))) {
    return void res.status(429).json({ error: 'rate_limited', message: 'Слишком много запросов. Подождите немного.' });
  }
  const planId = String(req.body?.planId || '');
  const promoCode = typeof req.body?.promoCode === 'string' ? req.body.promoCode.trim() : '';
  try {
    res.json(await payWithBalance(req.user!, planId, promoCode || undefined));
  } catch (e: any) {
    console.error('[wallet/pay]', e);
    res.status(e.status || 500).json({
      error: e.code || 'wallet_pay',
      message: e.status ? e.message : 'Не удалось выполнить оплату с баланса.',
    });
  }
}));

api.post('/wallet/request-topup', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!(await rateLimit(`wallet-req:${req.user!.id}`, 5, 10 * 60_000))) {
    return void res.status(429).json({ error: 'rate_limited', message: 'Слишком часто. Подождите немного.' });
  }
  const amountRub = Math.round(Number(req.body?.amountRub));
  if (!isWalletTopupAmount(amountRub)) {
    return void res.status(400).json({ error: 'bad_amount', message: `Сумма: от ${WALLET_TOPUP_MIN_RUB} до ${WALLET_TOPUP_MAX_RUB.toLocaleString('ru-RU')} ₽.` });
  }
  const u = req.user!;
  const createdReq = await createRequisitesRequest({
    userId: u.id,
    kind: 'wallet_topup',
    itemId: 'wallet_topup',
    title: `Пополнение основного баланса на ${amountRub.toLocaleString('ru-RU')} ₽`,
    amountRub,
  });
  const whoLabel = u.tgId != null
    ? `${u.username ? '@' + u.username : u.firstName} (id ${u.tgId})`
    : `${u.email || u.firstName} (почта)`;
  if (config.adminTgId > 0) {
    await notify(
      config.adminTgId,
      `💰 Заявка на пополнение баланса (реквизиты)\n${whoLabel}\nСумма: ${amountRub.toLocaleString('ru-RU')} ₽\nID: ${u.id}`,
    ).catch(() => {});
  }
  res.json({ ok: true, requestId: createdReq.id });
}));

api.get('/referral', requireAuth, requireNewFeatures, h(async (req, res) => {
  res.json(await getReferralStatus(req.user!, teamOrigin(req)));
}));

api.post('/referral/apply', requireAuth, requireNewFeatures, h(async (req, res) => {
  if (!(await rateLimit(`ref-apply:${req.user!.id}`, 15, 10 * 60_000))) {
    return void res.status(429).json({ error: 'rate_limited', message: 'Слишком много попыток. Подождите немного.' });
  }
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const result = await applyReferralCode(req.user!, code);
  if (!result.ok) {
    return void res.status(result.status).json({ error: result.error, message: result.message });
  }
  res.json({ ok: true, alreadyApplied: Boolean(result.alreadyApplied), referrerName: result.referrerName });
}));

/** Содержимое платного курса отдаётся только авторизованному покупателю. */
api.get('/potok-v2', requireAuth, h(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!(await hasPotokAccess(req.user!.id))) return void res.status(403).json({error:'course_required', message:'Доступ к Потоку V2 выдаёт менеджер после покупки.'});
  res.json({lessons: POTOK_LESSONS});
}));

/** Раздел «Обучение»: только для подписчиков с features.training (тарифы PRO, Ultra и Business). */
api.get('/training', requireAuth, h(async (req, res) => {
  const { eff, user: effectiveUser } = await resolveEffectiveUser(req.user!);
  if (!eff.active) return void res.status(402).json({ error: 'subscription_required', message: 'Раздел доступен по подписке.' });
  const features = await getActiveFeatures(effectiveUser);
  if (!features.includes('training')) {
    return void res.status(402).json({ error: 'training_required', message: 'Раздел «Обучение» доступен на тарифах PRO и Ultra.' });
  }
  res.json({ lessons: await getTraining() });
}));

const MASK = '•••';
const MAPS_DOMAINS = new Set(['ru', 'kz', 'by', 'az', 'kg', 'uz', 'cz', 'eg', 'it', 'sa', 'com.cy', 'ae', 'cl', 'qa', 'om', 'bh', 'kw', 'iq']);
const maskPhone = (p: string | null) => (p ? p.slice(0, 7) + '•••-••-' + p.slice(-2) : null);
const maskStart = (s: string, keep = 3) => s.slice(0, keep) + MASK;

interface TrialTicket {
  userId: string;
  jobId: string;
  seed: string;
  niche: string;
  cityLabel: string;
  createdAt: number;
}

function signTrialTicket(ticket: TrialTicket): string {
  const payload = Buffer.from(JSON.stringify(ticket)).toString('base64url');
  const signature = crypto.createHmac('sha256', config.sessionSecret).update('trial-ticket:' + payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifyTrialTicket(value: unknown, userId: string): TrialTicket | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  const separator = value.lastIndexOf('.');
  if (separator <= 0) return null;
  const payload = value.slice(0, separator);
  const supplied = Buffer.from(value.slice(separator + 1));
  const expected = Buffer.from(crypto.createHmac('sha256', config.sessionSecret).update('trial-ticket:' + payload).digest('base64url'));
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
  try {
    const ticket = JSON.parse(Buffer.from(payload, 'base64url').toString()) as TrialTicket;
    if (ticket.userId !== userId || !ticket.jobId || !ticket.seed || Date.now() - ticket.createdAt > 24 * 60 * 60_000) return null;
    return ticket;
  } catch {
    return null;
  }
}

function parse2gisUrl(value: unknown): { url: string; cityKey: string; city: string; niche: string } | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    const domain = parsed.hostname.startsWith('2gis.') ? parsed.hostname.slice('2gis.'.length) : '';
    if (!MAPS_DOMAINS.has(domain) || parts.length < 3 || parts[1] !== 'search') return null;
    return {
      url: parsed.toString(),
      cityKey: `${parsed.hostname.toLowerCase()}:${parts[0].toLowerCase()}`,
      city: decodeURIComponent(parts[0]),
      niche: decodeURIComponent(parts[2]).trim(),
    };
  } catch {
    return null;
  }
}

function teaser(rec: SearchRecord) {
  const rows = headRows(rec);
  if (rec.kind === 'maps') {
    return (rows as MapsRow[]).map((r) => ({
      id: r.id, name: maskStart(r.name, 6), category: r.category, address: r.address.split(',')[0] + ', ' + MASK,
      phone: maskPhone(r.phone), rating: r.rating, reviews: r.reviews, url: null,
    }));
  }
  return (rows as TgRow[]).map((r) => ({
    id: r.id, username: maskStart(r.username, 2), name: r.name[0] + MASK, chat: maskStart(r.chat, 4),
    text: maskStart(r.text, 20), date: r.date, link: '',
  }));
}

const view = (rec: SearchRecord, u: User, subscribedOverride?: boolean) => ({
  id: rec.id, kind: rec.kind, createdAt: rec.createdAt, demo: rec.demo, query: rec.query, stats: rec.stats,
  rowsTotal: rec.rowsTotal,
  teaser: (subscribedOverride ?? isSubscribed(u)) ? [] : teaser(rec),
});

async function fullTrialView(rec: SearchRecord, user: User) {
  const stored = await getSearch(rec.id, user.id, true);
  return {
    ...view(rec, user),
    trialRows: stored ? getRows(stored, 0, stored.rowsTotal) as MapsRow[] : [],
  };
}

async function gate(req: Request, res: Response): Promise<boolean> {
  const u = req.user!;
  const isAdmin = config.adminTgId > 0 && u.tgId === config.adminTgId;
  const eff = await resolveEffectiveSubscription(u);
  if (isAdmin || (eff.active && eff.planId === 'business')) return true;
  if (!(await rateLimit(`search:${u.id}`, 10, 60_000))) {
    res.status(429).json({ error: 'rate_limited', message: 'Слишком часто. Подождите минуту.' });
    return false;
  }
  const showNew = canAccessNewFeatures(u);
  const bonusToday = showNew ? await getBonusQuotaToday(u.id) : 0;
  const totalLimit = config.dailySearchLimit + bonusToday;
  if ((await usedToday(u)) >= totalLimit) {
    res.status(429).json({
      error: 'quota',
      message: showNew
        ? `Дневной лимит ${totalLimit} запросов исчерпан. Его можно продлить в профиле с баланса.`
        : `Дневной лимит ${totalLimit} запросов исчерпан. Попробуйте завтра.`,
    });
    return false;
  }
  return true;
}

/** Повтор за сутки берём из истории, но старые демо-записи не заменяют реальный пробный поиск. */
async function findRecent(u: User, kind: SearchRecord['kind'], match: (r: SearchRecord) => boolean) {
  return (await recentSearches(u.id, kind, 86400_000)).find((r) => match(r) && !r.demo && r.rowsTotal > 0);
}

api.post('/search/maps', requireAuth, h(async (req, res) => {
  const niche = cleanText(req.body?.niche, 80);
  const city = findCity(String(req.body?.cityId || ''));
  if (niche.length < 2) return void res.status(400).json({ error: 'bad_niche', message: 'Укажите нишу — например, «автосервис».' });
  if (!city) return void res.status(400).json({ error: 'bad_city', message: 'Выберите город из списка.' });

  const eff = await resolveEffectiveSubscription(req.user!);
  const subscribed = eff.active;
  const effectiveUser: User = subscribed ? { ...req.user!, subscriptionUntil: eff.until, planId: eff.planId } : req.user!;
  const again = await findRecent(req.user!, 'maps', (s) => s.query.cityId === city.id && norm(s.query.niche || '') === norm(niche));
  if (again) return void res.json(view(again, req.user!, subscribed));
  if (!(await gate(req, res))) return;
  if (!subscribed && await hasUsedTrial(req.user!.id, 'maps')) return void trialUsed(res);
  if (subscribed) {
    const feats = await getActiveFeatures(effectiveUser);
    if (!feats.includes('cards')) return void res.status(403).json({ error: 'plan', message: 'Парсинг карт недоступен на вашем тарифе.' });
  }
  const parseRunId = subscribed && eff.planId !== 'business' ? crypto.randomUUID() : null;
  if (parseRunId && !(await claimParseSlot(req.user!.id, parseRunId, eff.planId))) {
    return void res.status(429).json({ error: 'cooldown', message: parseCooldownMessage(eff.planId) });
  }
  let savedRows = false;
  try {
    const result = await searchMaps(niche, city, true);
    const stats = { ...result.stats };
    const summary = summarize('maps', stats, result.rows);
    const rec: SearchRecord = {
      id: newId(), userId: req.user!.id, kind: 'maps', createdAt: new Date().toISOString(), demo: false,
      seed: `${norm(niche)}|${city.id}`, query: { niche, cityId: city.id, cityLabel: `${city.name}, ${city.region}` },
      stats, rows: result.rows, ...summary,
    };
    if (!subscribed && rec.rowsTotal > 0 && !(await claimTrial(req.user!.id, 'maps'))) return void trialUsed(res);
    await insertSearch(rec);
    savedRows = rec.rowsTotal > 0;
    if (parseRunId) await finishParseSlot(req.user!.id, parseRunId, rec.rowsTotal > 0);
    res.json(view(rec, req.user!, subscribed));
  } catch (e: any) {
    // An error while acknowledging a successful, saved search must not release
    // the slot: the first acknowledgement may already have committed.
    if (parseRunId && !savedRows) await finishParseSlot(req.user!.id, parseRunId, false).catch(e => console.error('[maps] release slot:', e));
    console.error('[maps]', e);
    res.status(502).json({ error: 'provider', message: 'Не удалось получить данные. Попробуйте позже или измените запрос.' });
  }
}));

api.post('/search/maps/trial/start', requireAuth, h(async (req, res) => {
  const user = req.user!;
  const isAdmin = config.adminTgId > 0 && user.tgId === config.adminTgId;
  const eff = await resolveEffectiveSubscription(user);
  if (eff.active && !isAdmin) return void res.status(403).json({ error: 'subscription_active', message: 'Пробный запуск доступен только без активной подписки.' });
  if (await hasUsedTrial(user.id, 'maps')) return void trialUsed(res);
  if (!(await gate(req, res))) return;
  if (!config.mapsWorkerUrl || !config.mapsWorkerToken) {
    return void res.status(503).json({ error: 'worker_unconfigured', message: 'Пробный поиск временно недоступен. Попробуйте позже.' });
  }

  const suppliedUrls: unknown[] = Array.isArray(req.body?.urls) ? req.body.urls : [];
  const searches = suppliedUrls.map(parse2gisUrl);
  if (!searches.length || searches.some((search) => !search)) {
    return void res.status(400).json({ error: 'bad_urls', message: 'Добавьте корректные ссылки поиска 2ГИС.' });
  }
  const parsed = searches.filter((search): search is NonNullable<typeof search> => search !== null);
  if (parsed.length > 30) return void res.status(400).json({ error: 'too_many_urls', message: 'За один пробный запуск можно проверить не более 30 ссылок.' });
  if (new Set(parsed.map((search) => search.cityKey)).size > 3) {
    return void res.status(400).json({ error: 'city_limit', message: 'За один запуск можно выбрать не более 3 городов.' });
  }

  const uniqueUrls = [...new Set(parsed.map((search) => search.url))];
  const niche = cleanText(parsed[0].niche, 80) || 'Поиск 2ГИС';
  const cityLabel = [...new Set(parsed.map((search) => search.city))].join(', ');
  const seed = crypto.createHash('sha256').update([...uniqueUrls].sort().join('\n')).digest('hex');
  const labelsMap = req.body?.labels && typeof req.body.labels === 'object' && !Array.isArray(req.body.labels) ? req.body.labels : null;
  try {
    const workerResponse = await fetch(`${config.mapsWorkerUrl}/api/internal/trial/jobs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.mapsWorkerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...trialOptions(req.body),
        urls: uniqueUrls,
        max_records: Math.min(60, Math.max(1, Number(req.body?.maxRecords) || 20)),
        clean: true,
        directions: uniqueUrls.map((url) => ({
          url,
          label: labelsMap && Object.hasOwn(labelsMap, url) ? String(labelsMap[url] || '') : '',
        })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const workerResult: any = await workerResponse.json().catch(() => ({}));
    if (!workerResponse.ok) {
      return void res.status(workerResponse.status === 409 ? 409 : 502).json({
        error: 'worker_start_failed',
        message: 'Пробный поиск временно недоступен. Попробуйте позже.',
      });
    }
    if (typeof workerResult.jobId !== 'string' || !workerResult.jobId) {
      return void res.status(502).json({ error: 'worker_bad_response', message: 'Пробный поиск временно недоступен. Попробуйте позже.' });
    }
    const ticket = signTrialTicket({ userId: user.id, jobId: workerResult.jobId, seed, niche, cityLabel, createdAt: Date.now() });
    res.json({ ticket, status: 'running' });
  } catch (e: any) {
    console.error('[maps worker start]', e);
    res.status(502).json({ error: 'worker_unreachable', message: 'Пробный поиск временно недоступен. Попробуйте позже.' });
  }
}));

api.post('/search/maps/trial/status', requireAuth, h(async (req, res) => {
  const ticket = verifyTrialTicket(req.body?.ticket, req.user!.id);
  if (!ticket) return void res.status(400).json({ error: 'bad_ticket', message: 'Задание недействительно или устарело. Запустите пробный поиск заново.' });

  const existing = (await recentSearches(req.user!.id, 'maps', 86400_000))
    .find((record) => record.seed === ticket.seed && !record.demo && record.rowsTotal > 0);
  if (existing) return void res.json({ status: 'done', result: await fullTrialView(existing, req.user!) });
  if (!config.mapsWorkerUrl || !config.mapsWorkerToken) {
    return void res.status(503).json({ error: 'worker_unconfigured', message: 'Пробный поиск временно недоступен. Попробуйте позже.' });
  }

  try {
    const workerResponse = await fetch(`${config.mapsWorkerUrl}/api/internal/trial/jobs/${encodeURIComponent(ticket.jobId)}`, {
      headers: { Authorization: `Bearer ${config.mapsWorkerToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    const workerResult: any = await workerResponse.json().catch(() => ({}));
    if (!workerResponse.ok) {
      return void res.status(workerResponse.status === 404 ? 404 : 502).json({
        error: 'worker_status_failed',
        message: 'Не удалось получить состояние поиска. Попробуйте позже.',
      });
    }
    if (workerResult.status === 'running') {
      return void res.json({ status: 'running', count: Number(workerResult.count) || 0, logs: workerResult.logs || [] });
    }
    if (workerResult.status === 'error') {
      return void res.json({ status: 'error', error: workerResult.error || 'Chrome-парсер завершился с ошибкой.', logs: workerResult.logs || [] });
    }
    if (!['done', 'stopped'].includes(workerResult.status) || !Array.isArray(workerResult.records)) {
      return void res.status(502).json({ error: 'worker_bad_response', message: 'Не удалось получить состояние поиска. Попробуйте позже.' });
    }

    const rows: MapsRow[] = workerResult.records.map((record: any, index: number) => {
      const contacts = record?.contacts && typeof record.contacts === 'object' ? record.contacts : {};
      const phoneValue = contacts.phone || record.phone;
      const ratingValue = record.rating == null || record.rating === '' ? null : Number(record.rating);
      const reviewsValue = record.review_count == null || record.review_count === '' ? null : Number(record.review_count);
      const rawUrl = typeof record.url === 'string' ? record.url.trim() : '';
      return {
        id: String(record.id || `${ticket.jobId}-${index}`),
        name: cleanText(record.name, 200) || 'Без названия',
        category: cleanText(Array.isArray(record.rubrics) ? record.rubrics.join(', ') : '', 160) || ticket.niche,
        address: cleanText([record.address, record.district, record.city].filter(Boolean).join(', '), 300),
        phone: typeof phoneValue === 'string' && phoneValue ? cleanText(phoneValue, 80) : null,
        rating: ratingValue !== null && Number.isFinite(ratingValue) ? ratingValue : null,
        reviews: reviewsValue !== null && Number.isFinite(reviewsValue) ? reviewsValue : null,
        url: /^https?:\/\//i.test(rawUrl) ? rawUrl : null,
      };
    });
    if (!rows.length) {
      return void res.json({ status: 'done', empty: true, logs: workerResult.logs || [] });
    }

    const stats = {
      total: rows.length,
      withoutSite: rows.length,
      withPhone: rows.filter((row) => Boolean(row.phone)).length,
    };
    const summary = summarize('maps', stats, rows);
    const rec: SearchRecord = {
      id: newId(), userId: req.user!.id, kind: 'maps', createdAt: new Date().toISOString(), demo: false,
      seed: ticket.seed, query: { niche: ticket.niche, cityLabel: ticket.cityLabel },
      stats, rows, ...summary,
    };
    if (!(await claimTrial(req.user!.id, 'maps'))) {
      const used = (await recentSearches(req.user!.id, 'maps', 86400_000))
        .find((record) => record.seed === ticket.seed && !record.demo && record.rowsTotal > 0);
      if (used) return void res.json({ status: 'done', result: await fullTrialView(used, req.user!) });
      return void trialUsed(res);
    }
    await insertSearch(rec);
    res.json({ status: 'done', result: { ...view(rec, req.user!), trialRows: rows } });
  } catch (e: any) {
    console.error('[maps worker status]', e);
    res.status(502).json({ error: 'worker_unreachable', message: 'Не удалось получить результаты поиска. Попробуйте позже.' });
  }
}));

api.post('/search/tg', requireAuth, h(async (req, res) => {
  const phrase = cleanText(req.body?.phrase, 120);
  const days = Math.min(3, Math.max(1, Math.round(Number(req.body?.days) || 3)));
  if (phrase.length < 3) return void res.status(400).json({ error: 'bad_phrase', message: 'Опишите, кому и что нужно — например, «нужен сайт».' });

  const { eff, user: effectiveUser } = await resolveEffectiveUser(req.user!);
  const subscribed = eff.active;
  const again = await findRecent(req.user!, 'tg', (s) => norm(s.query.phrase || '') === norm(phrase) && s.query.days === days);
  if (again) return void res.json(view(again, req.user!, subscribed));
  if (!(await gate(req, res))) return;

  if (!subscribed && await hasUsedTrial(req.user!.id, 'tg')) return void trialUsed(res);
  if (subscribed) {
    const feats = await getActiveFeatures(effectiveUser);
    if (!feats.includes('telegram')) return void res.status(403).json({ error: 'plan', message: 'Telegram-поиск недоступен на вашем тарифе.' });
  }
  try {
    const result = await searchTg(phrase, days, true);
    const stats = { ...result.stats };
    const summary = summarize('tg', stats, result.rows);
    const rec: SearchRecord = {
      id: newId(), userId: req.user!.id, kind: 'tg', createdAt: new Date().toISOString(), demo: false,
      seed: `${norm(phrase)}|${days}`, query: { phrase, days }, stats, rows: result.rows, ...summary,
    };
    if (!subscribed && rec.rowsTotal > 0 && !(await claimTrial(req.user!.id, 'tg'))) return void trialUsed(res);
    await insertSearch(rec);
    res.json(view(rec, req.user!, subscribed));
  } catch (e: any) {
    console.error('[tg]', e);
    res.status(502).json({ error: 'provider', message: 'Не удалось получить данные. Попробуйте позже или измените запрос.' });
  }
}));

api.get('/searches', requireAuth, h(async (req, res) => {
  const kind = req.query.kind === 'tg' ? 'tg' : 'maps';
  const eff = await resolveEffectiveSubscription(req.user!);
  const items = (await listSearches(req.user!.id, kind, 10)).map((s) => view(s, req.user!, eff.active));
  res.json({ items });
}));

const needSub = (res: Response) =>
  res.status(402).json({ error: 'subscription_required', message: 'Данные доступны по подписке.' });
const trialUsed = (res: Response) =>
  res.status(402).json({ error: 'trial_used', message: 'Пробный поиск использован. Оформите подписку для нового поиска.' });

api.get('/search/:id', requireAuth, h(async (req, res) => {
  const rec = await getSearch(String(req.params.id), req.user!.id);
  if (!rec) return void res.status(404).json({ error: 'not_found' });
  const eff = await resolveEffectiveSubscription(req.user!);
  res.json(view(rec, req.user!, eff.active));
}));

api.get('/search/:id/rows', requireAuth, h(async (req, res) => {
  const eff = await resolveEffectiveSubscription(req.user!);
  if (!eff.active) {
    const exists = await getSearch(String(req.params.id), req.user!.id);
    return void (exists ? needSub(res) : res.status(404).json({ error: 'not_found' }));
  }
  const rec = await getSearch(String(req.params.id), req.user!.id, true);
  if (!rec) return void res.status(404).json({ error: 'not_found' });
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
  res.json({ rows: getRows(rec, offset, limit), total: rec.rowsTotal });
}));

const csvCell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};

api.get('/search/:id/export.csv', requireAuth, h(async (req, res) => {
  const eff = await resolveEffectiveSubscription(req.user!);
  if (!eff.active) {
    const exists = await getSearch(String(req.params.id), req.user!.id);
    return void (exists ? needSub(res) : res.status(404).json({ error: 'not_found' }));
  }
  const rec = await getSearch(String(req.params.id), req.user!.id, true);
  if (!rec) return void res.status(404).json({ error: 'not_found' });
  const rows = getRows(rec, 0, rec.rowsTotal);
  const cols: [string, (r: any) => unknown][] =
    rec.kind === 'maps'
      ? [['Название', (r) => r.name], ['Категория', (r) => r.category], ['Адрес', (r) => r.address], ['Телефон', (r) => r.phone], ['Рейтинг', (r) => r.rating], ['Отзывов', (r) => r.reviews], ['Ссылка', (r) => r.url]]
      : [['Username', (r) => r.username], ['Имя', (r) => r.name], ['Чат', (r) => r.chat], ['Сообщение', (r) => r.text], ['Дата', (r) => r.date], ['Ссылка', (r) => r.link]];
  const csv = '\uFEFF' + [cols.map((c) => csvCell(c[0])).join(';'), ...rows.map((r) => cols.map((c) => csvCell(c[1](r))).join(';'))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="fracs-${rec.kind}-${rec.id.slice(0, 8)}.csv"`);
  res.send(csv);
}));

/** Валидация промокода для кабинета: возвращает скидку (%) или null. Лимит запросов — 20 в минуту. */
api.post('/promo/validate', requireAuth, h(async (req, res) => {
  if (!(await rateLimit(`promo:${req.user!.id}`, 20, 60_000))) return void res.status(429).json({ error: 'rate_limited' });
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!code) return void res.json({ ok: false, discountPercent: 0 });
  const result = await validatePromoCode(code, req.user!.id);
  res.json({ ok: Boolean(result), discountPercent: result?.discountPercent ?? 0, code: result?.code ?? null });
}));

/** Рулетка бонусов: состояние (можно ли крутить, мои призы) и прокрут — раз в 24 часа, исход решает сервер. */
api.get('/roulette', requireAuth, h(async (req, res) => {
  res.json(await rouletteState(req.user!.id));
}));

api.post('/roulette/spin', requireAuth, h(async (req, res) => {
  try {
    res.json(await spinRoulette(req.user!.id, Number(req.body?.symbolsVersion) === 2 ? 2 : 1));
  } catch (e: any) {
    if (e instanceof RouletteCooldownError) {
      return void res.status(429).json({ error: 'cooldown', message: 'Следующая попытка будет доступна позже.', nextSpinAt: e.nextSpinAt });
    }
    console.error('[roulette]', e);
    res.status(500).json({ error: 'roulette', message: 'Не удалось прокрутить рулетку. Попробуйте позже.' });
  }
}));

/** Заявка на подписку, пакет токенов, лимиты или публикацию сайта по реквизитам: фиксируем в единой очереди админки и уведомляем админа. */
api.post('/payments/request', requireAuth, h(async (req, res) => {
  if (!(await rateLimit(`payreq:${req.user!.id}`, 5, 10 * 60_000))) return void res.status(429).json({ error: 'rate_limited', message: 'Слишком часто. Подождите немного.' });
  const reqPlanId = String(req.body?.planId || '');
  if (reqPlanId === 'business' && !canAccessNewFeatures(req.user)) {
    return void res.status(403).json({ error: 'feature_unavailable', message: 'Тариф Business пока доступен только администратору.' });
  }
  const isPublication = reqPlanId === 'publication_30d';
  const isPublicationRenew = reqPlanId === 'publication_renew';
  const pack = (isPublication || isPublicationRenew) ? undefined : loadTokenPacks().find((t) => t.id === reqPlanId);
  const limitPack = (isPublication || isPublicationRenew || pack) ? undefined : LIMIT_PACKS.find((l) => l.id === reqPlanId);
  const plans = (pack || limitPack || isPublication || isPublicationRenew) ? [] : await getPlans();
  const plan = (pack || limitPack || isPublication || isPublicationRenew) ? undefined : plans.find((p) => p.id === reqPlanId);
  if (!isPublication && !isPublicationRenew && !pack && !limitPack && !plan) return void res.status(400).json({ error: 'bad_plan', message: 'Неизвестный тариф' });
  const u = req.user!;
  if (pack) {
    const { user: effectiveUser } = await resolveEffectiveUser(u);
    const feats = await getActiveFeatures(effectiveUser);
    if (!feats.includes('fracs_ai') && !feats.includes('ai')) {
      return void res.status(402).json({ error: 'ultra_required', message: 'Пакеты токенов Fracs AI доступны только на тарифах Ultra и Business.' });
    }
  }
  const rawSlug = typeof req.body?.slug === 'string' ? req.body.slug.trim().toLowerCase() : '';
  const slug = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(rawSlug) ? rawSlug : '';
  const createdReq = await createRequisitesRequest(
    isPublication
      ? { userId: u.id, kind: 'publication', itemId: 'publication_30d', title: 'Публикация сайта на 30 дней', amountRub: PUBLICATION_PRICE_RUB, meta: { count: 1 } }
      : isPublicationRenew
        ? { userId: u.id, kind: 'publication_renew', itemId: 'publication_renew', title: slug ? `Продление сайта ${slug}.fracs.pro (30 дн.)` : 'Продление сайта (30 дн.)', amountRub: PUBLICATION_RENEW_PRICE_RUB, meta: { days: 30, ...(slug ? { slug } : {}) } }
        : pack
          ? { userId: u.id, kind: 'tokens', itemId: pack.id, title: `Токены Fracs AI: ${pack.title}`, amountRub: pack.priceRub, meta: { tokens: pack.tokens } }
          : limitPack
            ? { userId: u.id, kind: 'limits', itemId: limitPack.id, title: `Дневной лимит: ${limitPack.title}`, amountRub: limitPack.priceRub, meta: { extraSearches: limitPack.extraSearches } }
            : { userId: u.id, kind: 'subscription', itemId: plan!.id, title: `Подписка ${plan!.title} (${plan!.days} дн.)`, amountRub: plan!.priceRub, meta: { planId: plan!.id, days: plan!.days } },
  );
  const whoLabel = u.tgId != null
    ? `${u.username ? '@' + u.username : u.firstName} (id ${u.tgId})`
    : `${u.email || u.firstName} (почта)`;
  const targetGrant = u.tgId != null ? String(u.tgId) : (u.email || u.id);
  if (config.adminTgId > 0) {
    await notify(
      config.adminTgId,
      isPublication
        ? `🧾 Заявка на публикацию сайта (реквизиты)\n${whoLabel}\nУслуга: Публикация 1 сайта на 30 дней, ${PUBLICATION_PRICE_RUB} ₽\n\nВыдать: /grantpub ${targetGrant} 1`
        : isPublicationRenew
          ? `🧾 Заявка на продление сайта (реквизиты)\n${whoLabel}\nУслуга: ${createdReq.title}, ${PUBLICATION_RENEW_PRICE_RUB} ₽\nПодтвердите в админ-панели.`
          : pack
            ? `🧾 Заявка на токены Fracs AI (реквизиты)\n${whoLabel}\nПакет: ${pack.title}, ${pack.priceRub} ₽\n\nВыдать: /granttokens ${targetGrant} ${pack.tokens}`
            : limitPack
              ? `🧾 Заявка на лимит запросов (реквизиты)\n${whoLabel}\nПакет: ${limitPack.title}, ${limitPack.priceRub} ₽\nПодтвердите в админ-панели.`
              : `🧾 Заявка на подписку (реквизиты)\n${whoLabel}\nТариф: ${plan!.title}, ${plan!.priceRub} ₽\n\nПосле проверки перевода подтвердить и выдать: /grantpaid ${targetGrant} ${plan!.days} ${plan!.id}`,
    ).catch(() => {});
  }
  res.json({ ok: true, requestId: createdReq.id });
}));

api.post('/payments/create', requireAuth, h(async (req, res) => {
  if (!(await rateLimit(`pay:${req.user!.id}`, 10, 10 * 60_000))) return void res.status(429).json({ error: 'rate_limited' });
  const rawMethod = req.body?.method;
  const method: PaymentMethod | undefined =
    rawMethod === 'cryptobot' || rawMethod === 'xrocket' || rawMethod === 'balance' ? rawMethod : undefined;
  try {
    const promoCode = typeof req.body?.promoCode === 'string' ? req.body.promoCode.trim() : '';
    res.json(await createPayment(req.user!, String(req.body?.planId || ''), method, promoCode || undefined));
  } catch (e: any) {
    console.error('[pay]', e);
    res.status(e.status || 502).json({ error: e.code || 'payment', message: e.status ? e.message : 'Не удалось создать платёж. Попробуйте позже.' });
  }
}));
import { isDeepStrictEqual } from 'node:util';
import {filters as audienceFilters,categories as trafficCategories,placements as trafficPlacements} from '../shared/traffic.ts';
async function verifyTrafficChat(req:import('express').Request,res:import('express').Response){
  if(!req.user!.tgId) return void res.status(400).json({message:'Войдите через Telegram.'});
  if(!(await rateLimit('traffic-check:'+req.user!.id,30,3600000,true))) return void res.status(429).json({message:'Попробуйте позже.'});
  const chat=String(req.body?.chat||'').trim().replace(/^https:\/\/t\.me\/([\w]+)\/?$/,'@$1');
  if(!/^(@[a-zA-Z0-9_]{4,32}|-\d{5,20})$/.test(chat))return void res.status(400).json({message:'Укажите @имя канала или числовой ID чата.'});
  const [bot,group]=await Promise.all([tg('getMe'),tg('getChat',{chat_id:chat})]);
  if(!bot.ok||!group.ok||!['channel','supergroup','group'].includes(group.result.type))return void res.status(400).json({message:'Бот не видит канал или чат.'});
  const [member,admin]=await Promise.all([bot.result.id,req.user!.tgId].map(user_id=>tg('getChatMember',{chat_id:group.result.id,user_id})));
  if(!member.ok||member.result.status!=='administrator'||!member.result.can_invite_users||!admin.ok||!['creator','administrator'].includes(admin.result.status))return void res.status(403).json({message:'Проверьте права своего аккаунта и бота в канале.'});
  return {title:group.result.title,chatId:String(group.result.id)};
}
api.post('/traffic/check-chat',requireAuth,h(async(req,res)=>{const chat=await verifyTrafficChat(req,res);if(chat)res.json(chat)}));
api.post('/traffic/orders',requireAuth,h(async(req,res)=>{
  const d=req.body||{};
  const reject=()=>res.status(400).json({message:'Проверьте параметры заказа.'});
  if(!useSupabase)return void res.status(503).json({message:'Приём заказов временно недоступен.'});
  if(typeof d.name!=='string'||!d.name.trim()||d.name.length>100||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(d.requestId)
     ||!Number.isInteger(d.total)||d.total<1||d.total>1000000||!Number.isInteger(d.daily)||d.daily<0||d.daily>d.total)return void reject();
  if(!d.filters||!d.placements||!Array.isArray(d.excluded)||d.excluded.length>trafficCategories.length||d.excluded.some((v:unknown)=>!trafficCategories.includes(String(v))))return void reject();
  const active=Object.entries(d.filters).filter(([,v])=>typeof v==='string'&&v.trim());
  if(Object.entries(d.filters).some(([k,v])=>!audienceFilters.includes(k)||typeof v!=='string'||v.length>150)||Object.entries(d.placements).some(([k,v])=>!trafficPlacements.includes(k)||!['Везде','Только свои','Везде, кроме своих','Не показывать'].includes(String(v))))return void reject();
  if([d.start,d.end].some(v=>typeof v!=='string'||(v&&!Number.isFinite(Date.parse(v))))||(d.start&&d.end&&Date.parse(d.start)>=Date.parse(d.end)))return void reject();
  const chat=await verifyTrafficChat(req,res);if(!chat)return;
  const unit=15+active.length;
  const order={user_id:req.user!.id,request_id:d.requestId,chat_id:chat.chatId,title:d.name.trim(),unit_rub:unit,total_rub:unit*d.total,settings:{total:d.total,daily:d.daily,filters:Object.fromEntries(active),placements:d.placements,excluded:d.excluded,start:d.start,end:d.end,spread:d.spread===true,returns:d.returns===true}};
  const result=await sb().from('traffic_orders').upsert(order,{onConflict:'user_id,request_id',ignoreDuplicates:true});
  if(result.error)throw new Error('traffic order storage unavailable');
  const row=await sb().from('traffic_orders').select('id,chat_id,invite_link,total_rub,unit_rub,title,settings').eq('user_id',req.user!.id).eq('request_id',d.requestId).single();
  if(row.error||row.data.chat_id!==chat.chatId)throw new Error('traffic lookup failed');
  if (row.data.total_rub !== order.total_rub || row.data.unit_rub !== unit || row.data.title !== order.title ||
      !isDeepStrictEqual(row.data.settings, order.settings)) {
    return void res.status(409).json({message:'Параметры заказа изменились. Обновите страницу.'});
  }
  if(!row.data.invite_link){
    const invite=await tg('createChatInviteLink',{chat_id:chat.chatId,name:'Fracs '+d.requestId.slice(0,8)});
    if(!invite.ok)return void res.status(503).json({message:'Заявка сохранена. Проверьте право бота создавать приглашения и повторите отправку.'});
    const saved=await sb().from('traffic_orders').update({invite_link:invite.result.invite_link}).eq('id',row.data.id).is('invite_link',null);
    if(saved.error)throw new Error('traffic invite save failed');
  }
  const paid=await sb().rpc('traffic_pay',{p_user:req.user!.id,p_request:d.requestId});
  if(paid.error)throw new Error('traffic payment failed');
  if(!paid.data)return void res.status(402).json({message:'Недостаточно средств на балансе.'});
  res.json({id:d.requestId});
}));
api.get('/traffic/orders',requireAuth,h(async(req,res)=>{
  const [orders,draft]=await Promise.all([
    sb().from('traffic_orders').select('id,title,chat_id,total_rub,status,settings,traffic_participants(active)').eq('user_id',req.user!.id).neq('status','unpaid').order('created_at',{ascending:false}).limit(50),
    sb().from('traffic_drafts').select('data').eq('user_id',req.user!.id).maybeSingle()]);
  if(orders.error||draft.error)throw new Error('traffic list unavailable');
  res.json({draft:draft.data?.data||null,orders:(orders.data||[]).map((o:any)=>({id:o.id,title:o.title,chat:o.chat_id,sum:o.total_rub,status:o.status,total:o.settings.total,joined:(o.traffic_participants||[]).filter((p:any)=>p.active).length}))});
}));
api.post('/traffic/draft',requireAuth,h(async(req,res)=>{
  if(JSON.stringify(req.body||{}).length>10000)return void res.status(400).json({message:'Черновик слишком большой.'});
  const r=await sb().from('traffic_drafts').upsert({user_id:req.user!.id,data:req.body},{onConflict:'user_id'});
  if(r.error)throw new Error('traffic draft save failed');
  res.json({ok:true});
}));


