import type { Request, Response } from 'express';
import { config } from './config.ts';
import { cleanup, markReminded, usersToRemind } from './db.ts';
import { notify } from './bot.ts';
import { botText } from './botTexts.ts';
import { safeEqual } from './util.ts';

/**
 * Раз в час/сутки (cron-job.org): чистит просроченные токены, лимиты и старые поиски,
 * напоминает в Telegram о скором окончании подписки.
 * Авторизация: заголовок  Authorization: Bearer <CRON_SECRET>
 */
export async function cronHandler(req: Request, res: Response) {
  const got = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!config.cronSecret || !safeEqual(got, config.cronSecret)) return void res.status(401).json({ error: 'unauthorized' });

  await cleanup(config.searchRetentionDays);

  let reminded = 0, blocked = 0;
  for (const u of await usersToRemind()) {
    const left = Math.max(1, Math.ceil((Date.parse(u.subscriptionUntil!) - Date.now()) / 86400_000));
    const ok = await notify(u.tgId, await botText('subscription_expiring', { days: String(left), until: new Date(u.subscriptionUntil!).toLocaleDateString('ru-RU'), url: `${config.appUrl}/app` }));
    // Помечаем в любом случае — иначе заблокировавший бот юзер будет ретраиться каждый запуск cron.
    await markReminded(u.id, u.subscriptionUntil!);
    if (ok) reminded++; else blocked++;
    // Telegram Bot API: 30 msg/sec на бота. Спим 35мс между отправками, чтобы не словить 429 на большой базе.
    await new Promise((r) => setTimeout(r, 35));
  }
  res.json({ ok: true, reminded, blocked });
}
