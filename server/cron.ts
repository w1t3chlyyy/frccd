import type { Request, Response } from 'express';
import { canAccessNewFeatures, config } from './config.ts';
import {
  cleanup,
  extendSubscription,
  getPlans,
  getUser,
  isAdminTg,
  isSubscribed,
  markReminded,
  sb,
  settingsInsertIfAbsent,
  useSupabase,
  usersToRemind,
} from './db.ts';
import { sendBotText } from './bot.ts';
import { safeEqual } from './util.ts';
import { pingCrm } from './crm.ts';
import { drainGifts } from './gifts.ts';
import { drainBroadcast } from './broadcast.ts';
import { drainTaskNotifications } from './tasks.ts';
import {
  awardReferralCommission,
  creditWallet,
  debitWallet,
  getWallet,
  PUBLICATION_RENEW_PRICE_RUB,
} from './wallet.ts';

const fmtRub = (kopecks: number) =>
  new Intl.NumberFormat('ru-RU', { minimumFractionDigits: kopecks % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(kopecks / 100);

async function processUnifiedSiteRenewals(): Promise<{ warned: number; renewed: number }> {
  if (!useSupabase || process.env.FRACS_PUBLISH_ENABLED !== 'true') return { warned: 0, renewed: 0 };
  const c = sb();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const in24hIso = new Date(nowMs + 86400_000).toISOString();
  let warned = 0;
  let renewed = 0;

  // 1) Предупреждение в боте за 24 часа до окончания срока сайта.
  const expiring = await c
    .from('published_sites')
    .select('slug,user_id,expires_at')
    .gt('expires_at', nowIso)
    .lte('expires_at', in24hIso)
    .limit(200);
  if (!expiring.error && Array.isArray(expiring.data)) {
    const renewKopecks = PUBLICATION_RENEW_PRICE_RUB * 100;
    for (const site of expiring.data as any[]) {
      const slug = String(site.slug || '');
      const userId = String(site.user_id || '');
      const expiresAt = String(site.expires_at || '');
      if (!slug || !userId || !expiresAt) continue;
      const user = await getUser(userId);
      if (!user || !user.tgId || !canAccessNewFeatures(user)) continue;
      const claimed = await settingsInsertIfAbsent(`site-warn-24h:${slug}:${expiresAt}`, { at: nowMs });
      if (!claimed) continue;
      const wallet = await getWallet(user.id);
      const okBalance = wallet.balanceKopecks >= renewKopecks;
      const status = okBalance
        ? 'Средств достаточно — продление выполнится автоматически.'
        : 'Недостаточно средств — пополните основной баланс, чтобы сайт не остановился.';
      const sent = await sendBotText(user.tgId, 'site_expiring_24h', {
        slug,
        until: new Date(expiresAt).toLocaleDateString('ru-RU'),
        price: String(PUBLICATION_RENEW_PRICE_RUB),
        balance: fmtRub(wallet.balanceKopecks),
        status,
        url: `${config.appUrl}/app?tab=publication`,
      });
      if (sent) warned++;
      await new Promise((r) => setTimeout(r, 35));
    }
  }

  // 2) Автопродление истёкших сайтов с основного баланса (ДО удаления в cleanup).
  const expired = await c
    .from('published_sites')
    .select('slug,user_id,expires_at')
    .lte('expires_at', nowIso)
    .limit(200);
  if (!expired.error && Array.isArray(expired.data)) {
    const renewKopecks = PUBLICATION_RENEW_PRICE_RUB * 100;
    for (const site of expired.data as any[]) {
      const slug = String(site.slug || '');
      const userId = String(site.user_id || '');
      const expiresAt = String(site.expires_at || '');
      if (!slug || !userId || !expiresAt) continue;
      const user = await getUser(userId);
      if (!user || !canAccessNewFeatures(user)) continue;
      const wallet = await getWallet(user.id);
      if (wallet.balanceKopecks < renewKopecks) continue;
      const idemKey = `site-autorenew:${slug}:${expiresAt}`;
      const claimed = await settingsInsertIfAbsent(idemKey, { at: nowMs });
      if (!claimed) continue;
      const title = `Автопродление сайта ${slug}.fracs.pro (30 дн.)`;
      try {
        await debitWallet(user.id, renewKopecks, 'purchase_publication', title, idemKey, slug);
      } catch {
        continue;
      }
      const nextExpires = new Date(Math.max(nowMs, Date.parse(expiresAt)) + 30 * 86400_000).toISOString();
      const upd = await c
        .from('published_sites')
        .update({ expires_at: nextExpires })
        .eq('slug', slug)
        .eq('user_id', user.id);
      if (upd.error) {
        await creditWallet(user.id, renewKopecks, 'refund', `Возврат: ${title}`, `${idemKey}:refund`, slug).catch(() => {});
        console.error('[cron] site autorenew update failed:', upd.error.message);
        continue;
      }
      renewed++;
      await awardReferralCommission(user.id, renewKopecks, title, idemKey).catch((e) => console.error('[ref] site renew:', e));
      if (user.tgId) {
        await sendBotText(user.tgId, 'site_renewed', {
          slug,
          until: new Date(nextExpires).toLocaleDateString('ru-RU'),
          price: String(PUBLICATION_RENEW_PRICE_RUB),
          url: `${config.appUrl}/app?tab=publication`,
        }).catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 35));
    }
  }
  return { warned, renewed };
}

async function processUnifiedSubscriptionWarningsAndRenewals(): Promise<{ warned: number; renewed: number }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const in24hIso = new Date(nowMs + 86400_000).toISOString();
  const minus48hIso = new Date(nowMs - 2 * 86400_000).toISOString();
  const plans = await getPlans();
  let warned = 0;
  let renewed = 0;

  if (!useSupabase) return { warned: 0, renewed: 0 };

  // 1) Предупреждение за 24 часа о предстоящем списании за подписку с общего баланса.
  const soonRes = await sb()
    .from('users')
    .select('id,tg_id,subscription_until,plan_id')
    .gt('subscription_until', nowIso)
    .lte('subscription_until', in24hIso)
    .limit(300);
  if (!soonRes.error && Array.isArray(soonRes.data)) {
    for (const row of soonRes.data as any[]) {
      const tgId = row.tg_id != null ? Number(row.tg_id) : null;
      if (isAdminTg(tgId)) continue;
      const user = await getUser(String(row.id));
      if (!user || isAdminTg(user.tgId) || !user.tgId || !canAccessNewFeatures(user) || !isSubscribed(user)) continue;
      const until = user.subscriptionUntil || '';
      const untilMs = Date.parse(until);
      if (!Number.isFinite(untilMs) || untilMs <= nowMs || untilMs > nowMs + 86400_000) continue;
      const rawPlanId = user.planId || row.plan_id || 'start';
      const resolvedPlanId = rawPlanId === 'month' || rawPlanId === 'quarter' ? 'start' : rawPlanId;
      const plan = plans.find((p) => p.id === resolvedPlanId);
      if (!plan) continue;
      const claimed = await settingsInsertIfAbsent(`sub-warn-24h:${user.id}:${until}`, { at: nowMs });
      if (!claimed) continue;
      const wallet = await getWallet(user.id);
      const priceKopecks = plan.priceRub * 100;
      const okBalance = wallet.balanceKopecks >= priceKopecks;
      const status = okBalance
        ? 'Средств достаточно — подписка продлится автоматически.'
        : 'Недостаточно средств — пополните основной баланс, чтобы не потерять доступ.';
      const sent = await sendBotText(user.tgId, 'charge_warning_24h', {
        plan: plan.title,
        until: new Date(until).toLocaleDateString('ru-RU'),
        price: String(plan.priceRub),
        balance: fmtRub(wallet.balanceKopecks),
        status,
        url: `${config.appUrl}/app`,
      });
      if (sent) warned++;
      await new Promise((r) => setTimeout(r, 35));
    }
  }

  // 2) Автопродление недавно истёкшей подписки (в окне 48 ч) с основного баланса.
  const expRes = await sb()
    .from('users')
    .select('id,tg_id,subscription_until,plan_id')
    .lte('subscription_until', nowIso)
    .gte('subscription_until', minus48hIso)
    .limit(200);
  if (!expRes.error && Array.isArray(expRes.data)) {
    for (const row of expRes.data as any[]) {
      const tgId = row.tg_id != null ? Number(row.tg_id) : null;
      if (isAdminTg(tgId)) continue;
      const user = await getUser(String(row.id));
      // getUser может активировать отложенную награду; если подписка уже активна — не списываем повторно.
      if (!user || isAdminTg(user.tgId) || !canAccessNewFeatures(user) || isSubscribed(user)) continue;
      const until = String(user.subscriptionUntil || row.subscription_until || '');
      const rawPlanId = user.planId || row.plan_id || 'start';
      const resolvedPlanId = rawPlanId === 'month' || rawPlanId === 'quarter' ? 'start' : rawPlanId;
      const plan = plans.find((p) => p.id === resolvedPlanId);
      if (!plan || !until) continue;
      const priceKopecks = plan.priceRub * 100;
      const wallet = await getWallet(user.id);
      if (wallet.balanceKopecks < priceKopecks) continue;
      const idemKey = `sub-autorenew:${user.id}:${until}`;
      const claimed = await settingsInsertIfAbsent(idemKey, { at: nowMs });
      if (!claimed) continue;
      const title = `Автопродление подписки: ${plan.title}`;
      try {
        await debitWallet(user.id, priceKopecks, 'purchase_subscription', title, idemKey, plan.id);
      } catch {
        continue;
      }
      try {
        const updated = await extendSubscription(user.id, plan.days, plan.id);
        renewed++;
        await awardReferralCommission(user.id, priceKopecks, title, idemKey).catch((e) => console.error('[ref] sub renew:', e));
        if (updated.tgId) {
          await sendBotText(updated.tgId, 'subscription_active', {
            until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'),
            url: `${config.appUrl}/app`,
          }).catch(() => {});
        }
      } catch (e) {
        await creditWallet(user.id, priceKopecks, 'refund', `Возврат: ${title}`, `${idemKey}:refund`, plan.id).catch(() => {});
        console.error('[cron] sub autorenew failed:', e);
      }
      await new Promise((r) => setTimeout(r, 35));
    }
  }
  return { warned, renewed };
}

/**
 * Раз в час (cron-job.org для Vercel; встроенный таймер в dev-server.ts для VPS):
 * чистит просроченные токены, лимиты и старые поиски, напоминает в Telegram о скором
 * окончании подписки (за 3 дня, один раз — дедупликация по expiry_notified_for),
 * а также предупреждает за 24 часа и автоматически продлевает подписки и сайты с единого баланса.
 * HTTP-вызов: GET /api/cron/cleanup с заголовком  Authorization: Bearer <CRON_SECRET>
 */
export async function runCronJobs(): Promise<{ reminded: number; blocked: number; warned24h: number; renewed: number }> {
  // Повтор отложенных событий CRM не мешает прочим задачам cron.
  await pingCrm({ drain: true });
  await drainGifts().catch((e) => console.error('[gifts] cron:', e));
  await drainBroadcast().catch((e) => console.error('[broadcast] cron:', e));
  await drainTaskNotifications().catch((e) => console.error('[tasks] cron:', e));

  // Сначала предупреждаем и продлеваем сайты/подписки с единого баланса — до удаления просроченных сайтов в cleanup().
  const siteStats = await processUnifiedSiteRenewals().catch((e) => {
    console.error('[cron] site renewals:', e);
    return { warned: 0, renewed: 0 };
  });
  const subStats = await processUnifiedSubscriptionWarningsAndRenewals().catch((e) => {
    console.error('[cron] sub renewals:', e);
    return { warned: 0, renewed: 0 };
  });

  await cleanup(config.searchRetentionDays);

  let reminded = 0, blocked = 0;
  for (const u of await usersToRemind()) {
    const left = Math.max(1, Math.ceil((Date.parse(u.subscriptionUntil!) - Date.now()) / 86400_000));
    const ok = await sendBotText(u.tgId, 'remind', {
      days: String(left),
      date: new Date(u.subscriptionUntil!).toLocaleDateString('ru-RU'),
      url: `${config.appUrl}/app`,
    });
    // Помечаем в любом случае — иначе заблокировавший бот юзер будет ретраиться каждый запуск cron.
    await markReminded(u.id, u.subscriptionUntil!);
    if (ok) reminded++; else blocked++;
    // Telegram Bot API: 30 msg/sec на бота. Спим 35мс между отправками, чтобы не словить 429 на большой базе.
    await new Promise((r) => setTimeout(r, 35));
  }
  const warned24h = siteStats.warned + subStats.warned;
  const renewed = siteStats.renewed + subStats.renewed;
  if (reminded || blocked || warned24h || renewed) {
    console.log(`[cron] напоминаний: ${reminded}, заблокировавших: ${blocked}, предупреждений за 24ч: ${warned24h}, автопродлений: ${renewed}`);
  }
  return { reminded, blocked, warned24h, renewed };
}

/** HTTP-ручка для cron-job.org (Vercel) — там своего таймера нет. */
export async function cronHandler(req: Request, res: Response) {
  const got = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!config.cronSecret || !safeEqual(got, config.cronSecret)) return void res.status(401).json({ error: 'unauthorized' });
  const { reminded, blocked, warned24h, renewed } = await runCronJobs();
  res.json({ ok: true, reminded, blocked, warned24h, renewed });
}
