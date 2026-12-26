import {sb as trafficDb,useSupabase as trafficDbEnabled} from './db.ts';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { config, loadTokenPacks } from './config.ts';
import {
  bindLoginToken, createLoginToken, upsertTgUser, findUser, getUser, extendSubscription, setSubscription, listRecentUsers, isSubscribed, isAdminTg,
  setBusinessConnection, clearBusinessConnection, recordBusinessIncoming,
  getPlans, updatePlan, resetPlans, getTraining, addLesson, updateLesson, deleteLesson, getRequiredChannels, getRequiredChatIds, migrateRequiredChannel, findRequiredChannel, type RequiredChannel,
  aiTokensGet, aiTokensAdd, refundBudgetWindow, settingsGet, settingsSet, manualPaidGrant, adminGrantAtomic, giftRetryFailed,
  hasPotokAccess, setPotokAccess, getPublicationCredits, grantPublicationCredits, listMarketBalances,
  type User,
} from './db.ts';
import { creditWallet, getBonusQuotaToday, getWallet } from './wallet.ts';
import { onStarsPaid, onOwnerHeartPaid, OWNER_HEART_PAYLOAD, giftEligible, maybeSendGift } from './gifts.ts';
import { randomToken, safeEqual, sleep } from './util.ts';
import { handleTaskCallback, handleTaskRejectionText } from './tasks.ts';
import { handleTaskAi } from './taskAi.ts';
import { broadcastInput, broadcastCallback } from './broadcastBot.ts';
import { handleAdminAi, handleAdminAiCallback } from './adminAi.ts';
import { BOT_TEXTS, getBotTemplate, saveBotTemplate, renderBotTemplate } from './botTexts.ts';
import { addSiteReview } from './reviews.ts';

let botUsername = config.botUsername;

/** Username бота: из TELEGRAM_BOT_USERNAME, иначе один раз спрашиваем у Telegram и кэшируем. */
export async function getBotUsername(): Promise<string> {
  if (botUsername || !config.botToken) return botUsername;
  const me = await tg('getMe');
  if (me.ok) botUsername = me.result.username;
  return botUsername;
}

export async function tg(method: string, body: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<any> {
  const r = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return r.json();
}

export async function notify(tgId: number | null, text: string, extra: Record<string, unknown> = {}): Promise<boolean> {
  // Аккаунт без Telegram (вход по email-коду) уведомить некуда — молча пропускаем.
  if (tgId == null || !config.botToken) return false;
  try {
    const r = await tg('sendMessage', { chat_id: tgId, text, ...extra });
    if (r && r.ok === false) {
      // 403 — юзер заблокировал бота; 429 — Telegram rate limit. Не ретраим: markReminded сработает в любом случае,
      // чтобы cron не пытался снова слать заблокированному юзеру каждые N часов.
      if (r.error_code === 403) console.warn(`[bot] user ${tgId} blocked the bot — skip future notifies`);
      else if (r.error_code === 429) console.warn(`[bot] TG rate limited, retry_after=${r.parameters?.retry_after}s`);
      return false;
    }
    return true;
  } catch (e) {
    console.error('[bot] sendMessage', e);
    return false;
  }
}

/** У каждого важного сообщения бота — свой баннер.
 *  kind: 'start' — приветствие /start (PNG, отправляется через sendPhoto),
 *  'mail' — отчёт о рассылке открыток (PNG, sendPhoto), 'base' — «Новая карточка в Базе» (PNG, sendPhoto).
 *  URL баннера: env BOT_BANNER_START_URL / BOT_BANNER_MAIL_URL / BOT_BANNER_BASE_URL (HTTPS-ссылка),
 *  иначе файл из public/, деплоящегося вместе с сайтом:
 *  banner-start.png (для /start) / banner-mail.png / banner-base.png. */
export type BotBannerKind = 'start' | 'mail' | 'base';

/** Кэш Telegram: картинка кешируется по URL — замена файла по тому же
 *  адресу не подхватится, бот будет слать старую. Поэтому к URL добавляется версия:
 *  env BOT_BANNER_VERSION, а по умолчанию — время старта процесса (после каждого
 *  рестарта Telegram перекачает картинку заново). */
const BOOT_V = String(Math.floor(Date.now() / 1000));

export function botBannerUrl(kind: BotBannerKind): string {
  const byEnv = kind === 'start' ? config.bannerStartUrl
    : kind === 'mail' ? config.bannerMailUrl
      : config.bannerBaseUrl;
  const file = kind === 'start' ? 'banner-start.png'
    : kind === 'mail' ? 'banner-mail.png'
      : 'banner-base.png';
  const url = (byEnv || `${publicUrl()}/${file}`).trim();
  const v = config.bannerVersion || BOOT_V;
  if (!v || /(^|[?&])v=/.test(url)) return url; // версия уже зашита в ссылку вручную
  return url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(v);
}

/** Сообщение с баннером: sendPhoto (фото сверху + текст в подписи); при сбое — обычный текст.
 *  Подпись Telegram ограничена 1024 символами: длинный текст уходит отдельным сообщением. */
export async function notifyWithBanner(tgId: number | null, text: string, extra: Record<string, unknown> = {}, kind: BotBannerKind = 'start', entities?: Record<string, unknown>[]): Promise<boolean> {
  if (tgId == null || !config.botToken) return false;
  const url = botBannerUrl(kind);
  const fits = text.length <= 1024; // лимит подписи в Telegram
  const withEnt = (e: Record<string, unknown>[]) => (e.length ? { caption_entities: e, entities: e } : {});
  if (url) {
    try {
      // Все баннеры — PNG, уходят через sendPhoto.
      const method = 'sendPhoto';
      const mediaField = 'photo';
      const r = await tg(method, fits
        ? { chat_id: tgId, [mediaField]: url, caption: text, ...withEnt(entities || []), ...extra }
        : { chat_id: tgId, [mediaField]: url });
      if (r && r.ok) {
        if (!fits) return await notify(tgId, text, { ...extra, ...(entities?.length ? { entities } : {}) });
        return true;
      }
      // Баннер недоступен (не загружен в public/, неверный URL и т.п.) — молча уходим в текст.
      console.warn(`[bot] ${method} banner failed:`, r?.description || r?.error_code || r);
    } catch (e: any) {
      console.warn(`[bot] sendPhoto banner failed:`, e?.message || e);
    }
  }
  return notify(tgId, text, { ...extra, ...(entities?.length ? { entities } : {}) });
}

/** sendPhoto через Telegram Business: бот шлёт открытку (PNG) от имени пользователя
 *  в выбранный чат. businessConnectionId — из users.business_connection_id (webhook
 *  update.business_connection). chatId — получатель (@username или числовой id).
 *  photo — Buffer PNG (postcard.png из cards.postcard_data). */
export async function businessSendPhoto(businessConnectionId: string, chatId: string, png: Buffer, caption: string): Promise<{ ok: boolean; error?: string; error_code?: number }> {
  if (!config.botToken || !businessConnectionId) return { ok: false, error: 'no_business_connection' };
  try {
    const form = new FormData();
    form.append('business_connection_id', businessConnectionId);
    form.append('chat_id', chatId);
    form.append('caption', caption);
    form.append('photo', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'postcard.png');
    const r = await fetch(`https://api.telegram.org/bot${config.botToken}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const j = await r.json();
    return { ok: !!j.ok, error: j.description, error_code: j.error_code };
  } catch (e: any) {
    console.error('[bot] businessSendPhoto', e);
    return { ok: false, error: 'delivery_unknown' };
  }
}

/** sendMessage через Telegram Business — fallback, если открытки ещё нет (макет не собран):
 *  шлём шаблонный текст + ссылку на видеообзор (fracs.pro/v/<slug>). */
export async function businessSendMessage(businessConnectionId: string, chatId: string, text: string): Promise<{ ok: boolean; error?: string; error_code?: number }> {
  if (!config.botToken || !businessConnectionId) return { ok: false, error: 'no_business_connection' };
  try {
    const j = await tg('sendMessage', { business_connection_id: businessConnectionId, chat_id: chatId, text }, 15_000);
    return { ok: !!j.ok, error: j.description, error_code: j.error_code };
  } catch (e: any) {
    console.error('[bot] businessSendMessage', e);
    return { ok: false, error: 'delivery_unknown' };
  }
}

/** chat_id для Telegram API: числовой ID -> number, username -> '@username'.
 *  Без '@' Telegram отвечает «chat not found» для публичных каналов/групп. */
export function tgChatRef(chat: string): number | string {
  const v = String(chat || '').trim().replace(/^@/, '');
  return /^-?\d+$/.test(v) ? Number(v) : '@' + v;
}

let botIdCache = 0;
async function getBotId(): Promise<number> {
  if (botIdCache || !config.botToken) return botIdCache;
  const me = await tg('getMe');
  if (me.ok) botIdCache = me.result.id;
  return botIdCache;
}

/** Разрешить идентификатор канала (@username или -100… ID) через getChat и проверить,
 *  что бот — админ (иначе getChatMember чужих пользователей не сработает).
 *  Используется админкой для валидации канала перед сохранением. */
export async function resolveChannel(ch: string): Promise<{
  ok: boolean; id?: string; title?: string; username?: string; type?: string; botIsAdmin?: boolean; canInvite?: boolean; error?: string;
}> {
  const id = String(ch || '').trim().replace(/^@/, '');
  if (!id) return { ok: false, error: 'empty' };
  try {
    const chat = await tg('getChat', { chat_id: tgChatRef(id) });
    if (!chat.ok) return { ok: false, id, error: chat.description || 'канал не найден или бот не участник' };
    const r = chat.result;
    const bid = await getBotId();
    let botIsAdmin = false;
    let canInvite = false;
    if (bid) {
      const m = await tg('getChatMember', { chat_id: r.id ?? tgChatRef(id), user_id: bid }).catch(() => null as any);
      const st = m?.result?.status;
      botIsAdmin = st === 'administrator' || st === 'creator';
      canInvite = st === 'creator' || (st === 'administrator' && m?.result?.can_invite_users !== false);
    }
    return {
      ok: true,
      id: String(r.id ?? id),
      title: r.title || (r.username ? '@' + r.username : id),
      username: r.username ? '@' + r.username : '',
      type: r.type,
      botIsAdmin,
      canInvite,
    };
  } catch (e: any) {
    return { ok: false, id, error: e?.message || 'не удалось разрешить канал' };
  }
}

/* ── обязательные подписки на каналы (гейт перед активацией кабинета) ── */

// Кэш результатов проверки (tgId -> {at, ok}), TTL 60с: getChatMember на каждый запрос — дорого.
const subsCache = new Map<number, { at: number; ok: boolean }>();
const SUBS_TTL = 60_000;

/** true — пользователь подписан на все обязательные каналы/группы (или список пуст / это админ).
 *  Экспортируется: cabinet и программа тоже проверяют подписки на каждом действии.
 *  Список берётся из БД (getRequiredChatIds) — редактируется из админки.
 *  Важно: tg() НЕ бросает исключение при ошибке API (возвращает {ok:false}) — ошибка
 *  «бот не админ в канале / канал не найден» не приравнивается к «не подписан»,
 *  иначе один непроверяемый канал навсегда блокирует всех пользователей. */
export async function checkChannelSubs(tgId: number | null): Promise<boolean> {
  // Аккаунт без Telegram (вход по email-коду) проверять нечем — не блокируем.
  if (tgId == null) return true;
  const entries = await getRequiredChannels();
  if (!entries.length) return true;
  if (config.adminTgId > 0 && tgId === config.adminTgId) return true;
  const c = subsCache.get(tgId);
  if (c && Date.now() - c.at < SUBS_TTL) return c.ok;

  // Все чаты проверяем параллельно; сбой одного (сеть/таймаут/бот не админ) не должен
  // ни пропускать, ни блокировать остальные.
  const results = await Promise.all(entries.map(async (e) => {
    try {
      let r = await tg('getChatMember', { chat_id: tgChatRef(e.chat), user_id: tgId });
      // Группа стала супергруппой — ID сменился: подхватываем новый и сохраняем в списке.
      const migrated = r?.ok === false ? r.parameters?.migrate_to_chat_id : null;
      if (migrated) {
        await migrateRequiredChannel(e.chat, String(migrated)).catch(() => {});
        r = await tg('getChatMember', { chat_id: migrated, user_id: tgId });
      }
      if (r?.ok === false) {
        console.warn(`[bot] checkChannelSubs: getChatMember ${e.chat} failed: ${r.description || r.error_code}`);
        return 'error' as const;
      }
      const st = r?.result?.status;
      if (st === 'creator' || st === 'administrator' || st === 'member') return 'in' as const;
      // restricted: участник только если is_member (ограниченный вышедший пользователь остаётся restricted)
      if (st === 'restricted') return r.result.is_member === false ? ('out' as const) : ('in' as const);
      return 'out' as const; // left / kicked
    } catch (err) {
      console.warn(`[bot] checkChannelSubs: ${e.chat} network error`, err);
      return 'error' as const;
    }
  }));

  const ok = !results.includes('out');
  const checkFailed = results.includes('error');
  // Непроверяемый чат не равен «не подписан» (иначе он навсегда блокирует всех) — пропускаем его,
  // но такой результат не кэшируем как отрицательный и не кэшируем при сбое вообще.
  if (checkFailed && ok) return true;
  subsCache.set(tgId, { at: Date.now(), ok });
  return ok;
}

/** Сбросить кэш проверки подписок — вызывается при нажатии «Я подписался — проверить»,
 *  чтобы кнопка всегда делала свежую проверку, а не отвечала из кэша (до 60с ложного «не подписан»). */
export function invalidateSubsCache(tgId: number): void {
  subsCache.delete(tgId);
}

/** Админ переслал сообщение из канала/группы — отвечаем числовым ID, названием и типом.
 *  Так в админку можно добавлять закрытые каналы и группы, у которых нет @username:
 *  ID потом вставляется в поле канала (а ссылку-приглашение — в поле «Ссылка-приглашение»). */
async function replyForwardedChatId(chatId: number, fwd: any): Promise<void> {
  const type = String(fwd.type || '');
  const id = String(fwd.id ?? '');
  const kindLabel =
    type === 'channel' ? 'канал' :
    type === 'supergroup' ? 'супергруппа (закрытый канал или большая группа)' :
    type === 'group' ? 'группа' : (type || 'неизвестно');
  const isPrivateChat = !fwd.username;
  const lines = [
    '🆔 Идентификатор чата (скопируйте в админку → Каналы):',
    id,
    '',
    `Название: ${fwd.title || '—'}`,
    `Тип: ${kindLabel}`,
    isPrivateChat
      ? 'Юзернейма нет — закрытый канал/группа: добавьте в админке по этому ID, а пользователям отправьте ссылку-приглашение (укажите её в поле «Ссылка-приглашение»).'
      : `Публичный: можно добавить как @${fwd.username}.`,
    '',
    'Не забудьте добавить бота администратором в этот чат — иначе проверка подписки не сработает.',
  ];
  await notify(chatId, lines.join('\n'));
}

/* ── отслеживание вступлений/выходов в обязательных каналах/группах ──
   Обновления chat_member приходят только если бот — админ в чате (для каналов
   это обязательное условие проверки подписок, для групп — рекомендуемое). */

const MEMBER_STATUSES = ['creator', 'administrator', 'member', 'restricted'];

/** Пользователь вступил/вышел в обязательном канале/группе:
 *  • вышел/отписался — сбрасываем кэш подписок и присылаем окно подписки;
 *    пока не подпишется снова, на любое сообщение в боте будет то же окно (гейт ниже),
 *    а кабинет/программа не пропустят (checkChannelSubs);
 *  • вступил — сбрасываем кэш, чтобы «Я подписался — проверить» не ответил из кэша. */
async function handleChatMemberUpdate(cm: any): Promise<void> {
  const chatId = cm?.chat?.id;
  const userId = Number(cm?.new_chat_member?.user?.id || 0);
  if (!chatId || !userId) return;
  const entry = await findRequiredChannel(cm.chat); // по ID или @username
  if (!entry) return; // чат не входит в обязательные — игнорируем
  const wasMember = MEMBER_STATUSES.includes(String(cm.old_chat_member?.status || 'left'));
  const isMember = MEMBER_STATUSES.includes(String(cm.new_chat_member?.status || 'left'));
  if (wasMember && !isMember) {
    subsCache.delete(userId);
    const what = entry.kind === 'group' ? 'группы' : 'канала';
    const name = entry.title || (entry.chat.startsWith('-') ? '' : '@' + entry.chat);
    await notify(
      userId,
      `⚠️ Вы вышли или отписались от ${what}${name ? ` «${name}»` : ''}.\n\n` +
        `Доступ к кабинету и боту закрыт, пока вы не подпишетесь снова.\n` +
        `Подпишитесь кнопкой ниже, затем нажмите «Я подписался — проверить».`,
      { reply_markup: await subsGateKb('ref', '') },
    );
  } else if (!wasMember && isMember) {
    subsCache.delete(userId);
  }
}

/** Бота исключили из обязательного канала/группы — предупреждаем админа:
 *  без участия бота проверка подписки в этом чате перестанет работать. */
async function handleMyChatMemberUpdate(mcm: any): Promise<void> {
  const chat = mcm?.chat;
  const chatId = chat?.id;
  const now = String(mcm?.new_chat_member?.status || 'left');
  if (!chatId || chat.type === 'private') return;
  const entry = await findRequiredChannel(chat);
  const isIn = MEMBER_STATUSES.includes(now);
  if (!entry) {
    // Бота добавили в новый канал/группу — подсказываем админу ID (особенно для закрытых чатов и групп,
    // откуда сообщение не переслать), чтобы вставить его в админку → Каналы.
    if (isIn && config.adminTgId > 0 && mcm?.from?.id === config.adminTgId) {
      const adm = now === 'administrator';
      await notify(
        config.adminTgId,
        `✅ Бот добавлен: «${chat.title || chat.username || chatId}» (${chat.type}).\n` +
          `ID для админки → Каналы:\n${chatId}\n` +
          (chat.username ? `Публичный: можно указать @${chat.username}.\n` : '') +
          (adm ? '' : '\n⚠️ Бот пока не админ — выдайте права администратора, иначе подписки не проверить.'),
      ).catch(() => {});
    }
    return;
  }
  if (!isIn && config.adminTgId > 0) {
    const what = entry.kind === 'group' ? 'группу' : 'канал';
    const name = entry.title || (entry.chat.startsWith('-') ? entry.chat : '@' + entry.chat);
    await notify(
      config.adminTgId,
      `⚠️ Бот больше не участник обязательного ${what} ${name} (статус: ${now}).\n` +
        `Проверка подписки для него работать не будет — верните бота и выдайте права администратора.`,
    ).catch(() => {});
  } else if (isIn && now !== 'administrator' && config.adminTgId > 0 && chat.type === 'channel') {
    await notify(config.adminTgId, `⚠️ Бот в канале «${entry.title || entry.chat}» не администратор — подписки в каналах проверяются только админом.`).catch(() => {});
  }
}

/** Заявка на вступление по ссылке «с одобрением» в обязательном закрытом канале/группе:
 *  одобряем автоматически — иначе пользователь не станет участником и не пройдёт проверку.
 *  Нужны права админа «приглашать пользователей» и апдейты chat_join_request. */
async function handleJoinRequest(jr: any): Promise<void> {
  const entry = await findRequiredChannel(jr?.chat);
  if (!entry || !jr?.from?.id) return;
  const r = await tg('approveChatJoinRequest', { chat_id: jr.chat.id, user_id: jr.from.id });
  if (r?.ok === false) console.warn(`[bot] approveChatJoinRequest ${jr.chat.id}: ${r.description}`);
  subsCache.delete(jr.from.id);
}

/** URL для кнопки «вступить»: у публичных каналов — t.me/<username>, у закрытых —
 *  ссылка-приглашение из админки (если задана), иначе null (кнопка без ссылки). */
function channelEntryUrl(e: RequiredChannel): string | null {
  if (e.invite) return e.invite;
  if (e.chat.startsWith('-')) return null;
  return `https://t.me/${e.chat}`;
}

/** Текст кнопки в гейте: «Подписаться»/«Вступить» + название (чтобы кнопки различались). */
function channelEntryLabel(e: RequiredChannel): string {
  const verb = e.kind === 'group' ? 'Вступить' : 'Подписаться';
  const name = e.title || (e.chat.startsWith('-') ? '' : '@' + e.chat);
  return name ? `${verb}: ${name}`.slice(0, 60) : verb;
}

/** Создать постоянную ссылку-приглашение для закрытого чата, если админ её не указал
 *  (нужны права админа «приглашать пользователей»). null — не удалось. */
const inviteCache = new Map<string, string>();
export async function ensureInviteLink(chat: string): Promise<string | null> {
  const hit = inviteCache.get(chat);
  if (hit) return hit;
  try {
    // createChatInviteLink (а не exportChatInviteLink): не отзывает основную ссылку админа.
    const r = await tg('createChatInviteLink', { chat_id: tgChatRef(chat), name: 'fracs-gate' });
    const url = r?.ok ? String(r.result?.invite_link || '') : '';
    if (url) inviteCache.set(chat, url);
    return url || null;
  } catch { return null; }
}

/** Клавиатура гейта: кнопки «Подписаться»/«Вступить» на каждый обязательный чат
 *  + «Я подписался — проверить».
 *  У закрытых чатов кнопка ведёт на ссылку-приглашение (из админки или созданную ботом). */
async function subsGateKb(intent: 'ref' | 'login', param: string) {
  const channels = await getRequiredChannels();
  const rows = await Promise.all(channels.map(async (e) => {
    let url = channelEntryUrl(e);
    if (!url) url = await ensureInviteLink(e.chat);
    const text = channelEntryLabel(e);
    return (url ? [{ text, url }] : [{ text, callback_data: 'sub:nop' }]) as { text: string; url?: string; callback_data?: string }[];
  }));
  const cb = intent === 'login' ? `sub:check:lt:${param}` : 'sub:check:ref';
  rows.push([{ text: 'Я подписался — проверить', callback_data: cb }]);
  return { inline_keyboard: rows };
}

const SUBS_GATE_TEXT =
  'Чтобы продолжить, подпишитесь на все каналы/группы ниже — так вы получаете обновления и важные новости сервиса.\n\n' +
  'После подписки нажмите «Я подписался — проверить».';

/** Завершение старт-флоу после прохождения подписок.
 *  login — привязываем исходный токен входа (пользователь пришёл с сайта).
 *  ref   — выдаём индивидуальную ссылку на кабинет /app?token=. */
async function finalizeStart(chatId: number, user: User, intent: 'ref' | 'login', param: string) {
  const base = publicUrl();
  if (intent === 'login') {
    const ok = await bindLoginToken(param, user.id);
    if (!ok) {
      await sendBotText(chatId, 'stale', {}, { reply_markup: docsMarkup(true) });
      return;
    }
    await sendBotText(chatId, 'login_ok', {name: user.firstName || ''}, { reply_markup: docsMarkup(false) });
    return;
  }
  // ref: выдаём индивидуальную ссылку на кабинет
  const token = randomToken(24);
  await createLoginToken(token);
  await bindLoginToken(token, user.id);
  await sendBotText(
    chatId, 'ref_ok', {name: user.firstName || ''},
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Открыть личный кабинет', url: `${base}/app?token=${token}` }],
          ...docsMarkup(false).inline_keyboard,
        ],
      },
    },
  );
}

/** Публичный https-адрес сайта (для web_app-кнопок и ссылок в боте):
 *  config.appUrl, если это https-домен (не localhost), иначе fracs.pro. */
export const publicUrl = () =>
  /^https:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(config.appUrl) ? config.appUrl : 'https://fracs.pro';

function docsMarkup(includeCabinet = true) {
  const base = publicUrl();
  const rows = [
    ...(includeCabinet ? [[{ text: 'Личный кабинет', url: `${base}/app` }]] : []),
    [{ text: 'Политика конфиденциальности', url: `${base}/privacy` }],
    [{ text: 'Пользовательское соглашение', url: `${base}/terms` }],
    [{ text: 'Публичная оферта', url: `${base}/offer` }],
  ];
  return { inline_keyboard: rows };
}

/* ── Редактируемые тексты сообщений бота (/texts) ──
 * /texts: бот показывает текущий текст → админ присылает новый (премиум-эмодзи
 * из его сообщения сохраняются как custom_emoji entities и рассылаются всем) →
 * автоматически следующий. Хранение: app_settings key 'bot_texts'.
 * В кнопках премиум-эмодзи не поддерживаются Bot API — только в тексте/подписи. */

type StoredText = { text: string; entities?: Record<string, unknown>[] };

// /texts must use the canonical registry from botTexts.ts. The old local
// six-item list made the wizard edit aliases that are no longer used and hid
// newer messages from the admin.
const BOT_TEXT_LIST: { id: string; title: string; def: string; vars: string }[] =
  Object.entries(BOT_TEXTS).map(([id, meta]) => ({
    id, title: meta.title, def: meta.def, vars: meta.vars || '—',
  }));
const BOT_TEXTS_KEY = 'bot_texts';

const rawBotText = async (id: string): Promise<StoredText> => {
  const fallback = BOT_TEXT_LIST.find(t => t.id === id)?.def;
  return getBotTemplate(id, fallback);
};

/** Валидные entities для отправки: custom_emoji без id выбрасываем. */
const validEntities = (es?: Record<string, unknown>[]) =>
  (es || []).filter((e: any) => e && e.type && (e.type !== 'custom_emoji' || e.custom_emoji_id));

/** Отправка шаблона: подставляет переменные и шлёт с entities (премиум-эмодзи видны всем).
 *  kind — с баннером (start/mail/base), null — обычным sendMessage. */
export async function sendBotText(
  tgId: number | null, id: string, vars: Record<string, string> = {},
  extra: Record<string, unknown> = {}, kind: BotBannerKind | null = null,
): Promise<boolean> {
  const raw = await rawBotText(id);
  const out = renderBotTemplate(raw, vars);
  const entities = validEntities(out.entities);
  if (kind) return notifyWithBanner(tgId, out.text, extra, kind, entities.length ? entities : undefined);
  return notify(tgId, out.text, entities.length ? { ...extra, entities } : extra);
}

/* Wizard /texts: состояние — остаток списка id по chatId. */
const textWizardKey = (chatId: number) => `bot-text-wizard:${chatId}`;
type TextWizardState = { ids: string[]; expires: number };
async function readTextWizard(chatId: number): Promise<string[]> {
  const state = await settingsGet<TextWizardState>(textWizardKey(chatId));
  if (!state || !Array.isArray(state.ids) || state.expires < Date.now()) return [];
  return state.ids.filter(id => BOT_TEXT_LIST.some(t => t.id === id));
}
async function setTextWizard(chatId: number, ids: string[]): Promise<void> {
  const state: TextWizardState = { ids, expires: Date.now() + 24 * 60 * 60_000 };
  await settingsSet(textWizardKey(chatId), state);
  const saved = await settingsGet<TextWizardState>(textWizardKey(chatId));
  if (!saved || JSON.stringify(saved.ids) !== JSON.stringify(ids)) throw new Error('Не удалось сохранить состояние редактирования');
}

async function textWizardPrompt(chatId: number, idsLeft: string[]) {
  const id = idsLeft[0];
  const meta = BOT_TEXT_LIST.find((t) => t.id === id)!;
  const st = renderBotTemplate(await rawBotText(id));
  const idx = BOT_TEXT_LIST.length - idsLeft.length + 1;
  // Шапку склеиваем с текстом, offsets entities сдвигаем на длину шапки — премиум-эмодзи видны в предпросмотре.
  const header = `Сообщения бота (${idx}/${BOT_TEXT_LIST.length}): ${meta.title}\nПеременные: ${meta.vars === '—' ? 'нет' : meta.vars}\n\n`;
  const entities = validEntities(st.entities).map((e: any) => ({ ...e, offset: Number(e.offset) + header.length }));
  const sent = await notify(chatId, header + st.text, entities.length ? { entities } : {});
  if (!sent) return;
  await notify(
    chatId,
    'Пришлите новый текст одним сообщением — премиум-эмодзи сохранятся, переменные ({…}) не удаляйте, чтобы при отправке подставились ссылки и даты.\n\n/skip — оставить как есть · /cancel — выйти.',
  );
}

async function saveBotText(id: string, text: string, entities?: Record<string, unknown>[]) {
  await saveBotTemplate(id, entities?.length ? {text,entities} : {text});
}

/** true — сообщение поглощено wizard'ом правки текстов. */
async function handleTextWizard(msg: any): Promise<boolean> {
  const chatId = msg.chat.id;
  const ids = await readTextWizard(chatId);
  if (!ids.length) return false;
  const t = (msg.text || '').trim().toLowerCase().split('@')[0];
  if (t === '/cancel') {
    await setTextWizard(chatId, []);
    await notify(chatId, 'Правка сообщений остановлена. Всё, что вы успели прислать, — сохранено.');
    return true;
  }
  if (t === '/skip') {
    ids.shift();
  } else if (!t.startsWith('/')) {
    // Обычное сообщение — новый текст. Entities берём из сообщения (премиум-эмодзи = custom_emoji).
    const entities = (msg.entities || []).filter((e: any) => e && (e.type !== 'custom_emoji' || e.custom_emoji_id));
    await saveBotText(ids[0], msg.text, entities.length ? entities : undefined);
    const done = BOT_TEXT_LIST.find((x) => x.id === ids[0])!;
    await notify(chatId, `Сохранено: «${done.title}».`);
    ids.shift();
  } else {
    // Другая команда — выходим из wizard'а, команда обработается обычным порядком.
    await setTextWizard(chatId, []);
    await notify(chatId, 'Правка сообщений остановлена.');
    return false;
  }
  if (ids.length) { await setTextWizard(chatId, ids); await textWizardPrompt(chatId, ids); }
  else {
    await setTextWizard(chatId, []);
    await notify(chatId, 'Готово — все сообщения просмотрены. Изменённые тексты уже в работе; проверить можно, написав боту что-нибудь или открыв /start.');
  }
  return true;
}

async function startTextWizard(chatId: number, reset = false) {
  if (reset) await settingsSet(BOT_TEXTS_KEY, {});
  const ids = BOT_TEXT_LIST.map((t) => t.id);
  await setTextWizard(chatId, ids);
  await notify(chatId, reset
    ? 'Все тексты сброшены к стандартным. Сейчас пройдём список заново.'
    : `Режим правки сообщений: ${BOT_TEXT_LIST.length} шт. Текст с премиум-эмодзи сохраняется как есть.`);
  await textWizardPrompt(chatId, ids);
}

/* ── Отзывы на лендинг (/rev) ──
 * Админ отправляет /rev, затем фотографию со следующим caption:
 * первая строка — имя и тариф, остальные строки — текст отзыва.
 * Скриншот сохраняется в app_settings, а сайт отдаёт его отдельным image-роутом. */

const reviewWizardKey = (chatId: number) => `site-review-wizard:${chatId}`;
const REVIEW_WIZARD_TTL = 15 * 60_000;

async function startReviewWizard(chatId: number) {
  await settingsSet(reviewWizardKey(chatId), { expires: Date.now() + REVIEW_WIZARD_TTL });
  await notify(
    chatId,
    'Пришлите скриншот отзыва.\n\nВ подписи к фото:\n1-я строка — имя и тариф\n2-я строка — текст отзыва\n\nПример:\nАнна · PRO\nСпасибо, нашли первых клиентов за неделю.\n\n/cancel — отменить.',
  );
}

function reviewImageMime(filePath: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const path = filePath.toLowerCase();
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function validReviewImage(image: Buffer, mime: string) {
  if (mime === 'image/png') return image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === 'image/webp') return image.subarray(0, 4).toString() === 'RIFF' && image.subarray(8, 12).toString() === 'WEBP';
  return image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
}

/** true — фото админа обработано как новый отзыв. */
async function handleReviewPhoto(msg: any): Promise<boolean> {
  if (config.adminTgId <= 0 || Number(msg?.from?.id) !== config.adminTgId) return false;
  if (!msg?.photo?.length) return false;
  const chatId = Number(msg.chat?.id);
  const caption = String(msg.caption || '').trim();
  const lines = caption.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const commandLine = lines[0] || '';
  const direct = /^\/rev(?:@\w+)?(?:\s|$)/i.test(commandLine);
  const state = await settingsGet<{ expires: number }>(reviewWizardKey(chatId));
  if (!state && !direct) return false;
  if (state && state.expires < Date.now()) {
    await settingsSet(reviewWizardKey(chatId), null);
    await notify(chatId, 'Сессия /rev истекла. Отправьте /rev ещё раз.');
    return true;
  }

  if (direct) {
    const rest = commandLine.replace(/^\/rev(?:@\w+)?/i, '').trim();
    lines.shift();
    if (rest) lines.unshift(rest);
  }
  const authorLine = lines[0] || '';
  const text = lines.slice(1).join('\n').trim();
  if (!authorLine || !text) {
    await notify(chatId, 'Не вижу две строки в подписи. Формат:\nИмя · тариф\nТекст отзыва\n\nПришлите фото ещё раз.');
    return true;
  }

  const photo = msg.photo[msg.photo.length - 1];
  const file = await tg('getFile', { file_id: photo.file_id }, 15_000);
  const filePath = String(file?.result?.file_path || '');
  if (!file?.ok || !filePath) {
    await notify(chatId, 'Не удалось скачать фото из Telegram. Пришлите его ещё раз.');
    return true;
  }
  const response = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${filePath}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    await notify(chatId, 'Telegram не отдал файл. Попробуйте отправить скриншот ещё раз.');
    return true;
  }
  const image = Buffer.from(await response.arrayBuffer());
  const mime = reviewImageMime(filePath);
  if (image.length > 2 * 1024 * 1024 || !validReviewImage(image, mime)) {
    await notify(chatId, 'Нужен обычный скриншот JPG, PNG или WebP до 2 МБ.');
    return true;
  }
  const review = await addSiteReview(authorLine, text, mime, image);
  await settingsSet(reviewWizardKey(chatId), null);
  await notify(chatId, `✅ Отзыв опубликован на лендинге.\nАвтор: ${review.authorLine}\nСкриншот открывается по нажатию на карточку.`);
  return true;
}


/* ── админ-панель ── */

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('ru-RU') : '—');
const who = (u: { firstName: string; username: string | null; tgId: number | null; email?: string | null }) =>
  u.tgId == null
    ? `${u.username ? '@' + u.username : u.firstName} (вход по почте${u.email ? ': ' + u.email : ''})`
    : `${u.username ? '@' + u.username : u.firstName} (id ${u.tgId})`;

const ADMIN_HELP = `Админ-панель Fracs

Пользователи:
/grant <@username|id> [дней] [тариф] — выдать или продлить подписку (по умолчанию 30 дней, тариф month)
/grantpaid <@username|id|email> <дней> <тариф> — подтвердить оплату по реквизитам и выдать подписку с подарком
/giftretry <@username|id> — повторить только отклонённую Telegram отправку подарка
/grantbalance <@username|id|email> <сумма ₽> — пополнить основной баланс Fracs
/granttokens <@username|id|email> <токены|packId> — выдать лимиты Fracs AI (напр. 25000, 25k, tokens_25k)
/grantpub <@username|id|email> [кол-во] — выдать публикации сайта на 30 дней (по умолчанию 1)
/grantpotok <@username|id|email> [on|off] — выдать или снять доступ к Потоку V2
/revoke <@username|id> — снять подписку
/user <@username|id> — статус пользователя
/users — последние 10 пользователей

Тарифы и цены:
/plans — список текущих тарифов
/setprice <id|1|2|3> <цена> — изменить цену (₽)
/setdesc <id|1|2|3> <описание|-> — изменить описание (- чтобы убрать)
/settitle <id|1|2|3> <название> — изменить название
/setbadge <id|1|2|3> <текст|-> — изменить бейдж (- чтобы убрать)
/setdays <id|1|2|3> <дней> — изменить длительность
/resetplans — сбросить тарифы к стандартным

Раздел «Обучение» (виден в программе на тарифах PRO и Ultra):
/training — список уроков
/addlesson Заголовок
<пустая строка>
Текст урока (можно многострочно) — добавить урок
/setlesson <id> Заголовок
<пустая строка>
Новый текст — изменить урок (id из /training, можно первые 8 символов)
/dellesson <id> — удалить урок

Сообщения бота (тексты с премиум-эмодзи):
/texts — правка всех сообщений по очереди: бот показывает текущий, вы присылаете новый
/texts reset — сбросить все тексты к стандартным

Примеры:
/setprice pro 2700
/grant 123456789 30 pro
/granttokens 123456789 25000
/addlesson Как найти клиентов

Откройте нишу, введите город…`;

const ADMIN_CMDS = [
  '/admin', '/grant', '/grantpaid', '/giftretry', '/grantbalance', '/granttokens', '/grantpub', '/grantpotok', '/revoke', '/user', '/users',
  '/plans', '/setprice', '/setdesc', '/settitle', '/setbadge', '/setdays', '/resetplans',
  '/training', '/addlesson', '/setlesson', '/dellesson',
  '/texts', '/rev', '/cancel',
];

function formatPlans(plans: Awaited<ReturnType<typeof getPlans>>) {
  return plans
    .map(
      (p, i) =>
        `${i + 1}. [${p.id}] ${p.title} — ${p.priceRub.toLocaleString('ru-RU')} ₽ (${p.days} дн.)` +
        (p.badge ? `\n   Бейдж: ${p.badge}` : '') +
        `\n   Описание: ${p.description || '—'}`,
    )
    .join('\n\n');
}

/* ── инлайн админ-меню + быстрые действия (полное редактирование — в Mini App /admin.html) ── */

const admUrl = () => `${publicUrl()}/admin.html`;

function adminHomeKb() {
  return {
    inline_keyboard: [
      [{ text: 'Открыть панель', web_app: { url: admUrl() } }],
      [{ text: 'Пользователи', callback_data: 'adm:users' }, { text: 'Тарифы', callback_data: 'adm:plans' }],
      [{ text: 'Обучение', callback_data: 'adm:train' }, { text: 'Сообщения', callback_data: 'adm:texts' }, { text: 'Команды', callback_data: 'adm:help' }],
    ],
  };
}

const adminHomeText = '🖥 Админ-панель Fracs\n\nОткройте полную панель кнопкой ниже или посмотрите быструю сводку по разделам. Команды (/grant, /plans …) тоже работают.';

const backKb = (cb: string) => ({ inline_keyboard: [[{ text: '← Назад', callback_data: cb }]] });

async function editMsg(chatId: number, messageId: number, text: string, markup: unknown) {
  await tg('editMessageText', { chat_id: chatId, message_id: messageId, text, reply_markup: markup }).catch(() => {});
}

async function answerCb(cbId: string, text = '', alert = false) {
  await tg('answerCallbackQuery', { callback_query_id: cbId, text, show_alert: alert }).catch(() => {});
}

async function sendAdminMenu(chatId: number) {
  await notify(chatId, adminHomeText, { reply_markup: adminHomeKb() });
}

/** Карточка одного пользователя с быстрыми кнопками выдачи/снятия подписки и токенов Fracs AI. */
async function renderUserView(chatId: number, messageId: number, tgId: number) {
  const u = await findUser(String(tgId));
  if (!u) {
    await editMsg(chatId, messageId, 'Пользователь не найден — пусть сначала войдёт в кабинет через бота.', backKb('adm:users'));
    return;
  }
  const [bal, pubCredits, potok, apiBalances, wallet, bonusQuota] = await Promise.all([
    aiTokensGet(u.id).catch(() => 0),
    getPublicationCredits(u.id).catch(() => 0),
    hasPotokAccess(u.id).catch(() => false),
    listMarketBalances([u.id]).catch(() => new Map<string, number>()),
    getWallet(u.id).catch(() => ({ balanceKopecks: 0 })),
    getBonusQuotaToday(u.id).catch(() => 0),
  ]);
  const walletRub = (wallet.balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const apiRub = ((apiBalances.get(u.id) ?? 0) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const text =
    `👤 ${who(u)}\n` +
    `Подписка: ${isSubscribed(u) ? 'до ' + fmt(u.subscriptionUntil) : 'нет'}${u.planId ? ` (${u.planId})` : ''}\n` +
    `Основной баланс: ${walletRub} ₽\n` +
    `Доп. лимит поиска сегодня: +${bonusQuota}\n` +
    `Токены Fracs AI: ${bal.toLocaleString('ru-RU')}\n` +
    `Баланс API (старый): ${apiRub} ₽\n` +
    `Публикаций: ${pubCredits}\n` +
    `Поток V2: ${potok ? 'открыт' : 'нет'}\n` +
    `Регистрация: ${fmt(u.createdAt)}`;
  const kb = {
    inline_keyboard: [
      [{ text: 'Ultra 30 дней', callback_data: `adm:g:${tgId}:ultra:30` }, { text: 'PRO 30 дней', callback_data: `adm:g:${tgId}:pro:30` }],
      [{ text: 'Start 30 дней', callback_data: `adm:g:${tgId}:start:30` }],
      [
        { text: '+25к ток.', callback_data: `adm:gt:${tgId}:25000` },
        { text: '+50к ток.', callback_data: `adm:gt:${tgId}:50000` },
      ],
      [{ text: '✕ Снять подписку', callback_data: `adm:r:${tgId}` }],
      [{ text: '← К списку', callback_data: 'adm:users' }],
    ],
  };
  await editMsg(chatId, messageId, text, kb);
}

/** true — колбэк админ-меню обработан. */
async function handleAdminCallback(cb: any): Promise<boolean> {
  const data: string = cb?.data || '';
  if (!data.startsWith('adm:')) return false;
  const chatId = cb.message?.chat?.id;
  const messageId = cb.message?.message_id;
  const cbId = cb.id;
  if (!chatId || !messageId) return false;

  if (data === 'adm:home') {
    await editMsg(chatId, messageId, adminHomeText, adminHomeKb());
    await answerCb(cbId);
    return true;
  }
  if (data === 'adm:help') {
    await editMsg(chatId, messageId, ADMIN_HELP, backKb('adm:home'));
    await answerCb(cbId);
    return true;
  }
  if (data === 'adm:users') {
    const list = await listRecentUsers(8);
    if (!list.length) {
      await editMsg(chatId, messageId, '👥 Пользователей пока нет.', backKb('adm:home'));
      await answerCb(cbId);
      return true;
    }
    const rows = list.map((u) => [
      {
        text: `${(u.username || u.firstName || u.email || 'Пользователь').slice(0, 20)}${isSubscribed(u) ? ' ✅' : ' ⬜'}`,
        callback_data: u.tgId != null ? `adm:u:${u.tgId}` : `adm:uid:${u.id}`,
      },
    ]);
    rows.push([{ text: '← Назад', callback_data: 'adm:home' }]);
    await editMsg(chatId, messageId, '👥 Последние пользователи\n\nТапните по строке, чтобы выдать или снять подписку:', { inline_keyboard: rows });
    await answerCb(cbId);
    return true;
  }
  if (data === 'adm:plans') {
    const plans = await getPlans();
    const kb = { inline_keyboard: [[{ text: 'Сбросить к стандартным', callback_data: 'adm:plansreset' }], [{ text: '← Назад', callback_data: 'adm:home' }]] };
    await editMsg(chatId, messageId, '💰 Тарифы:\n\n' + formatPlans(plans), kb);
    await answerCb(cbId);
    return true;
  }
  if (data === 'adm:plansreset') {
    const plans = await resetPlans();
    await editMsg(chatId, messageId, '♻️ Тарифы сброшены к стандартным:\n\n' + formatPlans(plans), backKb('adm:home'));
    await answerCb(cbId, 'Сброшено к стандартным');
    return true;
  }
  if (data === 'adm:train') {
    const lessons = await getTraining();
    const text = lessons.length ? '🎓 Уроки:\n\n' + lessons.map((l, i) => `${i + 1}. ${l.title}`).join('\n') : '🎓 Уроков пока нет.';
    const kb = { inline_keyboard: [[{ text: 'Редактировать в панели', web_app: { url: admUrl() } }], [{ text: '← Назад', callback_data: 'adm:home' }]] };
    await editMsg(chatId, messageId, text, kb);
    await answerCb(cbId);
    return true;
  }
  if (data === 'adm:texts') {
    await answerCb(cbId);
    await startTextWizard(chatId);
    return true;
  }

  const m = data.match(/^adm:u:(\d+)$/);
  if (m) {
    await renderUserView(chatId, messageId, Number(m[1]));
    await answerCb(cbId);
    return true;
  }

  const mUid = data.match(/^adm:uid:([0-9a-f-]+)$/i);
  if (mUid) {
    const u = await getUser(mUid[1]);
    if (!u) return answerCb(cbId, 'Пользователь не найден', true).then(() => true);
    const bal = await aiTokensGet(u.id).catch(() => 0);
    const text =
      `👤 ${who(u)}\n` +
      `Подписка: ${isSubscribed(u) ? 'до ' + fmt(u.subscriptionUntil) : 'нет'}${u.planId ? ` (${u.planId})` : ''}\n` +
      `Токены Fracs AI: ${bal.toLocaleString('ru-RU')}\n` +
      `Регистрация: ${fmt(u.createdAt)}`;
    const kb = {
      inline_keyboard: [
        [{ text: 'Ultra 30 дней', callback_data: `adm:g:${u.id}:ultra:30` }, { text: 'PRO 30 дней', callback_data: `adm:g:${u.id}:pro:30` }],
        [{ text: 'Start 30 дней', callback_data: `adm:g:${u.id}:start:30` }],
        [
          { text: '+25к ток.', callback_data: `adm:gt:${u.id}:25000` },
          { text: '+50к ток.', callback_data: `adm:gt:${u.id}:50000` },
        ],
        [{ text: '✕ Снять подписку', callback_data: `adm:r:${u.id}` }],
        [{ text: '← К списку', callback_data: 'adm:users' }],
      ],
    };
    await editMsg(chatId, messageId, text, kb);
    await answerCb(cbId);
    return true;
  }

  const gt = data.match(/^adm:gt:([^:]+):(\d+)$/);
  if (gt) {
    const target = gt[1];
    const tokens = Number(gt[2]);
    const u = /^\d+$/.test(target) ? await findUser(target) : await getUser(target);
    if (!u) return answerCb(cbId, 'Пользователь не найден', true).then(() => true);
    if (!(tokens > 0 && tokens <= 50_000_000)) return answerCb(cbId, 'Некорректное число токенов', true).then(() => true);
    await aiTokensAdd(u.id, tokens);
    await Promise.all([
      refundBudgetWindow(`ai-cx-day:${u.id}`, 10_000),
      refundBudgetWindow(`ai-phrase-day:${u.id}`, 10_000),
    ]).catch(() => {});
    const bal = await aiTokensGet(u.id).catch(() => tokens);
    await answerCb(cbId, `⚡️ +${tokens.toLocaleString('ru-RU')} ток. (баланс: ${bal.toLocaleString('ru-RU')})`);
    await sendBotText(u.tgId, 'limits_topup', {tokens:tokens.toLocaleString('ru-RU'),balance:bal.toLocaleString('ru-RU'),url:`${publicUrl()}/app`}).catch(() => {});
    if (u.tgId != null) {
      await renderUserView(chatId, messageId, u.tgId);
    } else {
      await editMsg(chatId, messageId, `👤 ${who(u)}\nТокены Fracs AI: ${bal.toLocaleString('ru-RU')}`, backKb('adm:users'));
    }
    return true;
  }

  const g = data.match(/^adm:g:([^:]+):(\w+):(\d+)$/);
  if (g) {
    const target = g[1];
    const planId = g[2];
    const days = Number(g[3]);
    const u = /^\d+$/.test(target) ? await findUser(target) : await getUser(target);
    if (!u) return answerCb(cbId, 'Пользователь не найден', true).then(() => true);
    const plans = await getPlans();
    if (!plans.some((p) => p.id === planId)) return answerCb(cbId, `Тариф ${planId} не найден`, true).then(() => true);
    const {user:upd} = await adminGrantAtomic(`callback:${cb.id}`,u,days,planId,days === 30 && giftEligible(u));
    if (days === 30) await maybeSendGift(upd).catch((e) => console.error('[gifts] admin grant:', e));
    await answerCb(cbId, `✅ ${planId.toUpperCase()} ${days} дн. до ${fmt(upd.subscriptionUntil)}`);
    await sendBotText(upd.tgId, 'active', { until: fmt(upd.subscriptionUntil), url: `${publicUrl()}/app` }).catch(() => {});
    if (upd.tgId != null) {
      await renderUserView(chatId, messageId, upd.tgId);
    } else {
      await editMsg(chatId, messageId, `👤 ${who(upd)}\nПодписка: до ${fmt(upd.subscriptionUntil)} (${planId})`, backKb('adm:users'));
    }
    return true;
  }

  const r = data.match(/^adm:r:([^:]+)$/);
  if (r) {
    const target = r[1];
    const u = /^\d+$/.test(target) ? await findUser(target) : await getUser(target);
    if (!u) return answerCb(cbId, 'Пользователь не найден', true).then(() => true);
    await setSubscription(u.id, null);
    await answerCb(cbId, '🚫 Подписка снята');
    if (u.tgId != null) {
      await renderUserView(chatId, messageId, u.tgId);
    } else {
      await editMsg(chatId, messageId, `👤 ${who(u)}\nПодписка: нет`, backKb('adm:users'));
    }
    return true;
  }
  return false;
}

/** Команды админа. true — команда обработана. */
async function handleAdmin(chatId: number, text: string, messageId: number): Promise<boolean> {
  const trimmed = text.trim();
  const [raw, ...args] = trimmed.split(/\s+/);
  const cmd = raw.split('@')[0].toLowerCase();
  if (!ADMIN_CMDS.includes(cmd)) return false;

  if (cmd === '/admin') {
    await sendAdminMenu(chatId);
    return true;
  }

  if (cmd === '/texts') {
    await startTextWizard(chatId, (args[0] || '').toLowerCase() === 'reset');
    return true;
  }

  if (cmd === '/rev') {
    await startReviewWizard(chatId);
    return true;
  }

  if (cmd === '/cancel') {
    await settingsSet(reviewWizardKey(chatId), null);
    await notify(chatId, 'Добавление отзыва отменено.');
    return true;
  }

  if (cmd === '/plans') {
    const plans = await getPlans();
    await notify(
      chatId,
      `Тарифы:\n\n${formatPlans(plans)}\n\nИзменить цену: /setprice <id|номер> <сумма>\nИзменить описание: /setdesc <id|номер> <текст>`,
    );
    return true;
  }

  if (cmd === '/resetplans') {
    const plans = await resetPlans();
    await notify(chatId, `♻️ Тарифы сброшены к стандартным:\n\n${formatPlans(plans)}`);
    return true;
  }

  if (cmd === '/setprice') {
    const targetId = args[0];
    const price = Math.round(Number(args[1]));
    if (!targetId || !Number.isFinite(price) || price < 1 || price > 10_000_000) {
      await notify(chatId, 'Использование: /setprice <id|1|2> <цена в ₽>\nПример: /setprice month 1800');
      return true;
    }
    const updated = await updatePlan(targetId, { priceRub: price });
    if (!updated) {
      await notify(chatId, 'Тариф не найден. Посмотрите список командой /plans');
      return true;
    }
    await notify(chatId, `✅ Цена обновлена: [${updated.id}] ${updated.title} — ${updated.priceRub.toLocaleString('ru-RU')} ₽`);
    return true;
  }

  if (cmd === '/setdays') {
    const targetId = args[0];
    const days = Math.round(Number(args[1]));
    if (!targetId || !Number.isFinite(days) || days < 1 || days > 3650) {
      await notify(chatId, 'Использование: /setdays <id|1|2> <дней от 1 до 3650>');
      return true;
    }
    const updated = await updatePlan(targetId, { days });
    if (!updated) {
      await notify(chatId, 'Тариф не найден. Посмотрите список командой /plans');
      return true;
    }
    await notify(chatId, `✅ Длительность обновлена: [${updated.id}] ${updated.title} — ${updated.days} дн.`);
    return true;
  }

  if (cmd === '/setdesc' || cmd === '/settitle' || cmd === '/setbadge') {
    const m = trimmed.match(/^\/\S+\s+(\S+)\s+([\s\S]+)$/);
    const targetId = m?.[1];
    const value = m?.[2]?.trim();
    if (!targetId || !value) {
      await notify(chatId, `Использование: ${cmd} <id|1|2> <текст>${cmd === '/settitle' ? '' : ' (или - чтобы очистить)'}`);
      return true;
    }
    const cleanVal = value === '-' ? '' : value;
    const patch =
      cmd === '/setdesc'
        ? { description: cleanVal }
        : cmd === '/setbadge'
          ? { badge: cleanVal }
          : { title: value };
    const updated = await updatePlan(targetId, patch);
    if (!updated) {
      await notify(chatId, 'Тариф не найден. Посмотрите список командой /plans');
      return true;
    }
    await notify(
      chatId,
      `✅ Тариф [${updated.id}] обновлён:\n${updated.title} — ${updated.priceRub.toLocaleString('ru-RU')} ₽ (${updated.days} дн.)` +
        (updated.badge ? `\nБейдж: ${updated.badge}` : '') +
        `\nОписание: ${updated.description || '—'}`,
    );
    return true;
  }

  if (cmd === '/users') {
    const list = await listRecentUsers(10);
    await notify(
      chatId,
      list.length
        ? list.map((u) => `${who(u)} — ${isSubscribed(u) ? 'до ' + fmt(u.subscriptionUntil) : 'нет подписки'}`).join('\n')
        : 'Пользователей пока нет.',
    );
    return true;
  }

  if (cmd === '/training') {
    const lessons = await getTraining();
    await notify(
      chatId,
      lessons.length
        ? 'Уроки:\n\n' + lessons.map((l, i) => `${i + 1}. [${l.id.slice(0, 8)}] ${l.title}`).join('\n')
        : 'Уроков пока нет. Добавьте:\n/addlesson Заголовок\n\nТекст урока',
    );
    return true;
  }

  if (cmd === '/addlesson' || cmd === '/setlesson') {
    const rest = trimmed.slice(raw.length).trim();
    let id = '';
    let content = rest;
    if (cmd === '/setlesson') {
      const m = rest.match(/^(\S+)\s+([\s\S]+)$/);
      if (!m) {
        await notify(chatId, 'Использование:\n/setlesson <id> <Заголовок>\n\nТекст урока');
        return true;
      }
      id = m[1];
      content = m[2];
    }
    const parts = content.split(/\n\s*\n/);
    const title = (parts[0] || '').trim();
    const body = parts.slice(1).join('\n\n').trim();
    if (!title) {
      await notify(chatId, `Укажите заголовок. Формат:\n${cmd} Заголовок\n\nТекст урока (можно многострочно)`);
      return true;
    }
    if (cmd === '/addlesson') {
      const l = await addLesson(title, body);
      await notify(chatId, `✅ Урок добавлен: [${l.id.slice(0, 8)}] ${l.title}\nИзменить: /setlesson ${l.id.slice(0, 8)} …\nУдалить: /dellesson ${l.id.slice(0, 8)}`);
    } else {
      const l = await updateLesson(id, { title, ...(body !== '' ? { body } : {}) });
      if (!l) {
        await notify(chatId, `Урок не найден: ${id}. Список: /training`);
        return true;
      }
      await notify(chatId, `✅ Урок обновлён: [${l.id.slice(0, 8)}] ${l.title}`);
    }
    return true;
  }

  if (cmd === '/dellesson') {
    const id = args[0];
    if (!id) {
      await notify(chatId, 'Использование: /dellesson <id>');
      return true;
    }
    const ok = await deleteLesson(id);
    await notify(chatId, ok ? `✅ Урок удалён: ${id}` : `Урок не найден: ${id}. Список: /training`);
    return true;
  }

  const user = args[0] ? await findUser(args[0]) : null;
  if (!user) {
    await notify(chatId, args[0] ? 'Пользователь не найден. Он должен сначала войти в кабинет через бота.' : ADMIN_HELP);
    return true;
  }

  if (cmd === '/user') {
    const [bal, pubCredits, potok, apiBalances, wallet, bonusQuota] = await Promise.all([
      aiTokensGet(user.id).catch(() => 0),
      getPublicationCredits(user.id).catch(() => 0),
      hasPotokAccess(user.id).catch(() => false),
      listMarketBalances([user.id]).catch(() => new Map<string, number>()),
      getWallet(user.id).catch(() => ({ balanceKopecks: 0 })),
      getBonusQuotaToday(user.id).catch(() => 0),
    ]);
    const walletRub = (wallet.balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const apiRub = ((apiBalances.get(user.id) ?? 0) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    await notify(
      chatId,
      `${who(user)}\nПодписка: ${isSubscribed(user) ? 'до ' + fmt(user.subscriptionUntil) : 'нет'}\nОсновной баланс: ${walletRub} ₽\nДоп. лимит поиска сегодня: +${bonusQuota}\nТокены Fracs AI: ${bal.toLocaleString('ru-RU')}\nБаланс API (старый): ${apiRub} ₽\nПубликаций: ${pubCredits}\nПоток V2: ${potok ? 'открыт' : 'нет'}\nРегистрация: ${fmt(user.createdAt)}`,
    );
  } else if (cmd === '/grantbalance') {
    const rawAmt = (args[1] || '').replace(',', '.').trim();
    const rub = Number(rawAmt);
    const kopecks = Math.round(rub * 100);
    if (!Number.isSafeInteger(kopecks) || kopecks < 100 || kopecks > 100_000_000) {
      await notify(chatId, 'Формат: /grantbalance <@username|id|email> <сумма ₽ от 1 до 1 000 000>');
      return true;
    }
    const resBal = await creditWallet(user.id, kopecks, 'admin_adjust', 'Пополнение через бота', `bot-bal:${chatId}:${messageId}`);
    const addStr = (kopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const balStr = (resBal.wallet.balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!resBal.applied) {
      await notify(chatId, 'Эта операция пополнения баланса уже была выполнена.');
    } else {
      await notify(chatId, `✅ ${who(user)}: основной баланс +${addStr} ₽ (итого: ${balStr} ₽)`);
      if (user.tgId) {
        await notify(user.tgId, `✅ Основной баланс Fracs пополнен на ${addStr} ₽ (текущий баланс: ${balStr} ₽).\nКабинет: ${config.appUrl}/app`).catch(() => {});
      }
    }
  } else if (cmd === '/giftretry') {
    if (!user.tgId || !(await giftRetryFailed(user.tgId))) { await notify(chatId, 'Нет отклонённой отправки. Статусы sending/uncertain нельзя повторять автоматически — сначала проверьте Telegram.'); return true; }
    const result = await maybeSendGift(user);
    await notify(chatId, result === 'sent' ? '🎁 Подарок отправлен.' : '🎁 Подарок не отправлен: проверьте очередь и сообщения об ошибках.');
  } else if (cmd === '/grantpaid') {
    const days = Number(args[1]);
    const planId = args[2];
    const plans = await getPlans();
    if (!Number.isInteger(days) || days < 1 || days > 3650 || !planId || !plans.some(p => p.id === planId)) {
      await notify(chatId, 'Формат: /grantpaid <id|@username|email> <дней> <тариф>. Укажите существующий тариф.');
      return true;
    }
    if (isAdminTg(user.tgId)) { await notify(chatId, 'Администратору подписка не нужна.'); return true; }
    const result = await manualPaidGrant(`${chatId}:${messageId}`, user.id, days, planId, days === 30 && giftEligible(user));
    if (!result.created) { await notify(chatId, 'Это подтверждение уже обработано. Повторного продления нет.'); return true; }
    await notify(chatId, `✅ Оплата подтверждена. ${who(result.user)}: подписка до ${fmt(result.user.subscriptionUntil)} (${planId}).`);
    await sendBotText(result.user.tgId, 'active', {until:fmt(result.user.subscriptionUntil), url:`${config.appUrl}/app`}).catch(() => {});
    const gift = days === 30 ? await maybeSendGift(result.user) : null;
    if (gift === 'sent') await notify(chatId, '🎁 Мишка отправлен.');
    if (gift === 'pending') await notify(chatId, '🎁 Подарок в очереди или требует проверки.');
    if (gift === 'skipped') await notify(chatId, '🎁 Подарок уже учтён либо пользователь исключён/без Telegram.');
  } else if (cmd === '/grant') {
    const days = Math.round(Number(args[1] ?? 30));
    if (!(days > 0 && days <= 3650)) {
      await notify(chatId, 'Укажите число дней от 1 до 3650.');
      return true;
    }
    const planId = args[2];
    if (planId) {
      const plans = await getPlans();
      if (!plans.some((p) => p.id === planId)) {
        await notify(chatId, `Неизвестный тариф: ${planId}. Доступные: ${plans.map((p) => p.id).join(', ')}`);
        return true;
      }
    }
    const {user:u} = await adminGrantAtomic(`message:${chatId}:${messageId}`,user,days,planId,days === 30 && giftEligible(user));
    if (days === 30) await maybeSendGift(u).catch((e) => console.error('[gifts] admin grant:', e));
    await notify(chatId, `✅ ${who(u)}: подписка до ${fmt(u.subscriptionUntil)}` + (u.planId ? ` (тариф ${u.planId})` : ''));
    await sendBotText(u.tgId, 'active', { until: fmt(u.subscriptionUntil), url: `${config.appUrl}/app` }).catch(() => {});
  } else if (cmd === '/granttokens') {
    const arg = (args[1] || '').trim().toLowerCase();
    const pack = loadTokenPacks().find((p) => p.id.toLowerCase() === arg);
    let tokens = pack ? pack.tokens : 0;
    if (!tokens && arg) {
      const mShort = arg.match(/^(\d+(?:[.,]\d+)?)\s*([kmкм])$/i);
      if (mShort) {
        const mult = /[mм]/i.test(mShort[2]) ? 1_000_000 : 1_000;
        tokens = Math.round(Number(mShort[1].replace(',', '.')) * mult);
      } else {
        tokens = Math.round(Number(arg.replace(/[\s_]/g, '')));
      }
    }
    if (!Number.isFinite(tokens) || tokens < 1 || tokens > 50_000_000) {
      const packList = loadTokenPacks().map((p) => `${p.id} (${p.tokens.toLocaleString('ru-RU')})`).join(', ');
      await notify(chatId, `Использование: /granttokens <@username|id|email> <число|packId>\nПакеты: ${packList}\nПример: /granttokens ${args[0]} 25000`);
      return true;
    }
    await aiTokensAdd(user.id, tokens);
    await Promise.all([
      refundBudgetWindow(`ai-cx-day:${user.id}`, 10_000),
      refundBudgetWindow(`ai-phrase-day:${user.id}`, 10_000),
    ]).catch(() => {});
    const bal = await aiTokensGet(user.id).catch(() => tokens);
    await notify(chatId, `⚡️ ${who(user)}: +${tokens.toLocaleString('ru-RU')} токенов Fracs AI (баланс: ${bal.toLocaleString('ru-RU')})`);
    await sendBotText(user.tgId, 'limits_topup', {tokens:tokens.toLocaleString('ru-RU'),balance:bal.toLocaleString('ru-RU'),url:`${config.appUrl}/app`}).catch(() => {});
  } else if (cmd === '/grantpub') {
    const count = args[1] == null ? 1 : Math.round(Number(args[1]));
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      await notify(chatId, 'Использование: /grantpub <@username|id|email> [кол-во 1–50]');
      return true;
    }
    try {
      const hex = crypto.createHash('sha256').update(`tg-pub:${chatId}:${messageId}`).digest('hex');
      const reqId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      const resPub = await grantPublicationCredits(user.id, count, reqId);
      if (resPub.alreadyProcessed) {
        await notify(chatId, 'Эта выдача публикаций уже обработана.');
      } else {
        await notify(chatId, `🌐 ${who(user)}: +${resPub.granted} публ. сайта на 30 дней (доступно: ${resPub.balance})`);
        await notify(user.tgId, `🌐 Начислено публикаций сайтов на 30 дней: +${resPub.granted} (доступно: ${resPub.balance}).\nОткрыть кабинет: ${config.appUrl}/app`).catch(() => {});
      }
    } catch (e: any) {
      await notify(chatId, `❌ ${e?.message || 'Не удалось выдать публикации.'}`);
    }
  } else if (cmd === '/grantpotok') {
    const mode = (args[1] || 'on').trim().toLowerCase();
    const enabled = mode !== 'off' && mode !== '0' && mode !== 'false' && mode !== 'нет';
    await setPotokAccess(user.id, enabled);
    await notify(chatId, enabled ? `🎓 ${who(user)}: доступ к Потоку V2 выдан` : `🚫 ${who(user)}: доступ к Потоку V2 снят`);
    if (enabled && user.tgId) {
      await notify(user.tgId, `🎓 Вам открыт доступ к курсу «Поток V2»!\nКабинет: ${config.appUrl}/app`).catch(() => {});
    }
  } else if (cmd === '/revoke') {
    const u = await setSubscription(user.id, null);
    await notify(chatId, `🚫 ${who(u)}: подписка снята`);
  }
  return true;
}

/** Обработка кнопок гейта подписок (sub:*). Не-админ жмёт «Я подписался — проверить». */
/** Подтверждение входа с сайта: токен привязывается только по явной кнопке. */
async function handleLoginConfirm(cb: any) {
  const data: string = cb.data || '';
  const chatId = cb.message?.chat?.id;
  const cbId = String(cb.id || '');
  if (!chatId) { await answerCb(cbId); return; }
  if (data === 'lt:no') {
    await editMsg(chatId, cb.message?.message_id, '🛡 Вход отменён. Если вы не инициировали вход — никто не получил доступ к вашему аккаунту.', { reply_markup: { inline_keyboard: [] } });
    await answerCb(cbId, 'Вход отменён');
    return;
  }
  const token = data.startsWith('lt:ok:') ? data.slice(6) : '';
  const user = await upsertTgUser(cb.from);
  if (!(await checkChannelSubs(user.tgId))) {
    await sendBotText(chatId, 'gate', {}, { reply_markup: await subsGateKb('login', token) });
    await answerCb(cbId);
    return;
  }
  await finalizeStart(chatId, user, 'login', token);
  if (cb.message?.message_id) {
    await editMsg(chatId, cb.message.message_id, '✅ Вход подтверждён! Вернитесь в браузер.', { reply_markup: { inline_keyboard: [] } });
  }
  await answerCb(cbId, 'Вход подтверждён');
}

async function handleSubCallback(cb: any) {
  const data: string = cb.data || '';
  const chatId = cb.message?.chat?.id;
  const messageId = cb.message?.message_id;
  const cbId = cb.id;
  if (!chatId) { await answerCb(cbId); return; }
  if (data === 'sub:nop') { await answerCb(cbId, 'Откройте канал и подпишитесь, затем нажмите «проверить»'); return; }
  if (!data.startsWith('sub:check')) { await answerCb(cbId); return; }
  const user = await upsertTgUser(cb.from);
  // Кнопка «Я подписался — проверить» всегда делает свежую проверку: сбрасываем кэш,
  // иначе до 60с после подписки пользователь получает ложное «ещё не подписаны».
  if (user.tgId != null) invalidateSubsCache(user.tgId);
  const ok = await checkChannelSubs(user.tgId);
  if (!ok) { await answerCb(cbId, 'Ещё не подписаны на все каналы. Подпишитесь на каждый канал из списка и нажмите «проверить».', true); return; }
  await answerCb(cbId, '✅ Подписки подтверждены');
  const m = data.match(/^sub:check:lt:(.+)$/);
  const intent: 'ref' | 'login' = m ? 'login' : 'ref';
  const param = m ? m[1] : '';
  if (messageId) await tg('deleteMessage', { chat_id: chatId, message_id: messageId }).catch(() => {});
  if (intent === 'login') {
    // Токен входа с сайта привязываем только после явного подтверждения (анти-угон).
    await notify(
      chatId,
      `🔑 Вы входите на сайт Fracs по ссылке из браузера.\n\nЕсли это ВЫ — подтвердите вход.`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Это я — подтвердить вход', callback_data: `lt:ok:${param}` }],
            [{ text: 'Это не я — отменить', callback_data: 'lt:no' }],
          ],
        },
      },
    );
    return;
  }
  await finalizeStart(chatId, user, intent, param);
}

export async function handleUpdate(update: any) {
  // Telegram Chat Automation / Business: пользователь подключил/отключил бота Fracs к личному аккаунту.
  // update.business_connection = {id, user:{id,is_premium}, is_enabled, date}.
  // В актуальных версиях Telegram это работает и БЕЗ подписки Premium (is_premium может быть false).
  // Сохраняем business_connection_id и is_premium по tg_id — через них бот отвечает от имени пользователя.
  const bc = update?.business_connection;
  if (bc) {
    try {
      const tgId = bc.user?.id ? Number(bc.user.id) : 0;
      if (tgId) {
        if (bc.is_enabled) await setBusinessConnection(tgId, String(bc.id), !!bc.user.is_premium);
        else await clearBusinessConnection(tgId);
      }
    } catch (e: any) {
      console.error('[bot] business_connection', e);
    }
    return;
  }

  // ── Подписки: вступление/выход пользователя в обязательном канале/группе ──
  if (update?.chat_member) {
    const m=update.chat_member, membership=(v:any)=>['creator','administrator','member'].includes(v.status)||(v.status==='restricted'&&v.is_member===true);
    const active=membership(m.new_chat_member);
    if(trafficDbEnabled && membership(m.old_chat_member)!==active && (!active||m.invite_link?.invite_link)){
      const result=await trafficDb().rpc('traffic_membership',{p_chat:String(m.chat.id),p_link:m.invite_link?.invite_link||'',p_member:m.new_chat_member.user.id,p_active:active,p_event:update.update_id});
      if(result.error)console.error('[traffic] membership write failed',result.error.code);
    }
    try { await handleChatMemberUpdate(update.chat_member); } catch (e: any) { console.error('[bot] chat_member', e); }
    return;
  }
  if (update?.chat_join_request) {
    try { await handleJoinRequest(update.chat_join_request); } catch (e: any) { console.error('[bot] chat_join_request', e); }
    return;
  }
  if (update?.my_chat_member) {
    try { await handleMyChatMemberUpdate(update.my_chat_member); } catch (e: any) { console.error('[bot] my_chat_member', e); }
    return;
  }

  const incoming = update?.business_message;
  if (incoming) {
    if (incoming.chat?.type === 'private' && incoming.from?.id && String(incoming.from.id) === String(incoming.chat.id)) {
      await recordBusinessIncoming(String(incoming.business_connection_id || ''), String(incoming.chat.id), String(incoming.from.username || ''), Number(incoming.date));
    }
    return;
  }

  // ── Telegram Stars (XTR): счета бота админу на пополнение баланса подарков ──
  // pre_checkout_query: подтверждаем любой счёт от нас самих (sendInvoice XTR).
  const pcq = update?.pre_checkout_query;
  if (pcq) {
    await tg('answerPreCheckoutQuery', { pre_checkout_query_id: pcq.id, ok: true }).catch(() => {});
    return;
  }
  // successful_payment: платил только админ (счета выставляются только ему) —
  // пополняем баланс подарков и разбираем очередь (см. server/gifts.ts).
  const sp = update?.message?.successful_payment;
  if (sp) {
    const payer = update.message.from;
    if (config.adminTgId > 0 && payer?.id === config.adminTgId && sp.currency === 'XTR' && sp.invoice_payload === OWNER_HEART_PAYLOAD) {
      try {
        await onOwnerHeartPaid();
      } catch (e: any) {
        console.error('[bot] owner heart paid', e);
        await notify(config.adminTgId, `Ошибка отправки сердечка: ${e?.message || e}`).catch(() => {});
      }
    } else if (config.adminTgId > 0 && payer?.id === config.adminTgId && sp.currency === 'XTR' && ['gift_topup','stars_topup'].includes(sp.invoice_payload)) {
      try {
        await onStarsPaid(Number(sp.total_amount));
      } catch (e: any) {
        console.error('[bot] stars paid', e);
        await notify(config.adminTgId, `Ошибка начисления звёзд: ${e?.message || e}`).catch(() => {});
      }
    } else {
      console.warn('[bot] successful_payment пропущен (не админ или не XTR):', sp.currency, sp.total_amount, payer?.id);
    }
    return;
  }

  const cb = update?.callback_query;
  if (cb) {
    const cbData = String(cb.data || '');
    if (cbData.startsWith('aic:')) { try { await handleAdminAiCallback(cb); } catch(e) { console.error('[admin-ai] callback',e); await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Ошибка',show_alert:true}).catch(()=>{}); } return; }
    if (cbData.startsWith('bc:')) { try { await broadcastCallback(cb); } catch(e) { console.error('[broadcast] callback',e); await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Ошибка, повторите',show_alert:true}).catch(()=>{}); } return; }
    if (cbData.startsWith('task:')) { try { await handleTaskCallback(cb); } catch (e:any) { await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Ошибка обработки',show_alert:true}).catch(() => {}); console.error('[tasks] callback',e); } return; }
    if (config.adminTgId > 0 && cb.from?.id === config.adminTgId && cbData.startsWith('adm:')) {
      try {
        await handleAdminCallback(cb);
      } catch (e: any) {
        console.error('[bot] admin cb', e);
        await tg('answerCallbackQuery', { callback_query_id: cb.id, text: `Ошибка: ${e?.message || e}`, show_alert: true }).catch(() => {});
      }
      return;
    }
    if ((cb.data || '').startsWith('sub:')) {
      try {
        await handleSubCallback(cb);
      } catch (e: any) {
        console.error('[bot] sub cb', e);
        await tg('answerCallbackQuery', { callback_query_id: cb.id, text: `Ошибка: ${e?.message || e}`, show_alert: true }).catch(() => {});
      }
      return;
    }
    if ((cb.data || '').startsWith('lt:')) {
      try {
        await handleLoginConfirm(cb);
      } catch (e: any) {
        console.error('[bot] login cb', e);
        await tg('answerCallbackQuery', { callback_query_id: cb.id, text: `Ошибка: ${e?.message || e}`, show_alert: true }).catch(() => {});
      }
      return;
    }
    await tg('answerCallbackQuery', { callback_query_id: cb.id, text: 'Нет доступа' }).catch(() => {});
    return;
  }

  const msg = update?.message;
  // В группе админ может написать /chatid — бот ответит ID группы (для закрытых групп, где пересылка не работает).
  if (msg?.from && msg.chat?.type !== 'private' && config.adminTgId > 0 && msg.from.id === config.adminTgId
      && /^\/chatid(@\w+)?(\s|$)/i.test(String(msg.text || ''))) {
    await notify(msg.from.id, `🆔 «${msg.chat.title || msg.chat.id}» (${msg.chat.type}): ${msg.chat.id}${msg.chat.username ? ` · @${msg.chat.username}` : ''}`);
    return;
  }
  if (!msg?.from || msg.chat?.type !== 'private') return;
  if (config.adminTgId > 0 && msg.from.id === config.adminTgId) {
    try { if (await broadcastInput(msg)) return; } catch(e) { console.error('[broadcast] compose',e); await notify(msg.chat.id,'Не удалось подготовить рассылку. Попробуйте снова.'); return; }
  }
  if (config.adminTgId > 0 && msg.from.id === config.adminTgId) {
    try {
      if (await handleReviewPhoto(msg)) return;
    } catch (e: any) {
      console.error('[bot] review upload', e);
      await notify(msg.chat.id, `Не удалось сохранить отзыв: ${e?.message || e}`);
      return;
    }
  }
  // Закрытые каналы/группы без @username: админ пересылает из чата любое сообщение (даже
  // медиа — до проверки текста) — бот отвечает числовым ID для вставки в админку.
  const fwdChat = msg.forward_origin?.chat || msg.forward_origin?.sender_chat || msg.forward_from_chat;
  if (config.adminTgId > 0 && msg.from.id === config.adminTgId && fwdChat) {
    try { await replyForwardedChatId(msg.chat.id, fwdChat); } catch (e: any) {
      console.error('[bot] forwarded chat id', e);
      await notify(msg.chat.id, `Ошибка: ${e?.message || e}`);
    }
    return;
  }
  // Гейт обязательных подписок для обычных пользователей: пока не подписан на все
  // каналы/группы — на любое сообщение отвечаем одним и тем же окном подписки.
  // /start исключён: у него свой флоу с правильным intent (ref/login).
  if (!(config.adminTgId > 0 && msg.from.id === config.adminTgId)) {
    const txt = typeof msg.text === 'string' ? msg.text.trim().toLowerCase() : '';
    if (!txt.startsWith('/start')) {
      const subscribed = await checkChannelSubs(msg.from.id);
      if (!subscribed) {
        await sendBotText(msg.chat.id, 'gate', {}, { reply_markup: await subsGateKb('ref', '') });
        return;
      }
    }
  }
  if (!msg.text) return;

  if (config.adminTgId > 0 && msg.from.id === config.adminTgId) {
    if (await handleTaskRejectionText(msg.chat.id,msg.text)) return;
    // Wizard правки текстов: любое обычное сообщение админа = новый текст сообщения бота.
    {
      try {
        if (await handleTextWizard(msg)) return;
      } catch (e: any) {
        console.error('[bot] texts wizard', e);
        await notify(msg.chat.id, `Ошибка: ${e?.message || e}`);
        return;
      }
    }
    try {
      if (await handleAdmin(msg.chat.id, msg.text, msg.message_id)) return;
      if (await handleTaskAi(msg.chat.id, msg.text)) return;
      if (await handleAdminAi(msg.chat.id, msg.text)) return;
    } catch (e: any) {
      console.error('[bot] admin', e);
      await notify(msg.chat.id, `Ошибка: ${e?.message || e}`);
      return;
    }
  }

  const [rawCmd, param] = msg.text.trim().split(/\s+/);
  const cmd = rawCmd.split('@')[0].toLowerCase();
  const base = publicUrl();

  // /start с параметром — основной вход: реферальная ссылка (ref_…) или токен входа с сайта.
  if (cmd === '/start' && param) {
    const intent: 'ref' | 'login' = param.startsWith('ref_') ? 'ref' : 'login';
    const user = await upsertTgUser(msg.from);
    const subscribed = await checkChannelSubs(user.tgId);
    if (intent === 'login') {
      // Анти-угон: токен привязывается ТОЛЬКО после явного подтверждения.
      // Иначе атакующий может подсунуть жертве ссылку /start=<токен> и забрать сессию.
      if (!subscribed) {
        await sendBotText(msg.chat.id, 'gate', {}, { reply_markup: await subsGateKb('login', param) });
        return;
      }
      await notify(
        msg.chat.id,
        `🔑 Вы входите на сайт Fracs по ссылке из браузера.\n\n` +
        `Если это ВЫ и вы нажимали «Войти через Telegram» на сайте — подтвердите вход. ` +
        `Если нет: возможно, кто-то пытается получить доступ к вашему аккаунту — нажмите «Отменить».`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Это я — подтвердить вход', callback_data: `lt:ok:${param}` }],
              [{ text: 'Это не я — отменить', callback_data: 'lt:no' }],
            ],
          },
        },
      );
      return;
    }
    if (subscribed) {
      await finalizeStart(msg.chat.id, user, intent, '');
    } else {
      await sendBotText(msg.chat.id, 'gate', {}, { reply_markup: await subsGateKb('ref', '') });
    }
    return;
  }

  // Любое другое действие — только после обязательных подписок. Отписался → блок.
  if (!(await checkChannelSubs(msg.from.id))) {
    await sendBotText(msg.chat.id, 'gate', {}, { reply_markup: await subsGateKb('ref', '') });
    return;
  }

  if (cmd === '/privacy') {
    await sendBotText(msg.chat.id, 'privacy', {url:`${base}/privacy`}, { reply_markup: docsMarkup(false) });
    return;
  }
  if (cmd === '/terms') {
    await sendBotText(msg.chat.id, 'terms', {url:`${base}/terms`}, { reply_markup: docsMarkup(false) });
    return;
  }
  if (cmd === '/offer') {
    await notify(msg.chat.id, `📑 Публичная оферта Fracs:\n${base}/offer`, { reply_markup: docsMarkup(false) });
    return;
  }
  if (cmd === '/docs') {
    await sendBotText(msg.chat.id, 'docs', {}, { reply_markup: docsMarkup(true) });
    return;
  }
  if (cmd !== '/start') {
    await sendBotText(msg.chat.id, 'unknown', { url: base }, { reply_markup: docsMarkup(true) });
    return;
  }
  // /start без параметра — приветствие с PNG-баннером (public/banner-start.png, sendPhoto)
  await sendBotText(msg.chat.id, 'start', { url: base }, { reply_markup: docsMarkup(true) }, 'start');
}

/** Webhook Telegram. На serverless работу нужно закончить ДО ответа, иначе функцию замораживают. */
export async function webhookHandler(req: Request, res: Response) {
  const got = req.get('x-telegram-bot-api-secret-token') || '';
  if (!config.webhookSecret || !safeEqual(got, config.webhookSecret)) {
    res.sendStatus(403);
    return;
  }
  try {
    await handleUpdate(req.body);
  } catch (e) {
    console.error('[bot] handleUpdate', e);
    if (req.body?.business_message) { res.sendStatus(500); return; } // сохранение идемпотентно, Telegram повторит
  }
  res.sendStatus(200);
}

/* ── ниже — только для постоянного сервера (локально / VPS), на Vercel не вызывается ── */

async function poll() {
  let offset = 0;
  for (;;) {
    try {
      const r = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query', 'pre_checkout_query', 'business_connection', 'business_message', 'chat_member', 'my_chat_member', 'chat_join_request'] }, 40_000);
      if (!r.ok) {
        await sleep(5000);
        continue;
      }
      for (const u of r.result) {
        if (u.business_message) { await handleUpdate(u); offset = u.update_id + 1; }
        else { offset = u.update_id + 1; handleUpdate(u).catch(console.error); }
      }
    } catch {
      await sleep(5000);
    }
  }
}

let webhookEnsured = false;

/** Кнопка меню бота («Приложение» слева от поля ввода):
 *  всем пользователям — личный кабинет (/app), а в чате админа — админ-панель (/admin.html).
 *  API админ-панели в любом случае защищено (HMAC initData + ADMIN_TG_ID), но сам интерфейс
 *  админки не должен открываться по кнопке у обычных пользователей. */
export async function setupMenuButtons(): Promise<void> {
  const mb = await tg('setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'Кабинет', web_app: { url: `${config.appUrl}/app` } },
  });
  if (!mb.ok) console.error('[bot] setChatMenuButton:', mb.description);
  if (config.adminTgId > 0) {
    const adm = await tg('setChatMenuButton', {
      chat_id: config.adminTgId,
      menu_button: { type: 'web_app', text: 'Админ-панель', web_app: { url: `${config.appUrl}/admin.html` } },
    });
    if (!adm.ok) console.error('[bot] setChatMenuButton(admin):', adm.description);
  }
}

/** Самовосстановление webhook после деплоя/сброса (webhook пропадает, например,
 *  если где-то поднимался polling-инстанс или после пересоздания функции).
 *  Вызывается fire-and-forget при холодном старте сервера; идемпотентно. */
export async function ensureWebhook() {
  if (webhookEnsured || !config.botToken || config.botMode !== 'webhook') return;
  webhookEnsured = true;
  try {
    if (!config.webhookSecret) throw new Error('Для webhook-режима задайте TELEGRAM_WEBHOOK_SECRET');
    const me = await tg('getMe');
    if (!me.ok) throw new Error(`Telegram getMe: ${me.description}`);
    if (!botUsername) botUsername = me.result.username;
    const r = await tg('setWebhook', {
      url: `${config.appUrl}/api/bot/webhook`,
      secret_token: config.webhookSecret,
      allowed_updates: ['message', 'callback_query', 'pre_checkout_query', 'business_connection', 'business_message', 'chat_member', 'my_chat_member', 'chat_join_request'],
    });
    if (!r.ok) throw new Error(`setWebhook: ${r.description}`);
    await setupMenuButtons();
    console.log(`[bot] webhook проверен/восстановлен: ${config.appUrl}/api/bot/webhook`);
  } catch (e: any) {
    console.error('[bot] ensureWebhook:', e?.message || e);
  }
}

export async function startBot() {
  if (!config.botToken) {
    console.log('[bot] TELEGRAM_BOT_TOKEN не задан — вход через бота отключён');
    return;
  }
  const me = await tg('getMe');
  if (!me.ok) throw new Error(`Telegram getMe: ${me.description}`);
  botUsername = me.result.username;
  console.log(`[bot] @${botUsername}, режим: ${config.botMode}`);

  await tg('setMyCommands', {
    commands: [
      { command: 'start', description: 'Запуск бота и вход в кабинет' },
      { command: 'privacy', description: 'Политика конфиденциальности' },
      { command: 'terms', description: 'Пользовательское соглашение' },
      { command: 'offer', description: 'Публичная оферта' },
    ],
  }).catch(() => {});

  // /admin виден только в чате администратора.
  if (config.adminTgId > 0) {
    await tg('setMyCommands', {
      commands: [{ command: 'admin', description: 'Админ-панель' }],
      scope: { type: 'chat', chat_id: config.adminTgId },
    }).catch(() => {});
  }

  await setupMenuButtons();

  if (config.botMode === 'webhook') {
    if (!config.webhookSecret) throw new Error('Для webhook-режима задайте TELEGRAM_WEBHOOK_SECRET');
    const r = await tg('setWebhook', { url: `${config.appUrl}/api/bot/webhook`, secret_token: config.webhookSecret, allowed_updates: ['message', 'callback_query', 'pre_checkout_query', 'business_connection', 'business_message', 'chat_member', 'my_chat_member', 'chat_join_request'] });
    if (!r.ok) throw new Error(`setWebhook: ${r.description}`);
    webhookEnsured = true;
  } else {
    await tg('deleteWebhook');
    poll();
  }
}

