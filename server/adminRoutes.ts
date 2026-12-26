import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { config, loadTokenPacks, type Plan, type PromoCode } from './config.ts';
import { isAdminInitData } from './webapp.ts';
import { sendBotText, notify, resolveChannel, ensureInviteLink, tg } from './bot.ts';
import { botTextsList, saveBotText, BOT_TEXTS } from './botTexts.ts';
import { marketFinanceReady, resolveMarketRecipient, creditMarketWallet } from './marketAdmin.ts';
import { adminTopUpStars, giftInfo, giftEligible, maybeSendGift } from './gifts.ts';
import {
  creditWallet,
  debitWallet,
  getBonusQuotaToday,
  getRequisitesRequest,
  getWallet,
  grantBonusQuotaTodayIdempotent,
  listRequisitesRequests,
  resolveRequisitesRequest,
  withWalletLock,
  type RequisitesRequest,
} from './wallet.ts';
import {
  listPotokAccess, setPotokAccess, extendSubscription, findUser, getUser, getPlans, getPromocodes, savePromoCode, deletePromoCode, togglePromoCode,
  getTraining, addLesson, updateLesson, deleteLesson, aiTokensGet, aiTokensAdd, refundBudgetWindow, sb, useSupabase,
  listRecentUsers, searchUsers, listPublicationCredits, grantPublicationCredits, getPublicationCredits, listMarketBalances,
  settingsGet, settingsInsertIfAbsent, settingsSet,
  resetPlans, setSubscription, adminGrantAtomic, updatePlan, getRequiredChannels, setRequiredChannels, parseChannelInput, broadcastAudienceCount, broadcastSummary, listAdminTasks, createTask, setTaskActive, type User,
} from './db.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  if (!UUID_RE.test(req.params.id)) return void res.status(400).json({error:'invalid_broadcast'});
  res.json({status:await broadcastSummary(req.params.id)});
}));

adminRouter.get('/users', h(async (req, res) => {
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 200);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const users = q ? await searchUsers(q, limit) : await listRecentUsers(limit);
  const ids = users.map((u) => u.id);
  const publishedMap = new Map<string, Array<{ slug: string; expiresAt: string }>>();
  const [balances, courseAccess, pubCredits, marketBalances, wallets, bonusQuotas] = await Promise.all([
    Promise.all(users.map((u) => aiTokensGet(u.id).catch(() => 0))),
    listPotokAccess(ids).catch(() => new Set<string>()),
    listPublicationCredits(ids).catch(() => new Map<string, number>()),
    listMarketBalances(ids).catch(() => new Map<string, number>()),
    Promise.all(users.map((u) => getWallet(u.id).catch(() => ({ balanceKopecks: 0 })))),
    Promise.all(users.map((u) => getBonusQuotaToday(u.id).catch(() => 0))),
    (async () => {
      if (!useSupabase || !ids.length) return;
      try {
        const r = await sb()
          .from('published_sites')
          .select('user_id,slug,expires_at')
          .in('user_id', ids)
          .order('created_at', { ascending: false })
          .limit(300);
        if (r.error || !Array.isArray(r.data)) return;
        for (const row of r.data as any[]) {
          const uid = String(row.user_id || '');
          const slug = String(row.slug || '');
          const expiresAt = String(row.expires_at || '');
          if (!uid || !slug) continue;
          const arr = publishedMap.get(uid) || [];
          arr.push({ slug, expiresAt });
          publishedMap.set(uid, arr);
        }
      } catch {
        /* таблица публикаций может отсутствовать в окружении */
      }
    })(),
  ]);
  res.json({
    users: users.map((u, i) => ({
      ...publicUser(u, balances[i]),
      potokAccess: courseAccess.has(u.id),
      publicationCredits: pubCredits.get(u.id) ?? 0,
      marketBalanceKopecks: marketBalances.get(u.id) ?? 0,
      walletBalanceKopecks: wallets[i]?.balanceKopecks ?? 0,
      bonusQuotaToday: bonusQuotas[i] ?? 0,
      publishedSites: publishedMap.get(u.id) ?? [],
    })),
  });
}));

/** Определяет пользователя по любому из идентификаторов: user-id (UUID), Telegram ID, email или @username. */
async function locateUser(body: any): Promise<User | null> {
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (id && UUID_RE.test(id)) return await getUser(id);
  const tgId = Number(body?.tgId);
  if (Number.isInteger(tgId) && tgId > 0) return await findUser(String(tgId));
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email) return await findUser(email);
  const identifier = typeof body?.identifier === 'string' ? body.identifier.trim() : '';
  if (identifier) return await findUser(identifier);
  return null;
}

// Separate wallet from Fracs AI token quotas. Never accept a browser-supplied actor ID.
adminRouter.get('/market/topups', h(async (_req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({error:'unavailable',message:'Заявки API ещё не подключены.'});
  const r = await sb()
    .from('market_manual_topups')
    .select('id,amount_kopecks,created_at,users(first_name,username,tg_id,email)')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(100);
  if (r.error) throw new Error('topup requests unavailable');
  res.json({ requests: r.data || [] });
}));
// Read-only queue: never credit a disputed invoice automatically.
adminRouter.get('/market/payment-reviews', h(async (_req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({ error: 'unavailable' });
  let r: any = await sb()
    .from('market_payment_reviews')
    .select('payment_id,provider,reason,created_at,payments(amount_rub,user_id,status,users(first_name,username,tg_id,email))')
    .is('resolved_at', null)
    .order('created_at', { ascending: true })
    .limit(100);
  if (r.error) {
    r = await sb()
      .from('market_payment_reviews')
      .select('payment_id,provider,reason,created_at,payments(amount_rub,user_id,status)')
      .is('resolved_at', null)
      .order('created_at', { ascending: true })
      .limit(100);
  }
  if (r.error) throw new Error('payment reviews unavailable');
  res.json({ reviews: r.data || [] });
}));
adminRouter.post('/market/topups/approve', h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase || !config.adminTgId) return void res.status(503).json({error:'unavailable',message:'Заявки API ещё не подключены.'});
  const id = typeof req.body?.requestId === 'string' ? req.body.requestId : '';
  if (!UUID_RE.test(id)) return void res.status(400).json({ error: 'bad_request' });
  const reqRow = await sb().from('market_manual_topups').select('user_id,amount_kopecks').eq('id', id).maybeSingle();
  const result = await sb().rpc('fracs_market_manual_approve', { p_request_id: id, p_actor_tg_id: config.adminTgId });
  if (result.error || !result.data) throw new Error('approval failed');
  const credited = result.data.credited === true;
  if (credited && reqRow.data?.user_id) {
    try {
      const recipient = await getUser(String(reqRow.data.user_id));
      if (recipient?.tgId) {
        const amountRub = (Number(reqRow.data.amount_kopecks) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const nextRub = (Number(result.data.balance_kopecks || 0) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        await notify(recipient.tgId, `✅ Баланс API пополнен на ${amountRub} ₽ (текущий баланс: ${nextRub} ₽).\nКабинет: ${config.appUrl}/app`);
      }
    } catch { /* уведомление не критично */ }
  }
  res.json({ ok: true, credited, balanceKopecks: Number(result.data.balance_kopecks) || 0 });
}));
adminRouter.post('/market/topups/decline', h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase || !config.adminTgId) return void res.status(503).json({ error: 'unavailable', message: 'Заявки API ещё не подключены.' });
  const id = typeof req.body?.requestId === 'string' ? req.body.requestId : '';
  if (!UUID_RE.test(id)) return void res.status(400).json({ error: 'bad_request' });
  const result = await sb().rpc('fracs_market_manual_decline', { p_request_id: id, p_actor_tg_id: config.adminTgId });
  if (result.error) {
    const code = String(result.error.code || '');
    if (code === '42883' || code === 'PGRST202') {
      return void res.status(503).json({ error: 'migration_required', message: 'Примените supabase/admin_panels_updates.sql в базе данных, чтобы отклонять заявки.' });
    }
    throw new Error('decline failed');
  }
  res.json({ ok: true, declined: result.data?.declined === true });
}));
adminRouter.post('/market/payment-reviews/resolve', h(async (req, res) => {
  if (!marketFinanceReady() || !useSupabase) return void res.status(503).json({ error: 'unavailable' });
  const paymentId = typeof req.body?.paymentId === 'string' ? req.body.paymentId : '';
  if (!UUID_RE.test(paymentId)) return void res.status(400).json({ error: 'bad_request' });
  const result = await sb().rpc('fracs_market_review_resolve', { p_payment_id: paymentId });
  if (result.error) {
    const code = String(result.error.code || '');
    if (code === '42883' || code === 'PGRST202') {
      return void res.status(503).json({ error: 'migration_required', message: 'Примените supabase/admin_panels_updates.sql в базе данных, чтобы закрывать проверки.' });
    }
    throw new Error('resolve failed');
  }
  res.json({ ok: true, resolved: result.data?.resolved === true });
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
  if(!UUID_RE.test(id)||!UUID_RE.test(requestId)||!Number.isSafeInteger(amountKopecks)||amountKopecks<100||amountKopecks>100_000_000) return void res.status(400).json({error:'bad_credit',message:'Проверьте получателя и сумму от 1 до 1 000 000 ₽.'});
  const user=await getUser(id);
  if(!user) return void res.status(404).json({error:'user_not_found',message:'Пользователь не найден.'});
  const result=await creditMarketWallet(id,amountKopecks,requestId);
  if (result.credited && user.tgId) {
    try {
      const amountRub = (amountKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const nextRub = (Number(result.balance_kopecks || 0) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      await notify(user.tgId, `✅ Баланс API пополнен на ${amountRub} ₽ (текущий баланс: ${nextRub} ₽).\nКабинет: ${config.appUrl}/app`);
    } catch { /* уведомление не критично */ }
  }
  res.json({ok:true,recipient:{id:user.id,username:user.username,firstName:user.firstName,tgId:user.tgId},amountKopecks,balanceKopecks:result.balance_kopecks,credited:result.credited});
}));

adminRouter.post('/wallet/adjust', h(async (req, res) => {
  const user = await locateUser(req.body);
  if (!user) return void res.status(404).json({ error: 'user_not_found', message: 'Пользователь не найден.' });
  const rawKopecks = req.body?.amountKopecks;
  const amountKopecks =
    rawKopecks != null && Number.isSafeInteger(Number(rawKopecks))
      ? Number(rawKopecks)
      : Math.round(Number(req.body?.amountRub) * 100);
  if (!Number.isSafeInteger(amountKopecks) || amountKopecks === 0 || Math.abs(amountKopecks) > 100_000_000) {
    return void res.status(400).json({ error: 'bad_amount', message: 'Укажите ненулевую сумму в рублях (до ±1 000 000 ₽).' });
  }
  const rawReqId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (rawReqId && !UUID_RE.test(rawReqId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор операции.' });
  }
  const requestId = rawReqId || undefined;
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 120) : (amountKopecks > 0 ? 'Пополнение администратором' : 'Списание администратором');
  const idemKey = requestId ? `admin-wallet:${requestId}` : undefined;
  try {
    const result = amountKopecks > 0
      ? await creditWallet(user.id, amountKopecks, 'admin_adjust', reason, idemKey, requestId)
      : await debitWallet(user.id, Math.abs(amountKopecks), 'admin_adjust', reason, idemKey, requestId);
    if (amountKopecks > 0 && result.applied && user.tgId) {
      const addStr = (amountKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const balStr = (result.wallet.balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      await notify(user.tgId, `✅ Основной баланс Fracs пополнен на ${addStr} ₽ (текущий баланс: ${balStr} ₽).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
    res.json({
      ok: true,
      applied: result.applied,
      balanceKopecks: result.wallet.balanceKopecks,
      walletBalanceKopecks: result.wallet.balanceKopecks,
      user: { id: user.id, walletBalanceKopecks: result.wallet.balanceKopecks },
    });
  } catch (e: any) {
    res.status(e.status || 400).json({ error: e.code || 'adjust_failed', message: e.message || 'Не удалось изменить баланс.' });
  }
}));

adminRouter.post('/limits/grant', h(async (req, res) => {
  const user = await locateUser(req.body);
  if (!user) return void res.status(404).json({ error: 'user_not_found', message: 'Пользователь не найден — пусть сначала войдёт в кабинет.' });
  const extraSearches = Math.round(Number(req.body?.extraSearches));
  if (!Number.isInteger(extraSearches) || extraSearches < 1 || extraSearches > 1000) {
    return void res.status(400).json({ error: 'bad_limits', message: 'Укажите количество доп. запросов от 1 до 1000.' });
  }
  const rawReqId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (rawReqId && !UUID_RE.test(rawReqId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор операции.' });
  }
  const requestId = rawReqId || undefined;
  try {
    const result = await grantBonusQuotaTodayIdempotent(user.id, extraSearches, requestId);
    if (!result.alreadyProcessed && user.tgId) {
      await notify(user.tgId, `⚡️ Начислено +${result.granted} доп. запросов поиска на сегодня (итого доп. лимит: +${result.bonusQuotaToday}).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
    res.json({
      ok: true,
      granted: result.granted,
      alreadyProcessed: result.alreadyProcessed,
      bonusQuotaToday: result.bonusQuotaToday,
      user: { id: user.id, bonusQuotaToday: result.bonusQuotaToday },
    });
  } catch (e: any) {
    res.status(e.status || 400).json({ error: e.code || 'limits_grant_failed', message: e.message || 'Не удалось выдать лимиты.' });
  }
}));

adminRouter.post('/publication/renew', h(async (req, res) => {
  if (!useSupabase) return void res.status(503).json({ error: 'unavailable', message: 'База опубликованных сайтов недоступна в этом режиме.' });
  const slug = typeof req.body?.slug === 'string' ? req.body.slug.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) {
    return void res.status(400).json({ error: 'invalid_slug', message: 'Некорректный адрес сайта.' });
  }
  const days = req.body?.days == null ? 30 : Math.round(Number(req.body.days));
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    return void res.status(400).json({ error: 'bad_days', message: 'Срок продления: от 1 до 365 дней.' });
  }
  const rawReqId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (rawReqId && !UUID_RE.test(rawReqId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор операции.' });
  }
  if (rawReqId) {
    const idemK = `admin-pub-renew:${rawReqId}`;
    const prev = await settingsGet<{ slug: string; days: number; expiresAt?: string; status?: string }>(idemK);
    if (prev) {
      if (prev.slug !== slug || prev.days !== days) {
        return void res.status(409).json({ error: 'request_mismatch', message: 'Идентификатор операции уже использован с другими параметрами.' });
      }
      if (prev.status === 'pending') {
        return void res.status(409).json({ error: 'request_in_progress', message: 'Продление уже выполняется.' });
      }
      return void res.json({ ok: true, slug, expiresAt: prev.expiresAt || '', alreadyProcessed: true });
    }
    const claimed = await settingsInsertIfAbsent(idemK, { slug, days, status: 'pending', at: Date.now() });
    if (!claimed) {
      return void res.status(409).json({ error: 'request_in_progress', message: 'Продление уже выполняется.' });
    }
  }
  const existing = await sb().from('published_sites').select('slug,user_id,expires_at').eq('slug', slug).maybeSingle();
  if (existing.error) throw new Error('publication lookup failed');
  if (!existing.data) return void res.status(404).json({ error: 'not_found', message: 'Опубликованный сайт не найден.' });
  const baseMs = Math.max(Date.now(), Date.parse(String(existing.data.expires_at || '')) || Date.now());
  const nextExpires = new Date(baseMs + days * 86400_000).toISOString();
  const upd = await sb().from('published_sites').update({ expires_at: nextExpires }).eq('slug', slug);
  if (upd.error) throw new Error('publication renew failed');
  if (rawReqId) {
    await settingsSet(`admin-pub-renew:${rawReqId}`, { slug, days, expiresAt: nextExpires, status: 'done', at: Date.now() });
  }
  const ownerId = String(existing.data.user_id || '');
  if (ownerId) {
    const owner = await getUser(ownerId).catch(() => null);
    if (owner?.tgId) {
      await notify(owner.tgId, `🌐 Сайт ${slug}.fracs.pro продлён на ${days} дн. (до ${new Date(nextExpires).toLocaleDateString('ru-RU')}).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
  }
  res.json({ ok: true, slug, expiresAt: nextExpires, alreadyProcessed: false });
}));

async function fulfillRequisitesRequest(item: RequisitesRequest, user: User): Promise<void> {
  if (item.kind === 'wallet_topup') {
    const amountKopecks = Math.round(Number(item.amountRub) * 100);
    if (!Number.isSafeInteger(amountKopecks) || amountKopecks <= 0) {
      throw Object.assign(new Error('Некорректная сумма пополнения.'), { status: 400 });
    }
    const res = await creditWallet(
      user.id,
      amountKopecks,
      'topup',
      item.title || `Пополнение баланса на ${item.amountRub.toLocaleString('ru-RU')} ₽`,
      `req-topup:${item.id}`,
      item.id,
    );
    if (res.applied && user.tgId) {
      const addStr = (amountKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const balStr = (res.wallet.balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      await notify(user.tgId, `✅ Заявка по реквизитам подтверждена!\nОсновной баланс Fracs пополнен на ${addStr} ₽ (текущий баланс: ${balStr} ₽).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
    return;
  }
  if (item.kind === 'subscription') {
    const days = Math.max(1, Math.min(3650, Math.round(Number(item.meta?.days || 30))));
    const planId = item.meta?.planId || item.itemId || undefined;
    const { user: updated, created } = await adminGrantAtomic(`req-sub:${item.id}`, user, days, planId, days === 30 && giftEligible(user));
    if (days === 30) await maybeSendGift(updated).catch((e) => console.error('[gifts] req grant:', e));
    if (created) {
      await sendBotText(updated.tgId, 'subscription_active', {
        until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'),
        url: `${config.appUrl}/app`,
      }).catch(() => {});
    }
    return;
  }
  if (item.kind === 'tokens') {
    const tokens = Math.round(Number(item.meta?.tokens || 0));
    if (!Number.isSafeInteger(tokens) || tokens < 1) {
      throw Object.assign(new Error('Некорректное количество токенов в заявке.'), { status: 400 });
    }
    const idemKey = `admin-tokens:${item.id}`;
    const inserted = await settingsInsertIfAbsent(idemKey, { userId: user.id, tokens, status: 'pending', at: Date.now() });
    if (inserted) {
      try {
        await aiTokensAdd(user.id, tokens);
        await settingsSet(idemKey, { userId: user.id, tokens, status: 'done', at: Date.now() });
      } catch (e) {
        await settingsSet(idemKey, { userId: user.id, tokens, status: 'done_error_check', at: Date.now() }).catch(() => {});
        throw e;
      }
      await Promise.all([
        refundBudgetWindow(`ai-cx-day:${user.id}`, 10_000),
        refundBudgetWindow(`ai-phrase-day:${user.id}`, 10_000),
      ]).catch(() => {});
      const balance = await aiTokensGet(user.id).catch(() => tokens);
      await sendBotText(user.tgId, 'limits_topup', {
        tokens: tokens.toLocaleString('ru-RU'),
        balance: balance.toLocaleString('ru-RU'),
        url: `${config.appUrl}/app`,
      }).catch(() => {});
    }
    return;
  }
  if (item.kind === 'publication') {
    const count = Math.max(1, Math.min(50, Math.round(Number(item.meta?.count || 1))));
    const res = await grantPublicationCredits(user.id, count, item.id);
    if (!res.alreadyProcessed && user.tgId) {
      await notify(user.tgId, `🌐 Оплата подтверждена! Начислено публикаций сайтов на 30 дней: +${res.granted} (доступно: ${res.balance}).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
    return;
  }
  if (item.kind === 'publication_renew') {
    const slug = typeof item.meta?.slug === 'string' ? item.meta.slug.trim().toLowerCase() : '';
    const days = Math.max(1, Math.min(365, Math.round(Number(item.meta?.days || 30))));
    if (slug && useSupabase && /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) {
      const idemKey = `req-pub-renew:${item.id}`;
      const inserted = await settingsInsertIfAbsent(idemKey, { userId: user.id, slug, days, at: Date.now() });
      if (inserted) {
        const existing = await sb().from('published_sites').select('slug,expires_at').eq('slug', slug).eq('user_id', user.id).maybeSingle();
        if (!existing.error && existing.data) {
          const baseMs = Math.max(Date.now(), Date.parse(String(existing.data.expires_at || '')) || Date.now());
          const nextExpires = new Date(baseMs + days * 86400_000).toISOString();
          const upd = await sb().from('published_sites').update({ expires_at: nextExpires }).eq('slug', slug).eq('user_id', user.id);
          if (upd.error) throw new Error('Не удалось продлить сайт');
          if (user.tgId) {
            await notify(user.tgId, `🌐 Оплата подтверждена! Сайт ${slug}.fracs.pro продлён на ${days} дн. (до ${new Date(nextExpires).toLocaleDateString('ru-RU')}).\nКабинет: ${config.appUrl}/app`).catch(() => {});
          }
          return;
        }
      } else {
        return;
      }
    }
    // Если slug не указан — выдаём 1 публикацию на 30 дней в запас
    const res = await grantPublicationCredits(user.id, 1, item.id);
    if (!res.alreadyProcessed && user.tgId) {
      await notify(user.tgId, `🌐 Оплата продления подтверждена! Начислена +1 публикация сайта на 30 дней (доступно: ${res.balance}).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
    return;
  }
  if (item.kind === 'limits') {
    const extra = Math.max(1, Math.min(1000, Math.round(Number(item.meta?.extraSearches || 20))));
    const res = await grantBonusQuotaTodayIdempotent(user.id, extra, item.id);
    if (!res.alreadyProcessed && user.tgId) {
      await notify(user.tgId, `⚡️ Оплата подтверждена! Начислено +${res.granted} доп. запросов поиска на сегодня (итого доп. лимит: +${res.bonusQuotaToday}).\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
  }
}

adminRouter.get('/requisites', h(async (req, res) => {
  const filter = req.query.status === 'all' ? 'all' : 'pending';
  const list = await listRequisitesRequests(filter);
  const uniqueIds = [...new Set(list.map((r) => r.userId))];
  const usersArr = await Promise.all(uniqueIds.map((id) => getUser(id).catch(() => null)));
  const userMap = new Map<string, User>();
  usersArr.forEach((u, i) => { if (u) userMap.set(uniqueIds[i], u); });
  res.json({
    requests: list.map((r) => {
      const u = userMap.get(r.userId);
      return {
        ...r,
        user: u
          ? {
              id: u.id,
              firstName: u.firstName,
              username: u.username,
              tgId: u.tgId,
              email: u.email,
            }
          : null,
      };
    }),
  });
}));

adminRouter.post('/requisites/approve', h(async (req, res) => {
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (!UUID_RE.test(requestId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор заявки.' });
  }
  const out = await withWalletLock(`req-app:${requestId}`, async () => {
    const item = await getRequisitesRequest(requestId);
    if (!item) {
      throw Object.assign(new Error('Заявка не найдена.'), { status: 404, code: 'not_found' });
    }
    if (item.status !== 'pending') {
      return { approved: false, alreadyProcessed: true, item };
    }
    const user = await getUser(item.userId);
    if (!user) {
      throw Object.assign(new Error('Пользователь не найден.'), { status: 404, code: 'user_not_found' });
    }
    await fulfillRequisitesRequest(item, user);
    const resolved = await resolveRequisitesRequest(item.id, 'approved');
    return { approved: resolved.changed, alreadyProcessed: !resolved.changed, item: resolved.item || item };
  });
  res.json({ ok: true, ...out });
}));

adminRouter.post('/requisites/decline', h(async (req, res) => {
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (!UUID_RE.test(requestId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор заявки.' });
  }
  const resDecline = await resolveRequisitesRequest(requestId, 'declined');
  if (!resDecline.item) {
    return void res.status(404).json({ error: 'not_found', message: 'Заявка не найдена.' });
  }
  res.json({ ok: true, declined: resDecline.changed, item: resDecline.item });
}));

adminRouter.post('/publication/grant', h(async (req, res) => {
  const count = req.body?.count == null ? 1 : Math.round(Number(req.body.count));
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId : '';
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return void res.status(400).json({ error: 'bad_count', message: 'Количество публикаций: от 1 до 50.' });
  }
  if (!UUID_RE.test(requestId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор операции.' });
  }
  const user = await locateUser(req.body);
  if (!user) {
    return void res.status(404).json({ error: 'user_not_found', message: 'Пользователь не найден — пусть сначала войдёт в кабинет.' });
  }
  try {
    const result = await grantPublicationCredits(user.id, count, requestId);
    const aiBalance = await aiTokensGet(user.id).catch(() => 0);
    if (!result.alreadyProcessed && user.tgId) {
      try {
        await notify(user.tgId, `🌐 Начислено публикаций сайтов на 30 дней: +${result.granted} (доступно: ${result.balance}).\nОткрыть кабинет: ${config.appUrl}/app`);
      } catch { /* уведомление не критично */ }
    }
    res.json({
      ok: true,
      user: { ...publicUser(user, aiBalance), publicationCredits: result.balance },
      granted: result.granted,
      alreadyProcessed: result.alreadyProcessed,
      publicationCredits: result.balance,
    });
  } catch (e: any) {
    if (e?.status) return void res.status(e.status).json({ error: 'publication_grant_failed', message: e.message });
    throw e;
  }
}));

adminRouter.post('/potok/access', h(async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return void res.status(400).json({error:'bad_access'});
  const user = await locateUser(req.body);
  if (!user) return void res.status(404).json({error:'user_not_found',message:'Пользователь не найден.'});
  await setPotokAccess(user.id, req.body.enabled);
  if (req.body.enabled && user.tgId) {
    try { await notify(user.tgId, `🎓 Вам открыт доступ к курсу «Поток V2»!\nКабинет: ${config.appUrl}/app`); } catch { /* уведомление не критично */ }
  }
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
  if (!UUID_RE.test(requestId)) return void res.status(400).json({error:'bad_request_id'});
  const {user:updated} = await adminGrantAtomic(`miniapp:${requestId}`,user,days,planId,days === 30 && giftEligible(user));
  if (days === 30) await maybeSendGift(updated).catch((e) => console.error('[gifts] admin grant:', e));
  const [balance, publicationCredits] = await Promise.all([
    aiTokensGet(updated.id).catch(() => 0),
    getPublicationCredits(updated.id).catch(() => 0),
  ]);
  try {
    // У email-аккаунта (tgId = null) уведомление в Telegram не уйдёт — notify молча пропустит.
    await sendBotText(updated.tgId, 'subscription_active', { until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'), url: `${config.appUrl}/app` });
  } catch {
    /* уведомление не критично */
  }
  res.json({ user: { ...publicUser(updated, balance), publicationCredits } });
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
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (requestId && !UUID_RE.test(requestId)) {
    return void res.status(400).json({ error: 'bad_request_id', message: 'Некорректный идентификатор операции.' });
  }
  const user = await locateUser(req.body);
  if (!user) {
    return void res.status(404).json({ error: 'user_not_found', message: 'Пользователь не найден — пусть сначала войдёт в кабинет (Telegram или код с почты).' });
  }
  if (requestId) {
    const idemKey = `admin-tokens:${requestId}`;
    const inserted = await settingsInsertIfAbsent(idemKey, { userId: user.id, tokens: rawTokens, status: 'pending', at: Date.now() });
    if (!inserted) {
      const prev = await settingsGet<{ userId: string; tokens: number; status?: string }>(idemKey);
      if (!prev || prev.userId !== user.id || prev.tokens !== rawTokens) {
        return void res.status(409).json({ error: 'request_mismatch', message: 'Идентификатор операции уже использован с другими параметрами.' });
      }
      if (prev.status === 'pending') {
        return void res.status(409).json({ error: 'request_in_progress', message: 'Операция уже выполняется — проверьте баланс пользователя.' });
      }
      const balance = await aiTokensGet(user.id);
      return void res.json({ user: publicUser(user, balance), granted: 0, alreadyProcessed: true, tokenBalance: balance });
    }
    try {
      await aiTokensAdd(user.id, rawTokens);
      await settingsSet(idemKey, { userId: user.id, tokens: rawTokens, status: 'done', at: Date.now() });
    } catch (e) {
      await settingsSet(idemKey, { userId: user.id, tokens: rawTokens, status: 'done_error_check', at: Date.now() }).catch(() => {});
      throw e;
    }
  } else {
    await aiTokensAdd(user.id, rawTokens);
  }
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
  res.json({ user: publicUser(user, balance), granted: rawTokens, alreadyProcessed: false, tokenBalance: balance });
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
  if (b.priceRub !== '' && b.priceRub != null && Number.isFinite(Number(b.priceRub))) {
    patch.priceRub = Math.min(10_000_000, Math.max(0, Math.round(Number(b.priceRub))));
  }
  if (b.days !== '' && b.days != null && Number.isFinite(Number(b.days))) {
    patch.days = Math.min(3650, Math.max(1, Math.round(Number(b.days))));
  }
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
    get:['/tasks','/users','/token-packs','/plans','/training','/channels','/promocodes','/stars','/texts','/emoji-pack','/broadcast/audience','/market/topups','/market/payment-reviews','/requisites'],
    post:['/wallet/adjust','/limits/grant','/publication/grant','/publication/renew','/potok/access','/requisites/approve','/requisites/decline','/market/lookup','/market/topup','/market/topups/approve','/market/topups/decline','/market/payment-reviews/resolve','/tasks/create','/tasks/active','/grant','/revoke','/tokens/grant','/plan','/plans/reset','/training/save','/training/delete','/channels','/channels/check','/promocodes/save','/promocodes/delete','/promocodes/toggle','/stars/topup','/texts/save'],
  };
  if (!allowed[method]?.includes(route)) throw new Error('Недопустимая операция');
  const layer=(adminRouter as any).stack.find((x:any)=>x.route?.path===route && x.route.methods[method]);
  const handler=layer?.route?.stack?.[0]?.handle;
  if (!handler) throw new Error('Операция недоступна');
  const query = method === 'get' && body && typeof body === 'object' ? body : {};
  return new Promise((resolve,reject)=>{
    let status=200, done=false;
    const timer=setTimeout(()=>{if(!done){done=true; reject(new Error('Превышено время ожидания'));}},30000);
    const response:any={status(n:number){status=n;return this;},json(data:any){if(!done){done=true;clearTimeout(timer);resolve({status,data});}return this;}};
    const request:any={body,query,params:{},get:()=>''};
    try { handler(request,response,(err:any)=>{if(!done){done=true;clearTimeout(timer);reject(err||new Error('Пустой ответ'));}}); }
    catch(e) { if(!done){done=true;clearTimeout(timer);reject(e);} }
  });
}
adminRouter.post('/traffic/status',h(async(req,res)=>{
 const r=await sb().rpc('traffic_set_status',{p_id:String(req.body?.id||''),p_status:String(req.body?.status||'')});
 if(r.error||!r.data)return void res.status(400).json({message:'Статус изменить нельзя.'});
 res.json({ok:true});
}));
adminRouter.get('/traffic/orders',h(async(_req,res)=>{
 const result=await sb().from('traffic_orders').select('id,status,paid_kopecks,request_id,user_id,title,chat_id,settings,unit_rub,total_rub,created_at,invite_link,traffic_participants(count)').order('created_at',{ascending:false}).limit(100);
 if(result.error)throw new Error('traffic inbox unavailable');
 res.json({orders:result.data});
}));

