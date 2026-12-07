import crypto from 'node:crypto';
import { config, type PromoCode } from './config.ts';

/* ── Защита призовых промокодов рулетки от подделки ───────────────────────────
 * Код = FRACS-<NONCE>-<TAG>. TAG — HMAC-SHA256 (ключ выводится из SESSION_SECRET, на клиент не попадает)
 * от (nonce, владелец, скидка %, срок действия). Поэтому:
 *   • выдумать или подобрать код нельзя — нужен секрет сервера (50 бит подписи);
 *   • код привязан к конкретному пользователю: чужой аккаунт его не применит;
 *   • если кто-то поправит запись в хранилище (поднимет % скидки, продлит срок, сменит владельца) —
 *     подпись перестанет сходиться, и код отклоняется.
 * Это именно подпись, а не шифрование: код должен читаться пользователем, а защищать нужно целостность. */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без 0/O/1/I — код вводят руками
const NONCE_LEN = 10;
const TAG_LEN = 10;
export const ROULETTE_PREFIX = 'FRACS-';
export const rouletteNote = (userId: string) => `roulette:${userId}`;
export const isRouletteNote = (note: unknown) => String(note || '').startsWith('roulette:');

const key = () => crypto.createHmac('sha256', config.sessionSecret).update('promo-signing:v1').digest();

function toAlphabet(buf: Buffer, len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[buf[i] % ALPHABET.length];
  return out;
}

function tagFor(nonce: string, userId: string, percent: number, validUntil: string): string {
  const mac = crypto.createHmac('sha256', key()).update(`${nonce}|${userId}|${percent}|${validUntil}`).digest();
  return toAlphabet(mac, TAG_LEN);
}

/** Выпускает код для (пользователь, скидка, срок). validUntil — ISO-строка, как в записи промокода. */
export function issueRouletteCode(userId: string, percent: number, validUntil: string): string {
  const nonce = toAlphabet(crypto.randomBytes(NONCE_LEN), NONCE_LEN);
  return `${ROULETTE_PREFIX}${nonce}-${tagFor(nonce, userId, percent, validUntil)}`;
}

/** Проверяет подпись записи промокода. Работает по полям самой записи — правка хранилища не проходит. */
export function verifyRouletteCode(promo: Pick<PromoCode, 'code' | 'discountPercent' | 'validUntil' | 'note'>, userId: string | undefined): boolean {
  if (!userId || !promo.validUntil || promo.note !== rouletteNote(userId)) return false;
  const m = /^FRACS-([A-Z2-9]{10})-([A-Z2-9]{10})$/.exec(promo.code);
  if (!m) return false;
  const expected = Buffer.from(tagFor(m[1], userId, promo.discountPercent, promo.validUntil));
  const given = Buffer.from(m[2]);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
