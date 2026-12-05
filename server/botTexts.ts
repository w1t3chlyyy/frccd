import { settingsGet, settingsSet } from './db.ts';

/**
 * Тексты сообщений бота с правкой из админ-панели.
 * Реестр — источник дефолтных текстов; переопределения лежат в Supabase
 * (app_settings, key 'bot_texts' → { ключ: текст }) и кэшируются на 30 секунд.
 * В тексте можно использовать:
 *   {name}, {url}, {until} … — переменные (подставляются при отправке);
 *   {👍|5368324170671202286} — premium-эмодзи (parsePremiumEmoji в bot.ts).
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
};

const SETTINGS_KEY = 'bot_texts';
const TTL_MS = 30_000;

let overrides: Record<string, string> = {};
let loadedAt = 0;
let loading: Promise<void> | null = null;

async function load(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < TTL_MS) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const data = await settingsGet<Record<string, string>>(SETTINGS_KEY);
      overrides = data && typeof data === 'object' ? data : {};
      loadedAt = Date.now();
    } catch (e) {
      console.warn('[botTexts] load failed, использую дефолты:', String(e).split('\n')[0]);
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// Тёплый кэш: загружаем при старте процесса и обновляем раз в TTL.
void load();
setInterval(() => void load(true), TTL_MS).unref?.();

/** Текст сообщения: переопределение из админки или дефолт; {var} → значение. */
export async function botText(key: string, vars: Record<string, string> = {}): Promise<string> {
  const def = BOT_TEXTS[key];
  if (!def) return key; // неизвестный ключ — не падаем
  await load();
  const raw = overrides[key] ?? def.def;
  return raw.replace(/\{([a-z_][a-z0-9_]*)\}/g, (m, v) => (vars[v] != null ? vars[v] : m));
}

/** Список для админки: текущий текст (override или дефолт) + флаг «изменено». */
export async function botTextsList(): Promise<Array<{ key: string; title: string; vars: string; text: string; def: string; custom: boolean }>> {
  await load();
  return Object.entries(BOT_TEXTS).map(([key, d]) => {
    const custom = overrides[key] != null;
    return { key, title: d.title, vars: d.vars || '', text: overrides[key] ?? d.def, def: d.def, custom };
  });
}

/** Сохранить правку (пустой текст = вернуть дефолт). */
export async function saveBotText(key: string, text: string): Promise<void> {
  const def = BOT_TEXTS[key];
  if (!def) throw new Error(`unknown_text_key: ${key}`);
  await load();
  const clean = (text || '').replace(/\r\n/g, '\n');
  if (!clean.trim() || clean === def.def) delete overrides[key];
  else overrides[key] = clean;
  await settingsSet(SETTINGS_KEY, overrides);
  loadedAt = Date.now(); // свой процесс уже знает новое значение
}
