import { settingsGet, settingsSet, sb, useSupabase } from './db.ts';

/**
 * Тексты сообщений бота с правкой из админ-панели.
 * Реестр — источник дефолтных текстов; переопределения лежат в Supabase
 * (app_settings, key 'bot_texts'). Старые записи с entities тоже поддерживаются.
 * В тексте можно использовать:
 *   {name}, {url}, {until} … — переменные (подставляются при отправке);
 *   {👍|5368324170671202286} — premium-эмодзи.
 * Переменные и маркеры эмодзи не конфликтуют: у маркера всегда есть «|».
 */

export interface BotTextDef {
  /** Человекочитаемое название для админки. */
  title: string;
  /** Подсказка про переменные. */
  vars?: string;
  /** Текст по умолчанию (как было до правок). */
  def: string;
}

export const BOT_TEXTS: Record<string, BotTextDef> = {
  start: {
    title: 'Приветствие /start',
    vars: '{url} — ссылка на кабинет',
    def: 'Привет! Это бот Fracs.\n\nЧтобы войти, нажмите «Войти через Telegram» на странице {url}.\n\nПеред началом работы вы можете ознакомиться с правовыми документами по кнопкам ниже:',
  },
  login_ok: {
    title: 'Вход выполнен (после «Войти через Telegram»)',
    vars: '{name} — имя пользователя',
    def: '✅ Готово, {name}! Вернитесь в браузер — вход выполнится автоматически.\n\nПравовые документы сервиса доступны по кнопкам ниже:',
  },
  ref_ok: {
    title: 'Подписка по реф-ссылке подтверждена',
    vars: '{name} — имя пользователя',
    def: '✅ Спасибо, {name}! Вы подписались.\n\nНажмите кнопку ниже, чтобы войти в личный кабинет:',
  },
  link_expired: {
    title: 'Ссылка входа устарела',
    def: 'Ссылка устарела. Вернитесь на сайт и нажмите «Войти через Telegram» ещё раз.',
  },
  subs_gate: {
    title: 'Гейт: «подпишитесь на каналы»',
    def: 'Чтобы продолжить, подпишитесь на все каналы ниже — так вы получаете обновления и важные новости сервиса.\n\nПосле подписки нажмите «✅ Я подписался — проверить».',
  },
  open_cabinet: {
    title: '«Откройте личный кабинет» (без подписки)',
    vars: '{url} — ссылка на кабинет',
    def: 'Откройте личный кабинет: {url}',
  },
  docs: {
    title: 'Список правовых документов',
    def: 'Правовые документы сервиса Fracs:',
  },
  privacy: {
    title: '/privacy — политика конфиденциальности',
    vars: '{url} — ссылка на документ',
    def: '🔒 Политика конфиденциальности Fracs:\n{url}',
  },
  terms: {
    title: '/terms — пользовательское соглашение',
    vars: '{url} — ссылка на документ',
    def: '📄 Пользовательское соглашение Fracs:\n{url}',
  },
  subscription_active: {
    title: 'Подписка активна (после выдачи/оплаты)',
    vars: '{until} — дата, {url} — кабинет',
    def: '✅ Подписка Fracs активна до {until}. Кабинет: {url}',
  },
  subscription_expiring: {
    title: 'Напоминание: подписка скоро закончится',
    vars: '{days} — сколько дней осталось, {until} — дата, {url} — кабинет',
    def: '⏳ Подписка Fracs закончится через {days} дн. ({until}). Продлить: {url}',
  },
  limits_topup: {
    title: 'Лимиты Fracs AI пополнены',
    vars: '{tokens} — сколько начислено, {balance} — баланс, {url} — кабинет',
    def: '⚡️ Лимиты Fracs AI пополнены: +{tokens} токенов (баланс: {balance}). Кабинет: {url}',
  },
  tokens_granted: {
    title: 'Токены начислены после оплаты пакета',
    vars: '{tokens} — сколько начислено, {url} — кабинет',
    def: '⚡️ Токены Fracs AI зачислены: +{tokens}. Баланс не истекает — смотрите остаток в кабинете: {url}',
  },
  base_new_card: {
    title: 'Новая карточка в Базе',
    vars: '{name} — «: имя» или пусто, {count} — всего карточек',
    def: '🗂 Новая карточка в Базе{name}.\nВсего карточек в Базе: {count}',
  },
  mail_report: {
    title: 'Отчёт о рассылке открыток',
    vars: '{sent} — отправлено, {total} — всего, {failed} — блок «не доставлено» или пусто',
    def: '📤 Рассылка открыток завершена.\nОтправлено: {sent} из {total}.{failed}',
  },
  charge_warning_24h: {
    title: 'Предупреждение за день о списании с баланса (подписка)',
    vars: '{plan} — тариф, {until} — дата, {price} — сумма ₽, {balance} — баланс ₽, {status} — комментарий, {url} — кабинет',
    def: '⏳ Завтра ({until}) закончится подписка Fracs ({plan}).\nСписание за продление: {price} ₽ с основного баланса (сейчас: {balance} ₽).\n{status}\nКабинет: {url}',
  },
  site_expiring_24h: {
    title: 'Предупреждение за день о продлении сайта',
    vars: '{slug} — адрес сайта, {until} — дата, {price} — сумма ₽, {balance} — баланс ₽, {status} — комментарий, {url} — кабинет',
    def: '⏳ Завтра ({until}) заканчивается срок сайта {slug}.fracs.pro.\nПродление на 30 дней: {price} ₽ с основного баланса (сейчас: {balance} ₽).\n{status}\nКабинет: {url}',
  },
  site_renewed: {
    title: 'Сайт автоматически продлён с баланса',
    vars: '{slug} — адрес сайта, {until} — дата, {price} — сумма ₽, {url} — кабинет',
    def: '✅ Сайт {slug}.fracs.pro продлён до {until}.\nСписано {price} ₽ с основного баланса.\nКабинет: {url}',
  },
  channel_left: {
    title: 'Выход из обязательного канала или группы',
    vars: '{what}, {name}',
    def: '⚠️ Вы вышли или отписались от {what}{name}.\n\nЧтобы вернуть доступ к кабинету и боту, подпишитесь снова и нажмите «Я подписался — проверить».',
  },
  api_credit: {
    title: 'Пополнение API',
    vars: '{amount}, {balance}, {url}',
    def: `✅ Общий баланс Fracs пополнен на {amount} ₽ (текущий баланс: {balance} ₽).\nКабинет: {url}/app`,
  },
  wallet_credit: {
    title: 'Пополнение баланса',
    vars: '{amount}, {balance}, {url}',
    def: `✅ Основной баланс Fracs пополнен на {amount} ₽ (текущий баланс: {balance} ₽).\nКабинет: {url}/app`,
  },
  search_bonus: {
    title: 'Дополнительные запросы',
    vars: '{count}, {total}, {url}',
    def: `⚡️ Начислено +{count} доп. запросов поиска на сегодня (итого доп. лимит: +{total}).\nКабинет: {url}/app`,
  },
  site_extension: {
    title: 'Продление сайта вручную',
    vars: '{slug}, {days}, {date}, {url}',
    def: `🌐 Сайт {slug}.fracs.pro продлён на {days} дн. (до {date}).\nКабинет: {url}/app`,
  },
  transfer_credit: {
    title: 'Зачисление по реквизитам',
    vars: '{amount}, {balance}, {url}',
    def: `✅ Заявка по реквизитам подтверждена!\nОсновной баланс Fracs пополнен на {amount} ₽ (текущий баланс: {balance} ₽).\nКабинет: {url}/app`,
  },
  paid_publications: {
    title: 'Оплата публикаций',
    vars: '{count}, {balance}, {url}',
    def: `🌐 Оплата подтверждена! Начислено публикаций сайтов на 30 дней: +{count} (доступно: {balance}).\nКабинет: {url}/app`,
  },
  paid_extension: {
    title: 'Оплата продления сайта',
    vars: '{slug}, {days}, {date}, {url}',
    def: `🌐 Оплата подтверждена! Сайт {slug}.fracs.pro продлён на {days} дн. (до {date}).\nКабинет: {url}/app`,
  },
  extension_credit: {
    title: 'Публикация за продление',
    vars: '{balance}, {url}',
    def: `🌐 Оплата продления подтверждена! Начислена +1 публикация сайта на 30 дней (доступно: {balance}).\nКабинет: {url}/app`,
  },
  paid_search: {
    title: 'Оплата запросов',
    vars: '{count}, {total}, {url}',
    def: `⚡️ Оплата подтверждена! Начислено +{count} доп. запросов поиска на сегодня (итого доп. лимит: +{total}).\nКабинет: {url}/app`,
  },
  publication_credit: {
    title: 'Начисление публикаций',
    vars: '{count}, {balance}, {url}',
    def: `🌐 Начислено публикаций сайтов на 30 дней: +{count} (доступно: {balance}).\nОткрыть кабинет: {url}/app`,
  },
  course_access: {
    title: 'Доступ к Потоку V2',
    vars: '{url}',
    def: `🎓 Вам открыт доступ к курсу «Поток V2»!\nКабинет: {url}/app`,
  },
  task_ok: {
    title: 'Задание одобрено',
    vars: '',
    def: `✅ Задание одобрено! Награда активируется после окончания текущей подписки.`,
  },
  task_no: {
    title: 'Задание отклонено',
    vars: '{reason}',
    def: `Задание отклонено: {reason}\nМожно отправить его повторно.`,
  },
  ref_bonus: {
    title: 'Реферальный бонус',
    vars: '{amount}, {percent}, {buyer}, {purchase}',
    def: `💸 Реферальный бонус: +{amount} ₽ ({percent}%)\nПокупка приглашённого друга ({buyer}): {purchase}\nСумма зачислена на ваш баланс Fracs.`,
  },
  offer: {
    title: 'Публичная оферта',
    vars: '{url}',
    def: `📑 Публичная оферта Fracs:\n{url}/offer`,
  },
  login_prompt: {
    title: 'Подтверждение входа',
    vars: '',
    def: `🔑 Вы входите на сайт Fracs по ссылке из браузера.\n\nПодтвердите вход, только если сами нажали «Войти через Telegram». Иначе нажмите «Отменить».`,
  },
  login_cancel: {
    title: 'Вход отменён',
    vars: '',
    def: `🛡 Вход отменён. Если вы не инициировали вход — никто не получил доступ к вашему аккаунту.`,
  },
  login_confirm: {
    title: 'Вход подтверждён',
    vars: '',
    def: `✅ Вход подтверждён! Вернитесь в браузер.`,
  },
};

const SETTINGS_KEY = 'bot_texts';
export type StoredBotText = { text: string; entities?: Record<string, unknown>[] };
const ALIASES: Record<string, string> = { gate:'subs_gate', active:'subscription_active', remind:'subscription_expiring', stale:'link_expired', unknown:'open_cabinet' };
const canonical = (key: string) => ALIASES[key] || key;
const legacy = (key: string) => Object.entries(ALIASES).find(([,v]) => v === canonical(key))?.[0];
const asStored = (value: unknown): StoredBotText | null => {
  if (typeof value === 'string') return {text:value};
  if (value && typeof value === 'object' && typeof (value as any).text === 'string') {
    const v=value as StoredBotText;
    return {text:v.text, ...(Array.isArray(v.entities) ? {entities:v.entities} : {})};
  }
  return null;
};
async function readAll(): Promise<Record<string, unknown>> {
  if (useSupabase) {
    const result=await sb().from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
    if (result.error) throw result.error;
    const value=result.data?.value;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  const value=await settingsGet<Record<string, unknown>>(SETTINGS_KEY);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function pick(all: Record<string, unknown>, key: string): StoredBotText | null {
  const c=canonical(key), old=legacy(c);
  return asStored(all[c]) || (old ? asStored(all[old]) : null);
}
export async function getBotTemplate(key: string, fallback?: string): Promise<StoredBotText> {
  const def=BOT_TEXTS[canonical(key)]?.def ?? fallback ?? key;
  try { return pick(await readAll(),key) || {text:def}; }
  catch(e) { console.warn('[botTexts] load failed:', String(e).split('\n')[0]); return {text:def}; }
}
// Keep old /texts keys and the admin panel keys compatible without deleting unrelated texts.
let localWrite = Promise.resolve();
export async function saveBotTemplate(key: string, value: StoredBotText | null): Promise<void> {
  const primary = canonical(key);
  if (!Object.hasOwn(BOT_TEXTS, primary)) throw new Error('Неизвестный шаблон');
  const alias = legacy(primary);
  function merged(current: Record<string, unknown>) {
    const next = { ...current };
    for (const id of alias ? [primary, alias] : [primary]) {
      if (value) next[id] = value;
      else delete next[id];
    }
    return next;
  }
  if (!useSupabase) {
    const pending = localWrite.then(async () => settingsSet(SETTINGS_KEY, merged(await readAll())));
    localWrite = pending.catch(() => {});
    return pending;
  }
  // Retry against the latest revision if another editor saved a different card.
  for (let attempt = 0; attempt < 5; attempt++) {
    const table = sb().from('app_settings');
    const {data, error} = await table.select('value,updated_at').eq('key', SETTINGS_KEY).maybeSingle();
    if (error) throw error;
    const revision = Date.parse(data?.updated_at || '') || 0;
    const updated_at = new Date(Math.max(Date.now(), revision + 1)).toISOString();
    const row = { value: merged(data?.value || {}), updated_at };
    if (!data) {
      const insert = await sb().from('app_settings').insert({key: SETTINGS_KEY, ...row});
      if (!insert.error) return;
      if (insert.error.code === '23505') continue;
      throw insert.error;
    }
    const query = sb().from('app_settings').update(row).eq('key', SETTINGS_KEY);
    const guarded = data.updated_at == null ? query.is('updated_at', null) : query.eq('updated_at', data.updated_at);
    const result = await guarded.select('key').maybeSingle();
    if (result.error) throw result.error;
    if (result.data) return;
  }
  throw new Error('Тексты изменены другим редактором. Повторите сохранение.');
}
function adjustEntities(entities: Record<string, unknown>[], edits: {at:number; oldLen:number; newLen:number}[]) {
  return entities.map(original => {
    const e={...original}; const off=Number(e.offset), len=Number(e.length);
    if (!Number.isFinite(off) || !Number.isFinite(len)) return e;
    let shift=0, grow=0;
    for (const d of edits) {
      const delta=d.newLen-d.oldLen;
      if (d.at+d.oldLen<=off) shift+=delta;
      else if(d.at>=off && d.at+d.oldLen<=off+len) grow+=delta;
    }
    e.offset=off+shift;e.length=len+grow;return e;
  });
}
/** Telegram offsets are UTF-16 units, matching JavaScript string indices. */
export function renderBotTemplate(input: StoredBotText, vars: Record<string,string> = {}): StoredBotText {
  const values={...vars}; if(values.date==null && values.until!=null) values.date=values.until;
  if(values.until==null && values.date!=null) values.until=values.date;
  const changes: {at:number;oldLen:number;newLen:number}[]=[];
  let text=input.text.replace(/\{([a-z_][a-z0-9_]*)\}/gi,(m,k,off)=>{
    if(values[k]==null)return m; const v=values[k];changes.push({at:off,oldLen:m.length,newLen:v.length});return v;
  });
  let entities=adjustEntities(Array.isArray(input.entities)?input.entities:[],changes);
  const markerEdits: {at:number;oldLen:number;newLen:number}[]=[], added: Record<string,unknown>[]=[];
  let delta=0;
  text=text.replace(/\{([^{}|]+)\|(\d{1,64})\}/g,(m,emoji,id,off)=>{
    markerEdits.push({at:off,oldLen:m.length,newLen:emoji.length});
    added.push({type:'custom_emoji',offset:off+delta,length:emoji.length,custom_emoji_id:id});delta+=emoji.length-m.length;return emoji;
  });
  entities=[...adjustEntities(entities,markerEdits),...added].filter((e:any)=>e && e.type && Number.isInteger(e.offset) && Number.isInteger(e.length) && e.offset>=0 && e.length>0 && e.offset+e.length<=text.length && (e.type!=='custom_emoji'||e.custom_emoji_id))
    .sort((a,b)=>Number(a.offset)-Number(b.offset) || Number(b.length)-Number(a.length));
  return {text,...(entities.length ? {entities} : {})};
}
/** Preserve existing premium emoji in the web editor using its documented marker format. */
function editorText(value: StoredBotText): string {
  let text=value.text;
  const entities=(value.entities||[]).filter((e:any)=>e?.type==='custom_emoji' && /^\d{1,64}$/.test(String(e.custom_emoji_id||'')) && Number.isInteger(e.offset) && Number.isInteger(e.length) && Number(e.offset)>=0 && Number(e.length)>0 && Number(e.offset)+Number(e.length)<=value.text.length).sort((a,b)=>Number(b.offset)-Number(a.offset));
  for(const e of entities){const off=Number(e.offset),len=Number(e.length);text=text.slice(0,off)+'{'+value.text.slice(off,off+len)+'|'+String(e.custom_emoji_id)+'}'+text.slice(off+len);}
  return text;
}
export async function botText(key: string, vars: Record<string,string> = {}): Promise<string> {
  return renderBotTemplate(await getBotTemplate(key),vars).text;
}
export async function botTextsList(): Promise<Array<{key:string;title:string;vars:string;text:string;def:string;custom:boolean}>> {
  const all=await readAll();
  return Object.entries(BOT_TEXTS).map(([key,d])=>{const value=pick(all,key);return {key,title:d.title,vars:d.vars||'',text:value?editorText(value):d.def,def:d.def,custom:!!value};});
}
export async function saveBotText(key: string, text: string): Promise<void> {
  const def=BOT_TEXTS[key]; if(!def)throw new Error(`unknown_text_key: ${key}`);
  const clean=(text||'').replace(/\r\n/g,'\n');
  if(!clean.trim() || clean===def.def){await saveBotTemplate(key,null);return;}
  const old=pick(await readAll(),key);
  await saveBotTemplate(key,old && editorText(old)===clean ? old : {text:clean});
}
