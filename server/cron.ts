import type { Request, Response } from 'express';
import { config } from './config.ts';
import { cleanup, markReminded, usersToRemind } from './db.ts';
import { sendBotText } from './bot.ts';
import { safeEqual } from './util.ts';
import { pingCrm } from './crm.ts';
import { drainGifts } from './gifts.ts';
import { drainBroadcast } from './broadcast.ts';
import { drainTaskNotifications } from './tasks.ts';

/**
 * Раз в час (cron-job.org для Vercel; встроенный таймер в dev-server.ts для VPS):
 * чистит просроченные токены, лимиты и старые поиски, напоминает в Telegram о скором
 * окончании подписки (за 3 дня, один раз — дедупликация по expiry_notified_for).
 * HTTP-вызов: GET /api/cron/cleanup с заголовком  Authorization: Bearer <CRON_SECRET>
 */
export async function runCronJobs(): Promise<{ reminded: number; blocked: number }> {
  // Повтор отложенных событий CRM не мешает прочим задачам cron.
  await pingCrm({drain:true});
  await drainGifts().catch(e => console.error("[gifts] cron:",e));
  await drainBroadcast().catch(e => console.error("[broadcast] cron:",e));
  await drainTaskNotifications().catch(e => console.error("[tasks] cron:",e));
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
  if (reminded || blocked) console.log(`[cron] напоминаний: ${reminded}, заблокировавших бота: ${blocked}`);
  return { reminded, blocked };
}

/** HTTP-ручка для cron-job.org (Vercel) — там своего таймера нет. */
export async function cronHandler(req: Request, res: Response) {
  const got = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!config.cronSecret || !safeEqual(got, config.cronSecret)) return void res.status(401).json({ error: 'unauthorized' });
  const { reminded, blocked } = await runCronJobs();
  res.json({ ok: true, reminded, blocked });
}
