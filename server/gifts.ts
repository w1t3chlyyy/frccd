import { config } from './config.ts';
import { tg, notify } from './bot.ts';
import { giftEnqueue, giftPending, giftGet, giftClaim, giftFinish, giftSentCount, giftAttention, type GiftDelivery, type User } from './db.ts';

// Telegram Gift IDs are strings: never convert to JS Number (they exceed safe integer range).
const TEDDY_BEAR_ID = '5170233102089322756';
let cachedGift: {id:string; price:number; title:string} | null = null;
let resolvedAt = 0;
async function resolveGift(): Promise<{id:string; price:number; title:string} | null> {
  if (!config.botToken) return null;
  if (cachedGift && Date.now()-resolvedAt < 600_000) return cachedGift;
  const r = await tg('getAvailableGifts');
  const id = config.giftId || TEDDY_BEAR_ID;
  const g = r?.ok && Array.isArray(r.result?.gifts) ? r.result.gifts.find((x:any) => String(x.id) === id) : null;
  if (!g || !(Number(g.star_count)>0)) { console.error('[gifts] requested gift unavailable', id); return null; }
  cachedGift = {id,price:Number(g.star_count),title:'Мишка'};
  resolvedAt = Date.now();
  return cachedGift;
}
async function realStars(): Promise<number> {
  const r = await tg('getMyStarBalance');
  if (!r?.ok || !Number.isFinite(Number(r.result?.amount))) throw new Error('Не удалось узнать баланс Stars бота');
  return Number(r.result.amount);
}
export function giftEligible(user: User): boolean {
  if (!user?.tgId || (config.adminTgId > 0 && user.tgId === config.adminTgId)) return false;
  const username = String(user.username || '').replace(/^@/,'').toLowerCase();
  return !username || !config.giftExclude.includes(username);
}
async function alertAdmin(message:string) {
  console.warn('[gifts]', message);
  if (config.adminTgId > 0) await notify(config.adminTgId, `🎁 ${message}`);
}
/** No auto-retry after Telegram accepted the call or if its result is unknown. */
async function sendOne(p:GiftDelivery, gift:{id:string;price:number;title:string}):Promise<'sent'|'failed'|'busy'> {
  if (!(await giftClaim(p.tg_id))) return 'busy';
  let r:any;
  try {
    const caption = config.giftCaption.replace(/\{name\}/g,p.name || 'друг');
    r = await tg('sendGift',{user_id:p.tg_id,gift_id:gift.id,text:caption});
  } catch (e:any) {
    // Timeout/network error is ambiguous: Telegram may already have sent the gift.
    await giftFinish(p.tg_id,'uncertain',String(e?.message || e)).catch(console.error);
    await alertAdmin(`Неизвестен результат подарка для ${p.tg_id}. Проверьте историю Telegram вручную; автоматически повторять нельзя.`);
    return 'failed';
  }
  if (!r?.ok) {
    await giftFinish(p.tg_id,'failed',String(r?.description || 'Telegram error')).catch(console.error);
    await alertAdmin(`Telegram отклонил подарок для ${p.tg_id}: ${String(r?.description || 'ошибка')}.`);
    return 'failed';
  }
  try { await giftFinish(p.tg_id,'sent'); }
  catch (e:any) { await alertAdmin(`Подарок для ${p.tg_id} отправлен, но статус не сохранён. Повторно не отправляйте: ${String(e?.message || e)}`); }
  return 'sent';
}
export async function invoiceAdminStars(amount:number, payload:'gift_topup'|'stars_topup', note:string):Promise<boolean> {
  if (!config.botToken || config.adminTgId<=0 || !Number.isInteger(amount) || amount<=0) return false;
  try {
    const r = await tg('sendInvoice',{chat_id:config.adminTgId,title:payload==='gift_topup'?'Подарок за подписку':'Пополнение звёзд бота',description:note.slice(0,255),payload,currency:'XTR',prices:[{label:'Звёзды бота',amount}]});
    if (!r?.ok) console.error('[gifts] invoice failed:',r?.description);
    return !!r?.ok;
  } catch(e) { console.error('[gifts] invoice failed:',e); return false; }
}
/** Enqueue before attempting, then rely only on the real Telegram balance. */
export async function maybeSendGift(user:User):Promise<'sent'|'pending'|'skipped'> {
  if (!giftEligible(user)) return 'skipped';
  try {
    await giftEnqueue(user);
    const p = await giftGet(user.tgId!);
    if (!p || p.status !== 'pending') return 'skipped';
    if (!config.botToken) { console.error('[gifts] Telegram bot token is missing; gift remains pending'); return 'pending'; }
    const gift = await resolveGift();
    if (!gift) { await alertAdmin('Мишка недоступен в Telegram. Подарок сохранён в очереди.'); return 'pending'; }
    const balance = await realStars();
    if (balance < gift.price) {
      const ok = await invoiceAdminStars(gift.price-balance,'gift_topup',`Не хватает звёзд для подарка покупателю ${user.tgId}.`);
      if (!ok) await alertAdmin('Не удалось выставить счёт на звёзды. Подарок сохранён в очереди.');
      return 'pending';
    }
    return (await sendOne(p,gift)) === 'sent' ? 'sent' : 'pending';
  } catch(e:any) {
    await alertAdmin(`Не удалось обработать подарок для ${user.tgId}: ${String(e?.message || e)}`);
    return 'pending';
  }
}
/** Process only pending gifts. A sending/uncertain gift is never blindly retried. */
export async function drainGifts():Promise<void> {
  if (!config.botToken) return;
  const pending = await giftPending();
  if (!pending.length) return;
  const gift = await resolveGift();
  if (!gift) return;
  for (const p of pending) {
    if (await realStars() < gift.price) break;
    await sendOne(p,gift);
  }
}
export async function onStarsPaid(_amount:number):Promise<void> {
  // Telegram balance, not an incrementable application counter, is authoritative.
  await drainGifts();
}
export async function adminTopUpStars(amount:number):Promise<boolean> {
  return invoiceAdminStars(amount,'stars_topup',`Пополнение баланса подарков бота на ${amount}⭐.`);
}
export async function giftInfo():Promise<{balance:number;pending:{tgId:number;userId:string;name:string}[];sentCount:number;attention:GiftDelivery[];gift:{id:string;price:number;title:string}|null}> {
  const [balance,pending,sentCount,attention,gift] = await Promise.all([realStars(),giftPending(),giftSentCount(),giftAttention(),resolveGift()]);
  return {balance,pending:pending.map(p=>({tgId:Number(p.tg_id),userId:p.user_id || '',name:p.name})),sentCount,attention,gift};
}
