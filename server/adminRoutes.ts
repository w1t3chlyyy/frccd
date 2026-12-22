import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { config, loadTokenPacks, type Plan, type PromoCode } from './config.ts';
import { isAdminInitData } from './webapp.ts';
import { sendBotText, resolveChannel, ensureInviteLink, tg } from './bot.ts';
import { botTextsList, saveBotText, BOT_TEXTS } from './botTexts.ts';
import { marketFinanceReady, resolveMarketRecipient, creditMarketWallet } from './marketAdmin.ts';
import { adminTopUpStars, giftInfo, giftEligible, maybeSendGift } from './gifts.ts';
import {
  listPotokAccess, setPotokAccess, extendSubscription, findUser, getUser, getPlans, getPromocodes, savePromoCode, deletePromoCode, togglePromoCode,
  getTraining, addLesson, updateLesson, deleteLesson, aiTokensGet, aiTokensAdd, refundBudgetWindow, sb, useSupabase,
  listRecentUsers, resetPlans, setSubscription, adminGrantAtomic, updatePlan, getRequiredChannels, setRequiredChannels, parseChannelInput, broadcastAudienceCount, broadcastSummary, listAdminTasks, createTask, setTaskActive, type User,
} from './db.ts';

/**
 * Админ-API для Mini App (/admin.html). Все запросы валидируются по Telegram
 * Web App initData (заголовок x-tg-initdata) и проверяются на ADMIN_TG_ID.
 * Слэш-команды в боте остаются как запасной способ; этот API — основное UI.
 */
export const adminRouter = Router();

const h = (fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/** 403, если запрос не от админа. */
const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
  const initData = req.get('x-tg-initdata') || (req.body && typeof req.body === 'object' ? req.body.initData : '') || '';
  if (!config.adminTgId || !isAdminInitData(initData)) {
    return void res.status(403).json({ error: 'forbidden', message: 'Доступ только для администратора.' });
  }
  next();
};

adminRouter.use(requireAdmin);

const publicUser = (u: User, tokenBalance = 0) => ({
  id: u.id,
  tgId: u.tgId,
  email: u.email,
  username: u.username,
  firstName: u.firstName,
  createdAt: u.createdAt,
  subscriptionUntil: u.subscriptionUntil,
  planId: u.planId,
  active: !!u.subscriptionUntil && Date.parse(u.subscriptionUntil) > Date.now(),
  tokenBalance,
});

const publicPlan = (p: Plan) => ({ id: p.id, title: p.title, priceRub: p.priceRub, days: p.days, badge: p.badge ?? '', description: p.description ?? '', features: p.features ?? [] });

adminRouter.get('/me', h(async (_req, res) => {
  res.json({ ok: true, admin: true, appUrl: config.appUrl });
}));

adminRouter.get('/tasks', h(async (_req, res) => { res.json({items:await listAdminTasks()}); }));
adminRouter.post('/tasks/create', h(async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const rewardPlan = typeof req.body?.rewardPlan === 'string' ? req.body.rewardPlan : '';
  const rewardDays = Number(req.body?.rewardDays);
  let url:string|null = null;
  if (rawUrl) { try { const parsed = new URL(rawUrl); if (parsed.protocol !== 'https:') throw new Error('https'); url = parsed.toString(); } catch { return void res.status(400).json({error:'bad_url',message:'Укажите ссылку HTTPS.'}); } }
  if (!title || title.length>160 || description.length>2000 || !Number.isInteger(rewardDays) || rewardDays<1 || rewardDays>3650 || !(await getPlans()).some(p => p.id === rewardPlan))
    return void res.status(400).json({error:'bad_task',message:'Проверьте название, тариф и срок награды.'});
  res.json({item:await createTask({title,description,url,rewardPlan,rewardDays})});
}));
adminRouter.post('/tasks/active', h(async (req, res) => {
  const id = typeof req.body?.id === 'string' ? req.body.id : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || typeof req.body?.active !== 'boolean') return void res.status(400).json({error:'bad_task'});
  res.json({item:await setTaskActive(id,req.body.active)});
}));

adminRouter.get('/broadcast/audience', h(async (_req, res) => {
  res.json({ total: await broadcastAudienceCount() });
}));
adminRouter.post('/broadcast/start', (_req,res) => { res.status(410).json({error:'use_bot',message:'Создавайте рассылку в чате бота командой /broadcast.'}); });
adminRouter.get('/broadcast/:id', h(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return void res.status(400).json({error:'invalid_broadcast'});
  res.json({status:await broadcastSummary(req.params.id)});
}));

adminRouter.get('/users', h(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 200);
  const users = await listRecentUsers(limit);
  const balances = await Promise.all(users.map((u) => aiTokensGet(u.id).catch(() => 0)));
  const courseAccess = await listPotokAccess(users.map(u => u.id));
  res.json({ users: users.map((u, i) => ({ ...publicUser(u, balances[i]), potokAccess: courseAccess.has(u.id) })) });
}));

/** Определяет пользователя по любому из идентификаторов: user-id (UUID), Telegram ID или email. */
async function locateUser(body: any): Promise<User | null> {
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return await getUser(id);
  const tgId = Number(body?.tgId);
  if (Number.isInteger(tgId) && tgId > 0) return await findUser(String(tgId));
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email) return await findUser(email);
  return null;
}

// Separate wallet from Fracs AI token quotas. Never accept a browser-supplied actor ID.
adminRouter.get('/market/topups', h(async (_req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({error:'unavailable',message:'Заявки API ещё не подключены.'});
  const r=await sb().from('market_manual_topups').select('id,amount_kopecks,created_at,users(first_name,username,tg_id)').eq('status','pending').order('created_at',{ascending:true}).limit(100);
  if(r.error) throw new Error('topup requests unavailable');
  res.json({requests:r.data||[]});
}));
// Read-only queue: never credit a disputed invoice automatically.
adminRouter.get('/market/payment-reviews', h(async (_req,res) => {
  if(!marketFinanceReady() || !useSupabase) return void res.status(503).json({error:'unavailable'});
  const r=await sb().from('market_payment_reviews').select('payment_id,provider,reason,created_at,payments(amount_rub,user_id,status)').is('resolved_at',null).order('created_at',{ascending:true}).limit(100);
  if(r.error) throw new Error('payment reviews unavailable');
  res.json({reviews:r.data||[]});
}));
adminRouter.post('/market/topups/approve', h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase || !config.adminTgId) return void res.status(503).json({error:'unavailable',message:'Заявки API ещё не подключены.'});
  const id=typeof req.body?.requestId==='string' ? req.body.requestId : '';
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return void res.status(400).json({error:'bad_request'});
  const result=await sb().rpc('fracs_market_manual_approve',{p_request_id:id,p_actor_tg_id:config.adminTgId});
  if(result.error||!result.data) throw new Error('approval failed');
  res.json({ok:true,credited:result.data.credited===true});
}));
adminRouter.post('/market/lookup', h(async (req, res) => {
  if (!marketFinanceReady()) return void res.status(503).json({error:'unavailable',message:'Баланс API ещё не подключён.'});
  try {
    const recipient=await resolveMarketRecipient(typeof req.body?.identifier==='string' ? req.body.identifier : '');
    if (!recipient) return void res.status(404).json({error:'user_not_found',message:'Пользователь не найден.'});
    res.json({recipient});
  } catch { res.status(400).json({error:'invalid_recipient',message:'Не удалось однозначно определить пользователя. Укажите Telegram ID или email.'}); }
}));
adminRouter.post('/market/topup', h(async (req, res) => {
  if (!marketFinanceReady()) return void res.status(503).json({error:'unavailable',message:'Баланс API ещё не подключён.'});
  const id=typeof req.body?.id==='string' ? req.body.id : '';
  const requestId=typeof req.body?.requestId==='string' ? req.body.requestId : '';
  const amountKopecks=req.body?.amountKopecks;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(id)||!uuid.test(requestId)||!Number.isSafeInteger(amountKopecks)||amountKopecks<100||amountKopecks>100_000_000) return void res.status(400).json({error:'bad_credit',message:'Проверьте получателя и сумму от 1 до 1 000 000 ₽.'});
  const user=await getUser(id);
  if(!user) return void res.status(404).json({error:'user_not_found',message:'Пользователь не найден.'});
  const result=await creditMarketWallet(id,amountKopecks,requestId);
  res.json({ok:true,recipient:{id:user.id,username:user.username,firstName:user.firstName,tgId:user.tgId},amountKopecks,balanceKopecks:result.balance_kopecks,credited:result.credited});
}));

adminRouter.post('/potok/access', h(async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return void res.status(400).json({error:'bad_access'});
  const user = await locateUser(req.body);
  if (!user) return void res.status(404).json({error:'user_not_found',message:'Пользователь не найден.'});
  await setPotokAccess(user.id, req.body.enabled);
  res.json({ok:true, enabled:req.body.enabled});
}));

adminRouter.post('/grant', h(async (req, res) => {
  const days = Math.round(Number(req.body?.days));
  const planId: string | undefined = req.body?.planId || undefined;
  if (!(days > 0 && days <= 3650)) return void res.status(400).json({ error: 'bad_days', message: 'Дней: 1–3650.' });
  const plans = await getPlans();
  if (planId && !plans.some((p) => p.id === planId)) {
    return void res.status(400).json({ error: 'bad_plan', message: `Тариф ${planId} не найден.` });
  }
  const user = await locateUser(req.body);
  if (!user) {
    return void res.status(404).json({ error: 'user_not_found', message: 'Пользователь не найден — пусть сначала войдёт в кабинет (Telegram или код с почты).' });
  }
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId : '';
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) return void res.status(400).json({error:'bad_request_id'});
  const {user:updated} = await adminGrantAtomic(`miniapp:${requestId}`,user,days,planId,days === 30 && giftEligible(user));
  if (days === 30) await maybeSendGift(updated).catch((e) => console.error('[gifts] admin grant:', e));
  const balance = await aiTokensGet(updated.id).catch(() => 0);
  try {
    // У email-аккаунта (tgId = null) уведомление в Telegram не уйдёт — notify молча пропустит.
    await sendBotText(updated.tgId, 'subscription_active', { until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'), url: `${config.appUrl}/app` });
  } catch {
    /* уведомление не критично */
  }
  res.json({ user: publicUser(updated, balance) });
}));

adminRouter.post('/revoke', h(async (req, res) => {
  const user = await locateUser(req.body);
  if (!user) return void res.status(404).json({ error: 'user_not_found' });
  const updated = await setSubscription(user.id, null);
  const balance = await aiTokensGet(updated.id).catch(() => 0);
  res.json({ user: publicUser(updated, balance) });
}));

adminRouter.get('/token-packs', h(async (_req, res) => {
  res.json({ packs: loadTokenPacks() });
}));

adminRouter.post('/tokens/grant', h(async (req, res) => {
  const packId = typeof req.body?.packId === 'string' ? req.body.packId.trim() : '';
  const pack = packId ? loadTokenPacks().find((p) => p.id === packId) : undefined;
  const rawTokens = pack ? pack.tokens : Math.round(Number(req.body?.tokens));
  if (!Number.isFinite(rawTokens) || rawTokens < 1 || rawTokens > 50_000_000) {
    return void res.status(400).json({ error: 'bad_tokens', message: 'Укажите пакет или число токенов от 1 до 50 000 000.' });
  }
  const user = await locateUser(req.body);
  if (!user) {
    return void res.status(404).json({ error: 'user_not_found', message: 'Пользователь не найден — пусть сначала войдёт в кабинет (Telegram или код с почты).' });
  }
  await aiTokensAdd(user.id, rawTokens);
  // Сбрасываем возможную блокировку по дневным окнам сложности/фраз, чтобы лимиты заработали сразу.
  await Promise.all([
    refundBudgetWindow(`ai-cx-day:${user.id}`, 10_000),
    refundBudgetWindow(`ai-phrase-day:${user.id}`, 10_000),
  ]).catch(() => {});
  const balance = await aiTokensGet(user.id);
  try {
    await sendBotText(user.tgId, 'limits_topup', { tokens: rawTokens.toLocaleString('ru-RU'), balance: balance.toLocaleString('ru-RU'), url: `${config.appUrl}/app` });
  } catch {
    /* уведомление не критично */
  }
  res.json({ user: publicUser(user, balance), granted: rawTokens, tokenBalance: balance });
}));

adminRouter.get('/plans', h(async (_req, res) => {
  const plans = await getPlans();
  res.json({ plans: plans.map(publicPlan) });
}));

adminRouter.post('/plan', h(async (req, res) => {
  const id = String(req.body?.id || '');
  const b = req.body || {};
  const patch: Partial<Pick<Plan, 'title' | 'priceRub' | 'days' | 'badge' | 'description'>> = {};
  if (typeof b.title === 'string') patch.title = b.title.slice(0, 120);
  if (Number.isFinite(Number(b.priceRub))) patch.priceRub = Math.max(0, Math.round(Number(b.priceRub)));
  if (Number.isFinite(Number(b.days))) patch.days = Math.max(1, Math.round(Number(b.days)));
  if (typeof b.badge === 'string') patch.badge = b.badge.slice(0, 60);
  if (typeof b.description === 'string') patch.description = b.description.slice(0, 400);
  const updated = await updatePlan(id, patch);
  if (!updated) return void res.status(404).json({ error: 'plan_not_found' });
  res.json({ plan: publicPlan(updated) });
}));

adminRouter.post('/plans/reset', h(async (_req, res) => {
  const plans = await resetPlans();
  res.json({ plans: plans.map(publicPlan) });
}));

adminRouter.get('/training', h(async (_req, res) => {
  res.json({ lessons: await getTraining() });
}));

adminRouter.post('/training/save', h(async (req, res) => {
  const id: string | undefined = req.body?.id || undefined;
  const title = String(req.body?.title || '').trim();
  const body = String(req.body?.body || '');
  if (!title) return void res.status(400).json({ error: 'bad_title', message: 'Укажите заголовок.' });
  if (id) {
    const lesson = await updateLesson(id, { title, body });
    if (!lesson) return void res.status(404).json({ error: 'lesson_not_found' });
    res.json({ lesson });
  } else {
    res.json({ lesson: await addLesson(title, body) });
  }
}));

adminRouter.post('/training/delete', h(async (req, res) => {
  const id = String(req.body?.id || '');
  if (!id) return void res.status(400).json({ error: 'bad_id' });
  const ok = await deleteLesson(id);
  res.json({ ok });
}));

/* ── обязательные каналы (редактируются из админки; хранятся в app_settings) ── */

adminRouter.get('/channels', h(async (_req, res) => {
  res.json({ channels: await getRequiredChannels() });
}));

adminRouter.post('/channels', h(async (req, res) => {
  const raw = req.body?.channels;
  // Элементы — объекты { chat, kind, title, invite } из админки (или строки — старый формат/env).
  if (!Array.isArray(raw)) return void res.status(400).json({ error: 'bad_channels', message: 'Ожидается массив каналов (@username, числовой ID -100… или ссылка t.me).' });
  let clean = await setRequiredChannels(raw);
  // Дополняем записи: числовой ID/название из Telegram и ссылка-приглашение для закрытых чатов.
  let changed = false;
  const warnings: string[] = [];
  clean = await Promise.all(clean.map(async (e) => {
    const out = { ...e };
    try {
      const info = await resolveChannel(e.chat);
      if (info.ok) {
        if (!out.title && info.title) { out.title = info.title; changed = true; }
        if (info.type === 'supergroup' || info.type === 'group') { if (out.kind === 'channel' && !info.username) { out.kind = 'group'; changed = true; } }
        if (!info.botIsAdmin) warnings.push(`${out.title || out.chat}: бот не админ — подписку проверить нельзя`);
        if (!info.username && !out.invite && info.canInvite) {
          const link = await ensureInviteLink(out.chat);
          if (link) { out.invite = link; changed = true; }
        }
      } else {
        warnings.push(`${out.title || out.chat}: ${info.error || 'не найден'}`);
      }
    } catch { /* сеть/TG недоступны — сохраняем как есть */ }
    return out;
  }));
  if (changed) clean = await setRequiredChannels(clean);
  res.json({ channels: clean, warnings });
}));

adminRouter.post('/channels/check', h(async (req, res) => {
  const raw = String(req.body?.id || '').trim();
  if (!raw) return void res.status(400).json({ error: 'bad_id', message: 'Укажите @username, ID (-100…) или ссылку t.me/c/….' });
  const parsed = parseChannelInput(raw);
  if (!parsed.chat && parsed.invite) {
    // Ссылку-приглашение t.me/+<hash> через getChat не разрешить — у неё нет ID.
    return void res.status(400).json({
      error: 'invite_only',
      message: 'По ссылке t.me/+… Telegram не отдаёт ID чата. Перешлите любое сообщение из канала/группы боту — он ответит числовым ID; ссылку-приглашение укажите отдельным полем.',
    });
  }
  if (!parsed.chat) return void res.status(400).json({ error: 'bad_id', message: 'Не удалось разобрать канал: укажите @username, ID (-100…) или ссылку t.me/c/….' });
  const info = await resolveChannel(parsed.chat);
  res.json(info);
}));

/* ── промокоды (скидки на тариф; CRUD из админ-панели) ── */

const publicPromoCode = (p: PromoCode) => ({
  id: p.id,
  code: p.code,
  discountPercent: p.discountPercent,
  maxUses: p.maxUses,
  usedCount: p.usedCount,
  validUntil: p.validUntil,
  active: p.active,
  note: p.note,
  createdAt: p.createdAt,
});

adminRouter.get('/promocodes', h(async (_req, res) => {
  const list = await getPromocodes();
  res.json({ promocodes: list.map(publicPromoCode) });
}));

adminRouter.post('/promocodes/save', h(async (req, res) => {
  const b = req.body || {};
  try {
    const promo = await savePromoCode({
      id: typeof b.id === 'string' ? b.id : undefined,
      code: String(b.code || ''),
      discountPercent: Number(b.discountPercent),
      maxUses: Number(b.maxUses),
      validUntil: b.validUntil && String(b.validUntil).trim() ? String(b.validUntil) : null,
      active: Boolean(b.active),
      note: String(b.note || ''),
    });
    res.json({ promo: publicPromoCode(promo) });
  } catch (e: any) {
    res.status(e?.status || 400).json({ error: 'bad_promo', message: e?.message || 'Ошибка промокода' });
  }
}));

adminRouter.post('/promocodes/delete', h(async (req, res) => {
  const id = String(req.body?.id || '');
  if (!id) return void res.status(400).json({ error: 'bad_id' });
  const ok = await deletePromoCode(id);
  res.json({ ok });
}));

adminRouter.post('/promocodes/toggle', h(async (req, res) => {
  const id = String(req.body?.id || '');
  if (!id) return void res.status(400).json({ error: 'bad_id' });
  const promo = await togglePromoCode(id);
  if (!promo) return void res.status(404).json({ error: 'promo_not_found' });
  res.json({ promo: publicPromoCode(promo) });
}));

/* ── Звёзды и подарки за подписку (см. server/gifts.ts) ── */

adminRouter.get('/stars', h(async (_req, res) => {
  res.json(await giftInfo());
}));

adminRouter.post('/stars/topup', h(async (req, res) => {
  const amount = Math.floor(Number(req.body?.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > 100_000) {
    return void res.status(400).json({ error: 'bad_amount', message: 'Сумма: целое число звёзд от 1 до 100000' });
  }
  const ok = await adminTopUpStars(amount);
  if (!ok) return void res.status(502).json({ error: 'invoice_failed', message: 'Не удалось выставить счёт. Проверьте ADMIN_TG_ID и токен бота.' });
  res.json({ ok: true, message: `Счёт на ${amount}⭐ выставлен — оплатите его в чате с ботом.` });
}));

/* ── Сообщения бота: правка текстов + premium-эмодзи (см. server/botTexts.ts) ── */

adminRouter.get('/texts', h(async (_req, res) => {
  res.json({ texts: await botTextsList() });
}));

adminRouter.post('/texts/save', h(async (req, res) => {
  const key = String(req.body?.key || '');
  const text = String(req.body?.text ?? '');
  if (!(key in BOT_TEXTS)) return void res.status(400).json({ error: 'bad_key', message: 'Неизвестный ключ сообщения.' });
  if (text.length > 4000) return void res.status(400).json({ error: 'bad_text', message: 'Текст слишком длинный (до 4000 символов).' });
  await saveBotText(key, text);
  res.json({ ok: true, texts: await botTextsList() });
}));

// Пак premium-эмодзи (env EMOJI_PACK, по умолчанию FracsPars — t.me/addemoji/FracsPars):
// getStickerSet отдаёт для каждого стикера обычный эмодзи и custom_emoji_id.
// Кэш 5 минут — сет правится редко, а Telegram не любит частые запросы.
let emojiPackCache: { at: number; list: Array<{ emoji: string; id: string }> } | null = null;
adminRouter.get('/emoji-pack', h(async (_req, res) => {
  if (!config.botToken) return void res.status(503).json({ error: 'no_bot', message: 'Бот не настроен (нет TELEGRAM_BOT_TOKEN).' });
  if (emojiPackCache && Date.now() - emojiPackCache.at < 5 * 60_000) {
    return void res.json({ pack: config.emojiPack, emojis: emojiPackCache.list });
  }
  const r = await tg('getStickerSet', { name: config.emojiPack });
  if (!r?.ok) {
    return void res.status(502).json({ error: 'set_not_found', message: `Пак «${config.emojiPack}» не найден. Проверьте EMOJI_PACK / короткое имя сета.` });
  }
  const list = (r.result.stickers || [])
    .map((s: any) => ({ emoji: s.emoji || '', id: s.custom_emoji_id || '' }))
    .filter((s: any) => s.emoji && s.id);
  emojiPackCache = { at: Date.now(), list };
  res.json({ pack: config.emojiPack, emojis: list });
}));

/** Server-internal dispatcher. The Telegram workflow authenticates the owner and confirms writes. */
export async function invokeConfirmedAdminOperation(method:'get'|'post', route:string, body:Record<string,unknown> = {}):Promise<{status:number;data:any}> {
  const allowed:Record<string,string[]> = {
    get:['/tasks','/users','/token-packs','/plans','/training','/channels','/promocodes','/stars','/texts','/emoji-pack','/broadcast/audience'],
    post:['/market/topup','/tasks/create','/tasks/active','/grant','/revoke','/tokens/grant','/plan','/plans/reset','/training/save','/training/delete','/channels','/channels/check','/promocodes/save','/promocodes/delete','/promocodes/toggle','/stars/topup','/texts/save'],
  };
  if (!allowed[method]?.includes(route)) throw new Error('Недопустимая операция');
  const layer=(adminRouter as any).stack.find((x:any)=>x.route?.path===route && x.route.methods[method]);
  const handler=layer?.route?.stack?.[0]?.handle;
  if (!handler) throw new Error('Операция недоступна');
  return new Promise((resolve,reject)=>{
    let status=200, done=false;
    const timer=setTimeout(()=>{if(!done){done=true; reject(new Error('Превышено время ожидания'));}},30000);
    const response:any={status(n:number){status=n;return this;},json(data:any){if(!done){done=true;clearTimeout(timer);resolve({status,data});}return this;}};
    const request:any={body,query:{},params:{},get:()=>''};
    try { handler(request,response,(err:any)=>{if(!done){done=true;clearTimeout(timer);reject(err||new Error('Пустой ответ'));}}); }
    catch(e) { if(!done){done=true;clearTimeout(timer);reject(e);} }
  });
}
