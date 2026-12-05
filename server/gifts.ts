import { config } from './config.ts';
import { tg, notify } from './bot.ts';
import { settingsGet, settingsSet, type User } from './db.ts';

/* ── Подарок за покупку подписки (Telegram Stars) ─────────────────────────────
 * После активации подписки бот дарит пользователю подарок («мишка») с подписью.
 * Подарок платится звёздами с баланса бота. Баланс пополняется двумя способами:
 *  • автоматически — при нехватке звёзд бот выставляет счёт админу (sendInvoice, XTR),
 *    админ оплачивает → бот получает successful_payment → подарок уходит юзеру;
 *  • вручную — кнопка «Пополнить» в админ-панели (счёт придёт админу в бот).
 * Исключения: твин для тестов (@paxatikSMM, настраивается GIFT_EXCLUDE_USERNAMES)
 * и сам админ (ADMIN_TG_ID) — им подарки не выдаются. Подарок — один на пользователя.
 * Состояние (баланс/список подаренных/очередь) хранится в app_settings (key 'gifts'). */

interface GiftPending { tgId: number; userId: string; name: string }
interface GiftState { balance: number; sent: number[]; pending: GiftPending[] }
const KEY = 'gifts';

const emptyState = (): GiftState => ({ balance: 0, sent: [], pending: [] });
const getState = async (): Promise<GiftState> => ({ ...emptyState(), ...((await settingsGet<GiftState>(KEY)) || {}) });
const setState = (s: GiftState) => settingsSet(KEY, s);

/* Кэш выбранного подарка из getAvailableGifts: { id, price, title }. */
let cachedGift: { id: string; price: number; title: string } | null = null;
let resolvedAt = 0;

async function resolveGift(): Promise<{ id: string; price: number; title: string } | null> {
  if (!config.botToken) return null;
  if (cachedGift && Date.now() - resolvedAt < 600_000) return cachedGift;
  const r = await tg('getAvailableGifts');
  const gifts: any[] = r?.ok ? (r.result?.gifts || []) : [];
  if (!gifts.length) {
    console.warn('[gifts] getAvailableGifts: список пуст', r?.description || '');
    return null;
  }
  // Приоритет: GIFT_ID из env → подарок с «мишкой/bear» в названии → первый из списка.
  const g = (config.giftId && gifts.find((x) => String(x.id) === config.giftId))
    || gifts.find((x) => /bear|медвед|мишк|teddy/i.test(String(x.name || '')))
    || gifts[0];
  cachedGift = { id: String(g.id), price: Number(g.star_count) || 0, title: String(g.name || 'подарок') };
  resolvedAt = Date.now();
  console.log(`[gifts] выбран подарок: ${cachedGift.title} (${cachedGift.id}) — ${cachedGift.price}⭐`);
  return cachedGift;
}

function isExcluded(u: User): boolean {
  if (config.adminTgId > 0 && u.tgId === config.adminTgId) return true;
  const uname = String(u.username || '').replace(/^@/, '').toLowerCase();
  return !!uname && config.giftExclude.includes(uname);
}

/** Отправка подарка и списание звёзд. Вызывается только когда balance >= price. */
async function sendGiftNow(st: GiftState, p: GiftPending, gift: { id: string; price: number; title?: string }): Promise<void> {
  const caption = config.giftCaption.replace(/\{name\}/g, p.name || 'друг');
  const r = await tg('sendGift', { user_id: p.tgId, gift_id: gift.id, text: caption });
  if (!r?.ok) throw new Error(r?.description || 'sendGift failed');
  st.balance -= gift.price;
  st.sent.push(p.tgId);
  await setState(st);
  await notify(p.tgId, `🎁 ${caption}`).catch(() => { /* не критично */ });
  console.log(`[gifts] подарок отправлен: tgId=${p.tgId} (${gift.title}), остаток ${st.balance}⭐`);
}

/** Счёт админу в звёздах (sendInvoice, currency XTR). payload отличает ручное пополнение
 *  из админки ('stars_topup') от автоматического счёта за подарок ('gift_topup'). */
export async function invoiceAdminStars(amount: number, payload: 'gift_topup' | 'stars_topup', note: string): Promise<boolean> {
  if (!config.botToken || config.adminTgId <= 0 || !Number.isFinite(amount) || amount <= 0) return false;
  try {
    const r = await tg('sendInvoice', {
      chat_id: config.adminTgId,
      title: payload === 'gift_topup' ? 'Подарок за подписку' : 'Пополнение звёзд бота',
      description: note.slice(0, 255),
      payload,
      currency: 'XTR',
      prices: [{ label: payload === 'gift_topup' ? 'Подарок подписчику' : 'Баланс подарков Fracs', amount }],
    });
    if (!r?.ok) console.warn('[gifts] sendInvoice:', r?.description || r);
    return !!r?.ok;
  } catch (e: any) {
    console.error('[gifts] sendInvoice:', e?.message || e);
    return false;
  }
}

/** После покупки подписки: дарим подарок, если ещё не дарили и юзер не в исключениях.
 *  Звёзд хватает — шлём сразу; нет — юзер встаёт в очередь, админу выставляется счёт. */
export async function maybeSendGift(user: User): Promise<'sent' | 'invoiced' | 'skipped'> {
  try {
    if (!user?.tgId || !config.botToken) return 'skipped';
    if (isExcluded(user)) return 'skipped';
    const gift = await resolveGift();
    if (!gift || gift.price <= 0) return 'skipped';
    const st = await getState();
    if (st.sent.includes(user.tgId)) return 'skipped'; // один подарок на пользователя
    const p: GiftPending = { tgId: user.tgId, userId: user.id, name: user.firstName || '' };
    if (st.balance >= gift.price) {
      await sendGiftNow(st, p, gift);
      return 'sent';
    }
    if (!st.pending.some((x) => x.tgId === p.tgId)) {
      st.pending.push(p);
      await setState(st);
    }
    await invoiceAdminStars(gift.price, 'gift_topup',
      `Не хватает звёзд на подарок ${gift.title} (${gift.price}⭐) для @${user.username || user.tgId}. Баланс бота: ${st.balance}⭐.`);
    return 'invoiced';
  } catch (e: any) {
    console.error('[gifts] maybeSendGift:', e?.message || e);
    return 'skipped';
  }
}

/** successful_payment (XTR) от админа: пополняем баланс и разбираем очередь подарков. */
export async function onStarsPaid(amount: number): Promise<void> {
  if (!Number.isFinite(amount) || amount <= 0) return;
  const st = await getState();
  st.balance += amount;
  await setState(st);
  await notify(config.adminTgId, `⭐️ Зачислено +${amount}⭐ в баланс подарков бота. Баланс: ${st.balance}⭐.`).catch(() => {});
  const gift = await resolveGift();
  if (!gift || gift.price <= 0) return;
  while (st.pending.length && st.balance >= gift.price) {
    const p = st.pending[0];
    if (st.sent.includes(p.tgId)) { st.pending.shift(); continue; } // страховка от дублей
    try {
      await sendGiftNow(st, p, gift);
    } catch (e: any) {
      console.error('[gifts] очередь подарков, пропуск:', e?.message || e);
      break; // не списали звёзды — вернёмся к этому юзеру при следующем пополнении
    }
    st.pending.shift();
    await setState(st);
  }
}

/** Ручное пополнение из админ-панели: счёт админу на указанное число звёзд. */
export async function adminTopUpStars(amount: number): Promise<boolean> {
  return invoiceAdminStars(amount, 'stars_topup', `Пополнение баланса подарков бота на ${amount}⭐.`);
}

/** Сводка для админ-панели (таб «Звёзды»). */
export async function giftInfo(): Promise<{ balance: number; pending: GiftPending[]; sentCount: number; gift: { id: string; price: number; title: string } | null }> {
  const st = await getState();
  const gift = await resolveGift().catch(() => null);
  return { balance: st.balance, pending: st.pending, sentCount: st.sent.length, gift };
}
