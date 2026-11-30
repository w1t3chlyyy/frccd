import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { config, loadTokenPacks } from './config.ts';
import { getUser, isAdminTg, getActiveFeatures, getTraining, isSubscribed, rateLimit, consumeBudgetWindow, getBudgetWindow, refundBudgetWindow, aiUsageToday, aiUsageAdd, aiTokensGet, aiTokensSpend, demoCreate, demoGet, demoCounts, cardSave, cardCount, cardList, cardGet, cardDelete, cardSetPostcard, getBusinessConnection } from './db.ts';
import { requireAuth } from './auth.ts';
import { searchTg } from './providers.ts';
import { cleanText } from './util.ts';
import { checkChannelSubs, businessSendPhoto, businessSendMessage, notify, notifyWithBanner, publicUrl } from './bot.ts';
import { createPayment, type PaymentMethod } from './payments.ts';
import { DESIGN_VERSION, DESIGN_LIBRARIES, FRACS_DESIGN_SYSTEM } from './aiDesign.ts';

/**
 * Программа Fracs Parser: ключ лицензии, проверка подписки и выдача файлов только платным пользователям.
 * Файлы лежат в приватном GitHub Release (собираются workflow build-app.yml) либо по прямым ссылкам из env.
 */
export const appRouter = Router();

const env = process.env;
const REPO = env.APP_RELEASE_REPO || ''; // owner/repo
const TOKEN = env.APP_RELEASE_TOKEN || ''; // fine-grained token с доступом Contents: read

export const PLATFORMS = [
  { id: 'windows', label: 'Windows 10 / 11', match: 'windows', envUrl: 'APP_URL_WINDOWS' },
  { id: 'macos-arm', label: 'macOS (Apple Silicon: M1–M4)', match: 'macos-arm64', envUrl: 'APP_URL_MACOS_ARM' },
  { id: 'macos-intel', label: 'macOS (Intel)', match: 'macos-x64', envUrl: 'APP_URL_MACOS_INTEL' },
  { id: 'linux', label: 'Linux (x64)', match: 'linux', envUrl: 'APP_URL_LINUX' },
] as const;

const h = (fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/* ── ключ лицензии: подписанный id пользователя (без хранения в базе) ── */

// Ключ лицензии подписывается отдельным секретом (LICENSE_SECRET), если он задан,
// чтобы утечка sessionSecret не позволяла подделывать лицензии, и наоборот.
const mac = (uid: string) => crypto.createHmac('sha256', process.env.LICENSE_SECRET || config.sessionSecret).update('fracs-app-license:' + uid).digest('base64url').slice(0, 24);

export const licenseKey = (uid: string) => `fracs.${Buffer.from(uid).toString('base64url')}.${mac(uid)}`;

function parseKey(key: unknown): string | null {
  if (typeof key !== 'string') return null;
  const [prefix, enc, sig] = key.trim().split('.');
  if (prefix !== 'fracs' || !enc || !sig) return null;
  const uid = Buffer.from(enc, 'base64url').toString();
  const expected = mac(uid);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? uid : null;
}

/* ── релиз с файлами ── */

interface Asset { id: number; name: string; url: string; browserUrl: string }
let cache: { at: number; tag: string; assets: Asset[] } | null = null;

async function release(): Promise<{ tag: string; assets: Asset[] } | null> {
  // Токен нужен только для приватного репо; публичный (например w1t3chlyyy/frccd) читается анонимно.
  if (!REPO) return null;
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache;
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return null;
  const j: any = await r.json();
  cache = { at: Date.now(), tag: String(j.tag_name || ''), assets: (j.assets || []).map((a: any) => ({ id: a.id, name: String(a.name), url: String(a.url), browserUrl: String(a.browser_download_url || '') })) };
  return cache;
}

const assetFor = (rel: { assets: Asset[] } | null, match: string) => rel?.assets.find((a) => a.name.toLowerCase().includes(match));

const needSub = (res: Response) => res.status(402).json({ error: 'subscription_required', message: 'Программа доступна по подписке.' });

appRouter.get('/info', requireAuth, h(async (req, res) => {
  const u = req.user!;
  if (!isSubscribed(u)) return void needSub(res);
  const rel = await release().catch(() => null);
  res.json({
    key: licenseKey(u.id),
    until: u.subscriptionUntil,
    version: rel?.tag ?? null,
    platforms: PLATFORMS.map((p) => ({ id: p.id, label: p.label, available: Boolean(env[p.envUrl] || assetFor(rel, p.match)) })),
  });
}));

appRouter.get('/download/:platform', requireAuth, h(async (req, res) => {
  const u = req.user!;
  if (!isSubscribed(u)) return void needSub(res);
  const p = PLATFORMS.find((x) => x.id === req.params.platform);
  if (!p) return void res.status(404).json({ error: 'not_found' });

  const direct = env[p.envUrl];
  if (direct) return void res.redirect(302, direct);

  const asset = assetFor(await release().catch(() => null), p.match);
  if (!asset) return void res.status(404).json({ error: 'not_built', message: 'Сборка для этой системы ещё не опубликована.' });
  // Публичный репо (без токена): редирект на постоянную browser_download_url — отдаётся с CDN GitHub и не истекает.
  if (!TOKEN && asset.browserUrl) return void res.redirect(302, asset.browserUrl);
  // Приватный ассет: GitHub отвечает редиректом на подписанную ссылку, действующую несколько минут.
  const r = await fetch(asset.url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/octet-stream' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  const loc = r.headers.get('location');
  if (!loc) return void res.status(502).json({ error: 'download_failed', message: 'Не удалось получить файл. Попробуйте позже.' });
  res.redirect(302, loc);
}));

/** semver: true если a < b (например '2.0.0' < '2.1.0'). Пустые/нечислительные → false.
 *  Дублирует desktop license.py:_ver_lt, чтобы сервер мог сам блокировать устаревшую программу. */
function semverLt(a: string, b: string): boolean {
  if (!a || !b) return false;
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  while (pa.length < pb.length) pa.push(0);
  while (pb.length < pa.length) pb.push(0);
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] < pb[i]) return true;
    if (pa[i] > pb[i]) return false;
  }
  return false;
}

let cachedSigningKey: { raw: string; key: crypto.KeyObject | null } = { raw: '', key: null };

function getLicenseSigningKey(): crypto.KeyObject | null {
  const raw = config.licenseSigningKey;
  if (!raw) return null;
  if (cachedSigningKey.raw === raw) return cachedSigningKey.key;
  let key: crypto.KeyObject | null = null;
  try {
    const normalized = raw.replace(/\\n/g, '\n').trim();
    if (normalized.includes('BEGIN PRIVATE KEY')) {
      key = crypto.createPrivateKey({ key: normalized, format: 'pem', type: 'pkcs8' });
    } else if (/^[0-9a-f]{64}$/i.test(normalized)) {
      const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(normalized, 'hex')]);
      key = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    } else {
      const buf = Buffer.from(normalized.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      if (buf.length === 32) {
        const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), buf]);
        key = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
      } else if (buf.length > 32) {
        key = crypto.createPrivateKey({ key: buf, format: 'der', type: 'pkcs8' });
      }
    }
    if (key && key.asymmetricKeyType !== 'ed25519') key = null;
  } catch (e) {
    console.error('[license] invalid LICENSE_SIGNING_KEY:', (e as any)?.message || e);
    key = null;
  }
  cachedSigningKey = { raw, key };
  return key;
}

function extractReleaseVersion(tag?: string | null): string {
  const m = String(tag || '').trim().match(/(\d+(?:\.\d+){1,3})/);
  return m ? m[1] : '';
}

/** Вызывается самой программой: активна ли подписка у владельца ключа.
 *  Тело: {key, version, nonce?}. version обязателен (без него или < minVersion → 426 update_required).
 *  Если APP_MIN_VERSION не задан, берём версию последнего GitHub Release (при новом релизе 1.1.8 → 1.1.9
 *  предыдущие версии автоматически получают обязательное обновление).
 *  Ответ подписывается Ed25519 (LICENSE_SIGNING_KEY), включая nonce и sha256(key), чтобы исключить
 *  подмену/повтор и офлайн-подделку fracs_license.json. */
appRouter.post('/verify', h(async (req, res) => {
  // failClosed=true: при сбое Supabase не пропускаем перебор ключей лицензии.
  if (!(await rateLimit(`app-verify:${req.ip}`, 60, 10 * 60_000, true))) return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  const rawKey = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
  const uid = parseKey(rawKey);
  if (!uid) return void res.json({ ok: false, reason: 'invalid' });
  const user = await getUser(uid);
  if (!user) return void res.json({ ok: false, reason: 'invalid' });
  if (!isSubscribed(user)) return void res.json({ ok: false, reason: 'expired' });
  if (!(await checkChannelSubs(user.tgId))) return void res.json({ ok: false, reason: 'channels_required' });
  const rel = config.appMinVersion && config.appLatestVersion ? null : await release().catch(() => null);
  const relVer = extractReleaseVersion(rel?.tag);
  const minVersion = config.appMinVersion || relVer || '';
  const latestVersion = config.appLatestVersion || relVer || minVersion || '';
  const downloadUrl = `${publicUrl()}/app`;
  // Обязательная проверка версии: отсутствие или устаревшая версия → 426 update_required.
  const cliVer = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
  const validVer = /^\d+(?:\.\d+){1,3}$/.test(cliVer);
  if (!validVer || (minVersion && semverLt(cliVer, minVersion))) {
    return void res.status(426).json({
      ok: false, reason: 'update_required',
      min_version: minVersion || null,
      latest_version: latestVersion || null,
      download_url: downloadUrl,
      message: 'Вышло обновление программы. Скачайте новую версию — все данные сохранятся.',
    });
  }
  const rawNonce = typeof req.body?.nonce === 'string' ? req.body.nonce.trim() : '';
  if (rawNonce && !/^[A-Za-z0-9_-]{1,128}$/.test(rawNonce)) {
    return void res.status(400).json({ ok: false, reason: 'bad_nonce' });
  }
  const features = await getActiveFeatures(user);
  const plan = user.planId || 'start';
  const keyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
  const signedObj = {
    ok: true,
    until: user.subscriptionUntil,
    name: user.firstName,
    plan,
    features,
    minVersion: minVersion || null,
    latestVersion: latestVersion || null,
    keyHash,
    nonce: rawNonce || null,
    issuedAt: Math.floor(Date.now() / 1000),
  };
  const signingKey = getLicenseSigningKey();
  let envelope: { payload?: string; sig?: string } = {};
  if (signingKey) {
    const payload = Buffer.from(JSON.stringify(signedObj), 'utf8').toString('base64url');
    const sig = crypto.sign(null, Buffer.from(payload, 'ascii'), signingKey).toString('base64url');
    envelope = { payload, sig };
  }
  res.json({
    ok: true,
    until: signedObj.until,
    name: signedObj.name,
    plan: signedObj.plan,
    features: signedObj.features,
    minVersion: signedObj.minVersion,
    latestVersion: signedObj.latestVersion,
    download_url: downloadUrl,
    nonce: signedObj.nonce,
    issuedAt: signedObj.issuedAt,
    ...envelope,
  });
}));

/** Раздел «Обучение» для программы: ключ лицензии вместо cookie, только для тарифа с features.training. */
appRouter.post('/training', h(async (req, res) => {
  if (!(await rateLimit(`app-training-ip:${req.ip}`, 60, 10 * 60_000))) {
    return void res.status(429).json({ ok: false, error: 'Слишком часто. Подождите.' });
  }
  const uid = parseKey(req.body?.key);
  const user = uid ? await getUser(uid) : null;
  if (!user) return void res.status(401).json({ ok: false, error: 'Неверный ключ лицензии' });
  if (!isSubscribed(user)) return void res.status(402).json({ ok: false, error: 'Подписка закончилась' });
  if (!(await checkChannelSubs(user.tgId))) return void res.status(403).json({ ok: false, error: 'channels_required', message: 'Подпишитесь на обязательные каналы в боте Fracs.' });
  const features = await getActiveFeatures(user);
  if (!features.includes('training')) {
    return void res.status(402).json({ ok: false, error: 'training_required', message: 'Раздел «Обучение» доступен на тарифах PRO и Ultra.' });
  }
  res.json({ ok: true, lessons: await getTraining() });
}));

/** Парсер карт может запускаться подписчиком не чаще одного раза за 6 часов. */
appRouter.post('/parse-start', h(async (req, res) => {
  if (!(await rateLimit(`app-parse-ip:${req.ip}`, 60, 10 * 60_000))) {
    return void res.status(429).json({ ok: false, error: 'rate_limited', message: 'Слишком часто. Подождите.' });
  }
  const uid = parseKey(req.body?.key);
  const user = uid ? await getUser(uid) : null;
  if (!user) return void res.status(401).json({ ok: false, error: 'invalid', message: 'Неверный ключ лицензии.' });
  if (!isSubscribed(user)) return void res.status(402).json({ ok: false, error: 'expired', message: 'Подписка закончилась.' });
  if (!(await checkChannelSubs(user.tgId))) return void res.status(403).json({ ok: false, error: 'channels_required', message: 'Подпишитесь на обязательные каналы в боте Fracs.' });
  const feats = await getActiveFeatures(user);
  if (!feats.includes('cards')) return void res.status(403).json({ ok: false, error: 'plan', message: 'Парсинг карт доступен с тарифа Start.' });
  // Лимит «раз в 6 часов» не действует для админа (ADMIN_TG_ID).
  if (user.tgId !== config.adminTgId && !(await rateLimit(`maps-cooldown:${user.id}`, 1, 6 * 60 * 60_000))) {
    return void res.status(429).json({
      ok: false,
      error: 'cooldown',
      message: 'Следующий парсинг будет доступен через 6 часов после предыдущего запуска.',
    });
  }
  res.json({ ok: true });
}));

/** Telegram-поиск для программы: ключ лицензии вместо cookie. */
appRouter.post('/tg-search', h(async (req, res) => {
  if (!(await rateLimit(`app-tg-ip:${req.ip}`, 60, 10 * 60_000))) return void res.status(429).json({ ok: false, error: 'Слишком часто. Подождите.' });
  const uid = parseKey(req.body?.key);
  const user = uid ? await getUser(uid) : null;
  if (!user) return void res.status(401).json({ ok: false, reason: 'invalid', error: 'Неверный ключ лицензии' });
  if (!isSubscribed(user)) return void res.status(402).json({ ok: false, reason: 'expired', error: 'Подписка закончилась' });
  if (!(await checkChannelSubs(user.tgId))) return void res.status(403).json({ ok: false, error: 'channels_required', message: 'Подпишитесь на обязательные каналы в боте Fracs.' });
  const feats = await getActiveFeatures(user);
  if (!feats.includes('telegram')) return void res.status(403).json({ ok: false, error: 'plan', message: 'Telegram-поиск доступен с тарифа Start.' });
  if (!(await rateLimit(`app-tg-user:${user.id}`, 20, 10 * 60_000))) return void res.status(429).json({ ok: false, error: 'Лимит: 20 поисков за 10 минут' });

  const phrase = cleanText(req.body?.phrase, 120);
  const days = Math.min(3, Math.max(1, Math.round(Number(req.body?.days) || 3)));
  if (phrase.length < 3) return void res.status(400).json({ ok: false, error: 'Опишите, что ищут: например, «нужен сайт»' });
  try {
    const r = await searchTg(phrase, days, true);
    res.json({ ok: true, rows: r.rows ?? [], stats: r.stats });
  } catch (e: any) {
    console.error('[app tg-search]', e);
    res.status(502).json({ ok: false, error: e?.message || 'Ошибка источника' });
  }
}));


// ═════════════════════════════════════════════════════════════════════════════
// Fracs AI: прокси к OpenRouter (apply_fixes.py, обновление 9).
// Ключ OpenRouter хранится ТОЛЬКО на сервере (config.openrouterApiKey); программа
// шлёт чат на /api/app/ai с лицензионным ключом в Authorization. Доступ — фича
// 'fracs_ai' тарифа Ultra. Модели — GET /api/app/ai/models (кэш 10 минут).
// ═════════════════════════════════════════════════════════════════════════════
const OR_MODELS_TTL = 10 * 60_000;
let orModelsCache: { at: number; list: any[] } = { at: 0, list: [] };

function orAuthKey(req: any): string {
  // Ключ лицензии программы: Authorization: Bearer <license_key>
  const h = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (h) return h;
  // Фолбэк: { key: ... } в теле (единый стиль остальных /api/app эндпоинтов).
  const k = req.body?.key;
  return typeof k === 'string' ? k.trim() : '';
}

async function fracsAiGate(req: any, allowPhrases = false): Promise<{ user: any; features: string[] } | { error: [number, any] }> {
  // Программа шлёт ключ лицензии «fracs.<id>.<подпись>», а не голый UUID: проверяем подпись.
  const raw = orAuthKey(req);
  const uid = raw.length <= 256 ? parseKey(raw) : null;
  if (!uid) return { error: [401, { ok: false, reason: 'invalid' }] };
  const user = await getUser(uid);
  if (!user) return { error: [401, { ok: false, reason: 'invalid' }] };
  if (!isSubscribed(user)) return { error: [402, { ok: false, reason: 'expired' }] };
  if (!(await checkChannelSubs(user.tgId))) return { error: [403, { ok: false, reason: 'channels_required' }] };
  const features = await getActiveFeatures(user);
  const full = features.includes('fracs_ai') || features.includes('ai');
  if (!full && !(allowPhrases && features.includes('ai_phrases'))) {
    return { error: [402, { ok: false, error: 'fracs_ai_required', message: 'Fracs AI доступен на тарифе Ultra. Оформите Ultra в кабинете.' }] };
  }
  return { user, features };
}

// ── Лимиты Fracs AI (ключ OpenRouter — ваш, поэтому всё считаем на сервере) ──────────────
// Клиентским лимитам верить нельзя: программа работает на чужом ПК. Свой API-ключ
// пользователя сюда вообще не попадает — он ходит напрямую к провайдеру и без лимитов.
// Все пороги меняются переменными окружения (значения по умолчанию — ниже).
const envNum = (k: string, d: number) => { const n = Number(process.env[k]); return Number.isFinite(n) && n > 0 ? n : d; };
const AI_LIMITS = {
  perMinute: envNum('AI_USER_PER_MIN', 40),             // всплеск: не больше N запросов в минуту
  perHour: envNum('AI_USER_PER_HOUR', 300),             // …в час (щедро для чата и генератора фраз)
  dailyComplexity: envNum('AI_DAILY_COMPLEXITY', 250),  // бюджет сложности сайтов/чата на окно
  dailyPhrases: envNum('AI_DAILY_PHRASES', 500),        // отдельный щедрый лимит для генерации фраз Telegram
  perDayWindowMs: envNum('AI_USER_DAY_WINDOW_MS', 10 * 3_600_000), // окно сброса — 10 часов
  // Токены Fracs AI (RusApix): у обычных пользователей безлимита нет — только щедрый лимит
  // «100 тыс. токенов за окно». Исчерпал окно → блок до его сброса (6 часов). Админу — безлимит.
  tokenBudget: envNum('AI_USER_TOKEN_BUDGET', 100_000),            // включённый лимит токенов на окно
  tokenWindowMs: envNum('AI_USER_TOKEN_WINDOW_MS', 6 * 3_600_000), // окно лимита токенов — 6 часов
  userDailyUsd: envNum('AI_USER_DAILY_USD', 20),        // потолок расходов на бесплатной дневной квоте
  globalDailyUsd: envNum('AI_GLOBAL_DAILY_USD', 250),   // аварийный предохранитель: общий бюджет в сутки
  maxTokens: envNum('AI_MAX_TOKENS', 12000),            // потолок ответа модели
  maxInputChars: envNum('AI_MAX_INPUT_CHARS', 100000),  // правка макета шлёт страницу целиком + дизайн-промт + бриф
  maxImages: 3,
};
// Маркер дизайн-системы: если программа прислала system с этим маркером — свой не дублируем.
const DESIGN_MARKER = 'DESIGN_SYSTEM_VERSION:';
// Публичные псевдонимы Fracs AI → внутренние модели (чтобы клиент не знал и не показывал базовые модели).
const isOllamaActive = (): boolean => (
  config.fracsAiBackend === 'ollama'
    ? Boolean(config.ollamaApiKey)
    : config.fracsAiBackend === 'openrouter'
      ? false
      : Boolean(config.ollamaApiKey)
);
const hasAnyAiKey = (): boolean => Boolean(config.rusapixApiKey || config.ollamaApiKey || config.openrouterApiKey || config.cohereApiKey || config.qwenApiKey || config.freeProviders.length);

const COHERE_MODEL = 'command-a-03-2025';
const FRACS_BUILD_MODEL = (process.env.FRACS_AI_BUILD_MODEL || (isOllamaActive() ? 'glm-5.3-flash' : 'anthropic/claude-sonnet-4')).trim();
const FRACS_FAST_MODEL = (process.env.FRACS_AI_FAST_MODEL || (isOllamaActive() ? 'deepseek-v4.1-flash:1017' : 'deepseek/deepseek-chat')).trim();
const FRACS_EDIT_MODEL = (config.cohereApiKey || (config.openrouterApiKey && !isOllamaActive()))
  ? COHERE_MODEL
  : FRACS_FAST_MODEL;
const FRACS_MODEL_ALIASES: Record<string, string> = {
  'fracs-ai': FRACS_BUILD_MODEL,
  'fracs-ai-build': FRACS_BUILD_MODEL,
  'fracs-ai-pro': FRACS_BUILD_MODEL,
  auto: FRACS_BUILD_MODEL,
  'fracs-ai-fast': FRACS_FAST_MODEL,
  'fracs-ai-chat': FRACS_FAST_MODEL,
  'fracs-ai-edit': FRACS_EDIT_MODEL,
  'fracs-ai-copy': FRACS_EDIT_MODEL,
};
// Белый список моделей Fracs AI (оставлен и для обратной совместимости со старыми версиями программы).
// Расширять через env AI_ALLOWED_MODELS.
const AI_MODELS = new Set((process.env.AI_ALLOWED_MODELS ||
  'anthropic/claude-sonnet-4,anthropic/claude-3.5-sonnet,google/gemini-2.5-flash,deepseek-v4-pro:0813,deepseek-v4.1-flash:1017,deepseek-v4.1-flash,glm-5.3,glm-5.3-flash,gemma4:31b,kimi-k3.1-pro,mistral-large-4,minimax-m3.1-flash,anthropic/claude-sonnet-5.5,openai/gpt-5.6-terra-pro,openai/gpt-6.1-terra,openai/gpt-6-luna,deepseek/deepseek-v4-pro-0813,deepseek/deepseek-v4.1-flash-1017,openai/gpt-4o-mini,anthropic/claude-3.5-haiku,google/gemini-2.0-flash-001,meta-llama/llama-3.3-70b-instruct,deepseek/deepseek-chat,qwen/qwen-2.5-72b-instruct,command-a-03-2025')
  .split(',').map((s) => s.trim()).filter(Boolean));
// $ за 1M токенов (вход, выход) — ПРИБЛИЗИТЕЛЬНО, нужно только для оценки «до запроса»
// и если провайдер не вернул фактическую стоимость.
const AI_PRICE: Record<string, [number, number]> = {
  // Ollama Cloud (для внутреннего учёта квот)
  'deepseek-v4-pro:0813': [0.15, 0.8],
  'deepseek-v4.1-flash:1017': [0.1, 0.4], 'deepseek-v4.1-flash': [0.1, 0.4],
  'glm-5.3': [0.2, 0.8], 'glm-5.3-flash': [0.1, 0.4],
  'gemma4:31b': [0.1, 0.3], 'kimi-k3.1-pro': [0.3, 1.2],
  'mistral-large-4': [0.3, 1.2], 'minimax-m3.1-flash': [0.1, 0.4],
  // премиум-кодинг (генерация сайтов, OpenRouter)
  'anthropic/claude-sonnet-4': [3, 15], 'anthropic/claude-3.5-sonnet': [3, 15],
  'google/gemini-2.5-flash': [0.15, 0.6],
  'anthropic/claude-sonnet-5.5': [2, 10], 'openai/gpt-5.6-terra-pro': [2, 12],
  'openai/gpt-6.1-terra': [0.15, 0.6], 'openai/gpt-6-luna': [0.15, 0.6],
  'deepseek/deepseek-v4-pro-0813': [0.1, 5], 'deepseek/deepseek-v4.1-flash-1017': [0.15, 0.6],
  // бюджетные (чат/фразы)
  'openai/gpt-4o-mini': [0.15, 0.6], 'anthropic/claude-3.5-haiku': [0.8, 4],
  'google/gemini-2.0-flash-001': [0.1, 0.4], 'meta-llama/llama-3.3-70b-instruct': [0.12, 0.3],
  'deepseek/deepseek-chat': [0.3, 0.9], 'qwen/qwen-2.5-72b-instruct': [0.12, 0.39],
  // Cohere Command A: $2.5 / $10 за 1M токенов, контекст 256K, но не больше 8000 токенов ответа
  'command-a-03-2025': [2.5, 10],
  // Qwen Model Studio (ориентировочно, для учёта квот; уточните в консоли Alibaba Cloud)
  [config.qwenModel]: [0.4, 1.2],
};

// ── Cohere работает ВМЕСТЕ с OpenRouter / Ollama ─────────────────────────────
// Command A пишет тексты/арт-дирекшн и вычитывает готовый сайт (задачи copy / critique),
// вёрстку собирает основная модель. Прямой ключ Cohere — приоритет.
const COHERE_VIA_OR = 'cohere/command-a';
const COHERE_MAX_OUT = 8000;
const MODELS_NO_TEMP = new Set([
  'anthropic/claude-sonnet-5.5',
  'openai/gpt-5.6-terra-pro',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
]);
const MODELS_LOW_REASONING = new Set([
  'anthropic/claude-sonnet-5.5',
  'openai/gpt-5.6-terra-pro',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
]);
// 'cohere' | 'openrouter' | 'ollama' | 'qwen' | 'free:<id>' (бесплатные запасные провайдеры, у каждого свой circuit breaker)
type Via = string;
type Upstream = { url: string; key: string; body: any; via: Via; model: string };
const isQwenModel = (m: string): boolean => m === config.qwenModel;

function prepareUpstreamBody(baseBody: any, targetModel: string, stripExtra = false): any {
  const out: any = { ...baseBody, model: targetModel };
  if (MODELS_NO_TEMP.has(targetModel) || stripExtra) {
    delete out.temperature;
  }
  if (!stripExtra && MODELS_LOW_REASONING.has(targetModel) && !out.reasoning) {
    out.reasoning = { effort: 'low' };
  } else if (stripExtra) {
    delete out.reasoning;
    delete out.usage;
  }
  return out;
}

// ── RusApix: первый движок Fracs AI ──────────────────────────────────────────
// Кандидаты в цепочке имеют вид 'rusapix:<id модели>' (как 'free:<id>'), чтобы не путаться с одноимёнными
// моделями Ollama. Для сайтов/правок первой идёт «строительная» модель, для чата/текстов — быстрая;
// для фраз Telegram RusApix ставится В КОНЕЦ цепочки (только если остальные не справились).
// Точные id моделей подтягиваем из GET /models (кэш 10 минут); при недоступности каталога берём id из env.
const RUSAPIX_CATALOG_TTL = 10 * 60_000;
// Модели RusApix отвечают и собирают сайт медленно — таймауты у него больше, чем у остальных (меняются через env, мс).
const RUSAPIX_FIRST_TOKEN_MS = envNum('RUSAPIX_FIRST_TOKEN_MS', process.env.VERCEL ? 120_000 : 150_000); // ждать первый ответ
const RUSAPIX_REASONING_MS = envNum('RUSAPIX_REASONING_MS', process.env.VERCEL ? 180_000 : 240_000);    // ждать текст после «размышлений»
const RUSAPIX_IDLE_MS = envNum('RUSAPIX_IDLE_MS', 120_000);                                             // пауза между чанками стрима
// RusApix — единственный движок Fracs AI. Остальные провайдеры (Ollama, OpenRouter, Qwen, Cohere, free:*) НЕ удалены,
// просто не попадают в цепочку. Вернуть их: FRACS_AI_RUSAPIX_ONLY=0 в env (или при пустом RUSAPIX_API_KEY они включаются сами).
const RUSAPIX_ONLY = !/^(0|false|no|off)$/i.test((process.env.FRACS_AI_RUSAPIX_ONLY || '1').trim());
let rusapixCatalog: { at: number; ids: string[] } = { at: 0, ids: [] };
const normModelId = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

async function refreshRusapixCatalog(): Promise<void> {
  if (!config.rusapixApiKey || Date.now() - rusapixCatalog.at < RUSAPIX_CATALOG_TTL) return;
  rusapixCatalog.at = Date.now(); // при сбое не долбим каталог на каждом запросе
  try {
    const r = await fetch(config.rusapixUrl + '/models', {
      headers: { Authorization: `Bearer ${config.rusapixApiKey}` },
      signal: AbortSignal.timeout(2_500),
    });
    if (!r.ok) return;
    const d: any = await r.json();
    const ids: string[] = (Array.isArray(d?.data) ? d.data : []).map((m: any) => String(m?.id || '')).filter(Boolean);
    if (ids.length) rusapixCatalog = { at: Date.now(), ids };
  } catch { /* каталог недоступен — работаем с моделями из конфига */ }
}

/** id модели в каталоге RusApix: точное совпадение, затем по нормализованному имени; иначе — id из конфига как есть. */
function rusapixModelId(wanted: string): string | null {
  const ids = rusapixCatalog.ids;
  if (!ids.length || ids.includes(wanted)) return wanted;
  const w = normModelId(wanted);
  const exact = ids.find((id) => normModelId(id) === w);
  if (exact) return exact;
  const near = ids.filter((id) => normModelId(id).includes(w)).sort((a, b) => a.length - b.length)[0];   // «openai/gpt-6.1-terra», «deepseek-v4.1-flash:1017»
  if (near) return near;
  console.warn('[ai] RusApix: модели', wanted, 'нет в каталоге, пробую как есть. Доступные:', ids.slice(0, 40).join(', '));
  return wanted;
}

type AiMode = 'build' | 'light' | 'phrase';
function rusapixCandidates(imageCount: number, mode: AiMode): string[] {
  if (!config.rusapixApiKey) return [];
  // Всего 3 модели: Terra+Luna (build, Terra поддерживает vision) + DeepSeek Flash (fast).
  // build — список через запятую, перебираются по очереди при ошибке первой.
  const builds = config.rusapixBuildModel.split(',').map((s) => s.trim()).filter(Boolean).map((m) => rusapixModelId(m));
  const fast = rusapixModelId(config.rusapixFastModel);
  // Картинки → builds (Terra с vision); фразы → fast; сборка → builds; чат → fast + builds как запасные.
  const order = imageCount > 0 ? builds
    : mode === 'phrase' ? [fast]
    : mode === 'build' ? builds
    : [fast, ...builds];
  const out: string[] = [];
  for (const m of order) {
    if (!m) continue;
    const id = `rusapix:${m}`;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function resolveRusapix(body: any, model: string): Upstream | null {
  if (!config.rusapixApiKey) return null;
  const b: any = { ...body, model };
  delete b.usage; delete b.reasoning;   // расширения OpenRouter — шлюзы их не знают
  b.max_tokens = Math.min(Number(b.max_tokens) || 12000, 16000);
  return { url: config.rusapixUrl + '/chat/completions', key: config.rusapixApiKey, body: b, via: 'rusapix', model };
}

function buildFallbackModels(primaryModel: string, imageCount: number, mode: AiMode = 'build'): string[] {
  const list: string[] = [primaryModel];
  if (isOllamaActive()) {
    if (primaryModel === COHERE_MODEL) {
      list.push(FRACS_FAST_MODEL, 'glm-5.3-flash');
    } else if (primaryModel === FRACS_BUILD_MODEL) {
      // Быстрая проверенная модель идёт сразу вторым номером, чтобы при сбое/зависании первой
      // не сжечь весь бюджет времени на ещё одну тяжёлую модель.
      const olFallbacks = config.openrouterApiKey
        ? ['deepseek-v4.1-flash:1017', ...(imageCount > 0 ? [] : ['deepseek-v4-pro:0813'])]
        : (imageCount > 0
          ? ['deepseek-v4.1-flash:1017', 'glm-5.3-flash', 'mistral-large-4']
          : ['deepseek-v4.1-flash:1017', 'glm-5.3-flash', 'deepseek-v4-pro:0813', 'glm-5.3']);
      list.push(...olFallbacks);
    } else if (primaryModel === FRACS_FAST_MODEL) {
      list.push('glm-5.3-flash', 'gemma4:31b', 'minimax-m3.1-flash');
    }
  }
  if (config.openrouterApiKey) {
    if (primaryModel === COHERE_MODEL) {
      list.push('deepseek/deepseek-chat', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini');
    } else if (primaryModel === FRACS_FAST_MODEL || primaryModel === 'deepseek/deepseek-chat') {
      list.push('deepseek/deepseek-chat', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku');
    } else {
      list.push(...(imageCount > 0
        ? ['google/gemini-2.5-flash', 'anthropic/claude-sonnet-4', 'anthropic/claude-3.5-sonnet', 'openai/gpt-4o-mini']
        : ['google/gemini-2.5-flash', 'deepseek/deepseek-chat', 'anthropic/claude-sonnet-4', 'anthropic/claude-3.5-sonnet', 'openai/gpt-4o-mini']));
    }
  }
  if (config.qwenApiKey) list.push(config.qwenModel);
  // Бесплатные запасные провайдеры — в конец цепочки; без vision их пропускаем, если в запросе есть картинки.
  for (const fp of config.freeProviders) if (imageCount === 0 || fp.vision) list.push(`free:${fp.id}`);
  if (config.openrouterApiKey && imageCount === 0) list.push('free:orfree');
  const rest = interleaveByProvider(Array.from(new Set(list)));
  const rus = rusapixCandidates(imageCount, mode);
  if (!rus.length) return [];   // RusApix-only: если ключа нет — fallback на другие провайдеры отключён
  if (RUSAPIX_ONLY) return rus;   // остальные провайдеры отключены флагом, код сохранён
  // RusApix — первым (сайты, правки, чат); для фраз Telegram — последним «на подхвате».
  return mode === 'phrase' ? [...rest, ...rus] : [...rus, ...rest];
}

// ── Отказоустойчивость по ПРОВАЙДЕРАМ, а не по моделям ───────────────────────
// Раньше при невалидном ключе/кончившихся кредитах одного провайдера все его модели шли подряд
// (по 15-22 с на каждую), дедлайн 55 с на Vercel выгорал и до остальных провайдеров очередь не доходила.
// Теперь: 1) кандидаты чередуются по провайдерам; 2) провайдер, который только что упал, пропускается
// на время (circuit breaker) — переключение на следующего происходит сразу.
const providerDownUntil: Partial<Record<Via, number>> = {};
const isProviderDown = (v: Via): boolean => (providerDownUntil[v] || 0) > Date.now();
const providerLastErr: Partial<Record<Via, string>> = {};   // почему провайдер отключён — виден админу в диагностике
function markProviderFailure(v: Via, status: number, detail = ''): void {
  providerLastErr[v] = `${status}${detail ? ' ' + detail : ''}`.slice(0, 160);
  // RusApix медленный: таймаут одной модели не должен отключать провайдера целиком (иначе следующая модель и повтор пропускаются).
  if (v === 'rusapix' && status === 599) { console.warn('[ai] RusApix: таймаут/обрыв, провайдер не отключаю —', providerLastErr[v]); return; }
  // 401/402/403 — ключ/баланс: надолго; 429 — перегрузка: ненадолго; 5xx/таймаут/сеть — на минуту
  const ms = status === 401 || status === 402 || status === 403 ? 10 * 60_000 : status === 429 ? 30_000 : 60_000;
  providerDownUntil[v] = Date.now() + ms;
  console.warn(`[ai] провайдер ${v} временно отключён на ${Math.round(ms / 1000)} с (status ${status})`);
}
const markProviderOk = (v: Via): void => { delete providerDownUntil[v]; };
const failReason = (status: number): string => (
  status === 401 || status === 403 ? 'auth' : status === 402 ? 'billing' : status === 429 ? 'rate'
    : status === 599 ? 'timeout' : status >= 500 ? 'server' : status === 0 ? 'empty' : 'rejected'
);

function interleaveByProvider(models: string[]): string[] {
  if (models.length < 3) return models;
  const [primary, ...rest] = models;
  const viaOf = (m: string) => resolveUpstream({ model: m, messages: [], max_tokens: 1 }, false, m, false)?.via || 'none';
  const groups = new Map<string, string[]>();
  for (const m of rest) {
    const via = viaOf(m);
    if (via === 'none') continue;
    if (!groups.has(via)) groups.set(via, []);
    groups.get(via)!.push(m);
  }
  // провайдер основной модели идёт в круге последним: сначала пробуем ДРУГИЕ движки
  const primaryVia = viaOf(primary);
  const order = [...groups.keys()].sort((a, b) => (a === primaryVia ? 1 : 0) - (b === primaryVia ? 1 : 0));
  const out = [primary];
  for (let round = 0; out.length < models.length; round++) {
    let added = false;
    for (const k of order) {
      const m = groups.get(k)![round];
      if (m) { out.push(m); added = true; }
    }
    if (!added) break;
  }
  return out;
}

function hasNonEmptyCompletion(parsed: any): boolean {
  const ch = parsed?.choices?.[0];
  if (!ch) return false;
  const c = ch?.message?.content;
  if (typeof c === 'string') return c.trim().length > 0;
  if (Array.isArray(c)) {
    return c.some((b: any) => b?.type === 'text' && typeof b?.text === 'string' && b.text.trim().length > 0);
  }
  return typeof ch?.text === 'string' && ch.text.trim().length > 0;
}

/** Бесплатный запасной провайдер: target = 'free:<id>' (или первый настроенный, если основных ключей нет). */
function resolveFree(body: any, id?: string): Upstream | null {
  if (id === 'orfree' && config.openrouterApiKey) {
    const b: any = { ...body, model: config.openrouterFreeModel };
    delete b.usage; delete b.reasoning;
    b.max_tokens = Math.min(Number(b.max_tokens) || 8192, 8192);
    return { url: config.openrouterUrl + '/chat/completions', key: config.openrouterApiKey, body: b, via: 'free:orfree', model: config.openrouterFreeModel };
  }
  const fp = id ? config.freeProviders.find((p) => p.id === id) : config.freeProviders[0];
  if (!fp) return null;
  const b: any = { ...body, model: fp.model };
  delete b.usage; delete b.reasoning;   // расширения OpenRouter — остальные провайдеры их не знают
  b.max_tokens = Math.min(Number(b.max_tokens) || fp.maxOut, fp.maxOut);
  return { url: fp.url + '/chat/completions', key: fp.key, body: b, via: `free:${fp.id}`, model: fp.model };
}

function resolveUpstream(body: any, forceOpenRouter = false, overrideModel?: string, stripExtra = false): Upstream | null {
  const target = overrideModel || body.model;
  if (typeof target === 'string' && target.startsWith('rusapix:')) return resolveRusapix(body, target.slice(8));
  if (typeof target === 'string' && target.startsWith('free:')) return resolveFree(body, target.slice(5));
  return resolveUpstreamCore(body, forceOpenRouter, overrideModel, stripExtra) || resolveFree(body);
}

function resolveUpstreamCore(body: any, forceOpenRouter = false, overrideModel?: string, stripExtra = false): Upstream | null {
  const target = overrideModel || body.model;
  if (isQwenModel(target)) {
    if (!config.qwenApiKey) return null;
    const qBody = prepareUpstreamBody(body, target, stripExtra);
    delete qBody.usage; delete qBody.reasoning; // расширения OpenRouter
    return { url: config.qwenUrl + '/chat/completions', key: config.qwenApiKey, body: qBody, via: 'qwen', model: target };
  }
  if (target === COHERE_MODEL) {
    if (config.cohereApiKey && !forceOpenRouter) {
      const direct = prepareUpstreamBody(body, COHERE_MODEL, stripExtra);
      delete direct.usage; // usage:{include} — расширение OpenRouter, Cohere его не знает
      direct.max_tokens = Math.min(Number(direct.max_tokens) || COHERE_MAX_OUT, COHERE_MAX_OUT);
      return { url: config.cohereUrl + '/chat/completions', key: config.cohereApiKey, body: direct, via: 'cohere', model: COHERE_MODEL };
    }
    if (config.openrouterApiKey) {
      const orBody = prepareUpstreamBody(body, COHERE_VIA_OR, stripExtra);
      orBody.max_tokens = Math.min(Number(orBody.max_tokens) || COHERE_MAX_OUT, COHERE_MAX_OUT);
      return { url: config.openrouterUrl + '/chat/completions', key: config.openrouterApiKey, body: orBody, via: 'openrouter', model: COHERE_VIA_OR };
    }
    if (config.ollamaApiKey) {
      const olModel = isOllamaActive() ? FRACS_FAST_MODEL : 'deepseek-v4.1-flash:1017';
      const olBody = prepareUpstreamBody(body, olModel, stripExtra);
      delete olBody.usage;
      olBody.max_tokens = Math.min(Number(olBody.max_tokens) || COHERE_MAX_OUT, COHERE_MAX_OUT);
      return { url: config.ollamaUrl + '/chat/completions', key: config.ollamaApiKey, body: olBody, via: 'ollama', model: olModel };
    }
    if (config.qwenApiKey) {
      const qBody = prepareUpstreamBody(body, config.qwenModel, stripExtra);
      delete qBody.usage; delete qBody.reasoning;
      qBody.max_tokens = Math.min(Number(qBody.max_tokens) || COHERE_MAX_OUT, COHERE_MAX_OUT);
      return { url: config.qwenUrl + '/chat/completions', key: config.qwenApiKey, body: qBody, via: 'qwen', model: config.qwenModel };
    }
    return null;
  }
  const preferOllama = isOllamaActive() || (!config.openrouterApiKey && Boolean(config.ollamaApiKey));
  if (preferOllama && config.ollamaApiKey && !target.includes('/')) {
    const olBody = prepareUpstreamBody(body, target, stripExtra);
    delete olBody.usage; // usage:{include} — расширение OpenRouter
    return { url: config.ollamaUrl + '/chat/completions', key: config.ollamaApiKey, body: olBody, via: 'ollama', model: target };
  }
  if (config.openrouterApiKey) {
    const orBody = prepareUpstreamBody(body, target, stripExtra);
    return { url: config.openrouterUrl + '/chat/completions', key: config.openrouterApiKey, body: orBody, via: 'openrouter', model: target };
  }
  if (config.ollamaApiKey) {
    const fallbackOllamaModel = target.includes('/') ? 'glm-5.3-flash' : target;
    const olBody = prepareUpstreamBody(body, fallbackOllamaModel, stripExtra);
    delete olBody.usage;
    return { url: config.ollamaUrl + '/chat/completions', key: config.ollamaApiKey, body: olBody, via: 'ollama', model: fallbackOllamaModel };
  }
  if (config.qwenApiKey) {
    const qBody = prepareUpstreamBody(body, config.qwenModel, stripExtra);
    delete qBody.usage; delete qBody.reasoning;
    return { url: config.qwenUrl + '/chat/completions', key: config.qwenApiKey, body: qBody, via: 'qwen', model: config.qwenModel };
  }
  return null;
}
const FRACS_TASKS = new Set(['copy', 'critique', 'build']);
const priceOf = (model: string): [number, number] => (
  model.startsWith('free:') ? [0, 0]
    : model.startsWith('rusapix:') ? (AI_PRICE[model.slice(8)] || AI_PRICE[model.slice(8).split('/').pop() || ''] || [0.3, 1.2])
      : AI_PRICE[model] || [1, 4]
);
const aiErr = (status: number, error: string, message: string, extra: object = {}): [number, any] => [status, { ok: false, error, message, ...extra }];

interface AiComplexity {
  points: number;
  tier: 'phrase' | 'light' | 'medium' | 'heavy';
  label: string;
  reserveOutputTokens: number;
}

function detectSiteBuild(messages: any[], maxTokens: number, imageCount: number): boolean {
  if (imageCount > 0 || maxTokens > 2200) return true;
  for (const m of messages) {
    const txt = typeof m?.content === 'string'
      ? m.content
      : Array.isArray(m?.content) ? m.content.map((p: any) => p?.text || '').join('\n') : '';
    if (/DESIGN_SYSTEM_VERSION:|СТИЛЕВОЙ РЕЦЕПТ|СТИЛЕВОЕ НАПРАВЛЕНИЕ|ТИПОГРАФИКА|текущая-версия-сайта\.html|<!DOCTYPE|<html/i.test(txt)) {
      return true;
    }
  }
  return false;
}

function detectPhraseGen(messages: any[], maxTokens: number, inChars: number, isSiteBuild: boolean): boolean {
  if (isSiteBuild || maxTokens > 2000 || inChars > 4000) return false;
  const full = messages.map((m) => (typeof m?.content === 'string' ? m.content : '')).join('\n');
  return /поисковую фразу|парсингу заявок в Telegram|Исходная фраза:/i.test(full);
}

function assessAiComplexity(maxTokens: number, inChars: number, imageCount: number, isSiteBuild: boolean, isPhraseGen: boolean): AiComplexity {
  if (isPhraseGen && imageCount === 0) {
    return {
      points: 0,
      tier: 'phrase',
      label: 'Генерация фраз',
      reserveOutputTokens: Math.min(maxTokens, 1200),
    };
  }
  if (!isSiteBuild && imageCount === 0 && inChars < 5500 && maxTokens <= 2200) {
    return {
      points: 1,
      tier: 'light',
      label: 'Лёгкая',
      reserveOutputTokens: Math.min(maxTokens, 1600),
    };
  }
  if ((inChars < 4500 && maxTokens <= 5000 && imageCount === 0) || (!isSiteBuild && imageCount === 0)) {
    return {
      points: 2,
      tier: 'medium',
      label: 'Средняя',
      reserveOutputTokens: Math.min(maxTokens, 5500),
    };
  }
  const extraSize = inChars > 14000 ? 1 : 0;
  return {
    points: Math.min(10, 4 + imageCount * 2 + extraSize),
    tier: 'heavy',
    label: 'Сложная',
    reserveOutputTokens: maxTokens,
  };
}

// ── URL карточки 2ГИС / Яндекс Карт → данные для генерации сайта ───────────────
// Пользователь кидает в чат ссылку вида https://2gis.ru/firm/{id} или
// https://yandex.ru/maps/org/{slug} — агент распознаёт URL, вытягивает данные карточки
// (название, адрес, телефон, рейтинг, рубрика) и подмешивает их в промт как факты.
function parseCardUrl(messages: any[]): { kind: '2gis' | 'yandex'; url: string; id?: string } | null {
  const text = messages.map((m: any) => typeof m?.content === 'string' ? m.content : '').join('\n');
  const m2gis = text.match(/https:\/\/2gis\.(?:ru|kz|by|az|kg|uz|cz|eg|it|sa|com\.cy|ae|cl|qa|om|bh|kw|iq)\/(?:[^/\s]+\/)?firm\/(\d+)/i);
  if (m2gis) return { kind: '2gis', url: m2gis[0], id: m2gis[1] };
  const myandex = text.match(/https:\/\/(?:[a-z0-9-]+\.)?yandex\.(?:ru|com|by|kz)\/(?:maps|org|business|navi)\/[^/?#\s]+[^\s]*/i) || text.match(/https:\/\/yandex\.ru\/maps\/\?[^\s]+/i);
  if (myandex) return { kind: 'yandex', url: myandex[0] };
  return null;
}

async function fetch2gisCard(firmId: string): Promise<string> {
  if (!config.gisKey) return '';
  try {
    const url = new URL('https://catalog.api.2gis.com/3.0/items');
    url.searchParams.set('firm_id', firmId);
    url.searchParams.set('fields', 'items.contact_groups,items.reviews,items.address_name,items.rubrics');
    url.searchParams.set('key', config.gisKey);
    const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!resp.ok) return '';
    const data: any = await resp.json();
    const it = data?.result?.items?.[0];
    if (!it) return '';
    const contacts: any[] = (it.contact_groups ?? []).flatMap((g: any) => g.contacts ?? []);
    const phone = contacts.find((c) => c.type === 'phone');
    const rubrics = (it.rubrics ?? []).map((r: any) => r.name).filter(Boolean).join(', ');
    const lines = [
      'ДАННЫЕ КАРТОЧКИ БИЗНЕСА (источник: 2ГИС):',
      `Название: ${it.name ?? ''}`,
      `Рубрика: ${rubrics}`,
      `Адрес: ${it.address_name ?? ''}`,
      `Телефон: ${phone?.text ?? phone?.value ?? ''}`,
      `Рейтинг: ${it.reviews?.general_rating ?? ''} (${it.reviews?.general_review_count ?? 0} отзывов)`,
    ];
    return lines.filter((l) => !l.endsWith(': ') && !l.endsWith(': (0 отзывов)')).join('\n');
  } catch { return ''; }
}

async function fetchYandexCard(cardUrl: string): Promise<string> {
  try {
    const resp = await fetch(cardUrl, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' } });
    if (!resp.ok) return 'ДАННЫЕ КАРТОЧКИ БИЗНЕСА (источник: Яндекс Карты):\nСсылка: ' + cardUrl;
    const html = await resp.text();
    let name = '', address = '', phone = '', rating = '', reviewCount = 0;

    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
    if (m) {
      try {
        const parsed = JSON.parse(m[1]);
        const b: any = Array.isArray(parsed) ? parsed.find((x: any) => /LocalBusiness|Organization|Place/.test(String(x['@type'] ?? ''))) : parsed;
        if (b) {
          name = b.name || '';
          address = typeof b.address === 'string' ? b.address : (b.address?.streetAddress || b.address?.addressLocality || '');
          phone = b.telephone || '';
          rating = b.aggregateRating?.ratingValue || '';
          reviewCount = b.aggregateRating?.reviewCount || 0;
        }
      } catch {}
    }

    if (!name) {
      const ogTitle = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i);
      if (ogTitle) name = ogTitle[1];
      else {
        const tMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (tMatch) name = tMatch[1].split('—')[0].split('|')[0].trim();
      }
    }
    if (!address) {
      const ogDesc = html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]+)"/i);
      if (ogDesc) address = ogDesc[1];
    }

    const lines = [
      'ДАННЫЕ КАРТОЧКИ БИЗНЕСА (источник: Яндекс Карты):',
      name ? `Название: ${name}` : '',
      address ? `Адрес: ${address}` : '',
      phone ? `Телефон: ${phone}` : '',
      rating ? `Рейтинг: ${rating} (${reviewCount} отзывов)` : '',
      `Ссылка: ${cardUrl}`,
    ];
    return lines.filter(Boolean).join('\n');
  } catch {
    return 'ДАННЫЕ КАРТОЧКИ БИЗНЕСА (источник: Яндекс Карты):\nСсылка: ' + cardUrl;
  }
}

/** Чистим тело запроса: только модель из белого списка (или псевдоним Fracs AI), без stream/tools/plugins. */
function sanitizeAiBody(raw: any): { body: any; inChars: number; imageCount: number; task: string; rawModel: string } | { err: [number, any] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { err: aiErr(400, 'bad_request', 'Ожидается тело chat/completions.') };
  const rawModel = String(raw.model || '').trim() || 'fracs-ai';
  const model = FRACS_MODEL_ALIASES[rawModel] || rawModel;
  if (!FRACS_MODEL_ALIASES[rawModel] && !AI_MODELS.has(model)) return { err: aiErr(400, 'model_not_allowed', 'Эта модель недоступна во встроенном Fracs AI. Используйте встроенный режим Fracs AI или подключите свой API-ключ.') };
  const msgs = raw.messages;
  if (!Array.isArray(msgs) || msgs.length < 1 || msgs.length > 12) return { err: aiErr(400, 'bad_request', 'Некорректный список сообщений.') };
  let chars = 0, images = 0;
  const messages: any[] = [];
  for (const m of msgs) {
    const role = String(m?.role || '');
    if (!['system', 'user', 'assistant'].includes(role)) return { err: aiErr(400, 'bad_request', 'Некорректная роль сообщения.') };
    if (typeof m.content === 'string') {
      chars += m.content.length;
      messages.push({ role, content: m.content });
    } else if (Array.isArray(m.content)) {
      const parts: any[] = [];
      for (const p of m.content) {
        if (p?.type === 'text' && typeof p.text === 'string') { chars += p.text.length; parts.push({ type: 'text', text: p.text }); }
        else if (p?.type === 'image_url' && typeof p.image_url?.url === 'string' && /^data:image\/(png|jpe?g|webp);base64,/i.test(p.image_url.url)) {
          if (++images > AI_LIMITS.maxImages) return { err: aiErr(400, 'too_many_images', `Не больше ${AI_LIMITS.maxImages} картинок в запросе.`) };
          parts.push({ type: 'image_url', image_url: { url: p.image_url.url } });
        } else return { err: aiErr(400, 'bad_request', 'Неподдерживаемый тип содержимого.') };
      }
      messages.push({ role, content: parts });
    } else return { err: aiErr(400, 'bad_request', 'Пустое сообщение.') };
  }
  if (model === COHERE_MODEL && images > 0) return { err: aiErr(400, 'no_vision', 'Эта модель работает только с текстом.') };
  if (chars > AI_LIMITS.maxInputChars) return { err: aiErr(413, 'input_too_long', `Запрос слишком длинный (лимит ${AI_LIMITS.maxInputChars} символов). Сократите промт или вложения.`) };
  const reqTok = Number(raw.max_tokens);
  const capTokens = model === COHERE_MODEL ? Math.min(AI_LIMITS.maxTokens, COHERE_MAX_OUT) : AI_LIMITS.maxTokens;
  const maxTokens = Math.min(capTokens, Number.isFinite(reqTok) && reqTok > 0 ? Math.floor(reqTok) : capTokens);
  const temp = Number(raw.temperature);
  const outBody: any = { model, messages, max_tokens: maxTokens, stream: false, usage: { include: true } };
  if (!MODELS_NO_TEMP.has(model)) {
    outBody.temperature = Number.isFinite(temp) ? Math.min(model === COHERE_MODEL ? 1 : 1.2, Math.max(0, temp)) : 0.7;
  }
  return {
    inChars: chars,
    imageCount: images,
    body: outBody,
    task: FRACS_TASKS.has(String(raw.fracs_task)) ? String(raw.fracs_task) : '',
    rawModel,
  };
}

const SERVER_PHRASE_SYSTEM_PROMPT =
  'Ты — специалист по контекстной рекламе и парсингу заявок в Telegram. ' +
  'Пользователь даёт одну поисковую фразу людей, ищущих услугу или товар. ' +
  'Сгенерируй до 20 РЕАЛЬНЫХ, живых формулировок, которые пишут люди в чатах, ' +
  'когда ищут то же самое: с опечатками, разговорные, короткие и длинные, ' +
  '«посоветуйте», «где заказать», «сколько стоит», с городом и без. ' +
  'Не повторяй одну и ту же фразу с разными словами — разнообразь структуру. ' +
  'ВАЖНО: верни только сами фразы — по одной на строку, без нумерации, ' +
  'без кавычек и без каких-либо пояснений.';

function extractSourcePhrase(messages: any[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== 'user' || typeof m.content !== 'string') continue;
    const match = m.content.match(/Исходная фраза:\s*([^\r\n]+)/i);
    if (match && match[1]) return cleanText(match[1], 120);
  }
  return '';
}

appRouter.post('/ai', h(async (req, res) => {
  const reqStartedAt = Date.now();   // дедлайн считаем от начала запроса: Vercel убивает функцию через maxDuration (60 с)
  const rawKey = orAuthKey(req);
  const preUid = rawKey.length <= 256 ? parseKey(rawKey) : null;
  if (!preUid && !(await rateLimit(`app-ai-bad:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  const gate = await fracsAiGate(req, true);
  if ('error' in gate) return void res.status(gate.error[0]).json(gate.error[1]);
  const isAdmin = isAdminTg(gate.user.tgId);
  if (!isAdmin && !(await rateLimit(`app-ai:${req.ip}`, 360, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  if (!hasAnyAiKey()) {
    return void res.status(503).json({ ok: false, error: 'not_configured', message: 'Fracs AI временно недоступен. Попробуйте позже.' + (isAdmin ? ' [диагностика админа: на сервере не задан ни один ключ — проверьте RUSAPIX_API_KEY в env и сделайте redeploy]' : '') });
  }
  const uid = String(gate.user.id);
  const clean = sanitizeAiBody(req.body?.body ?? req.body);
  if ('err' in clean) return void res.status(clean.err[0]).json(clean.err[1]);
  let { body, inChars, imageCount } = clean;
  const hasFullFracsAi = gate.features.includes('fracs_ai') || gate.features.includes('ai');

  let isSiteBuild = false;
  let isPhraseGen = false;
  let complexity: AiComplexity;
  let designChars = 0;
  let cardChars = 0;

  if (!hasFullFracsAi) {
    // Тариф PRO (только ai_phrases): допускается ТОЛЬКО генерация поисковых фраз,
    // запрос строго пересобирается на сервере (свой system-промт, быстрая модель, <= 1200 токенов).
    const prelimSiteBuild = detectSiteBuild(body.messages, body.max_tokens, imageCount);
    const prelimPhrase = detectPhraseGen(body.messages, body.max_tokens, inChars, prelimSiteBuild);
    const sourcePhrase = extractSourcePhrase(body.messages);
    if (!prelimPhrase || imageCount > 0 || sourcePhrase.length < 3) {
      return void res.status(402).json({
        ok: false,
        error: 'fracs_ai_required',
        message: 'Встроенный Fracs AI для чата и сайтов доступен на тарифе Ultra. На PRO доступна только генерация поисковых фраз.',
      });
    }
    const userMsg = `Исходная фраза: ${sourcePhrase}`;
    const safeTemp = Number.isFinite(Number(body.temperature)) ? Math.min(1.2, Math.max(0.2, Number(body.temperature))) : 0.9;
    body = {
      model: FRACS_FAST_MODEL,
      messages: [
        { role: 'system', content: SERVER_PHRASE_SYSTEM_PROMPT },
        { role: 'user', content: userMsg },
      ],
      max_tokens: 1200,
      stream: false,
      usage: { include: true },
      ...(!MODELS_NO_TEMP.has(FRACS_FAST_MODEL) ? { temperature: safeTemp } : {}),
    };
    inChars = SERVER_PHRASE_SYSTEM_PROMPT.length + userMsg.length;
    imageCount = 0;
    isSiteBuild = false;
    isPhraseGen = true;
    complexity = { points: 0, tier: 'phrase', label: 'Генерация фраз', reserveOutputTokens: 1200 };
  } else {
    if (!resolveUpstream(body) && !config.rusapixApiKey) {
      return void res.status(503).json({ ok: false, error: 'not_configured', message: 'Fracs AI временно недоступен. Попробуйте позже.' });
    }
    // === URL карточки 2ГИС / Яндекс Карт → парсим данные → подмешиваем в промт как факты для сайта ===
    const card = parseCardUrl(body.messages);
    if (card) {
      const cardData = card.kind === '2gis' && card.id ? await fetch2gisCard(card.id) : await fetchYandexCard(card.url);
      if (cardData) {
        body.messages.unshift({ role: 'system', content: cardData + '\n\nИспользуй эти данные как единственный источник фактов для сайта. Не выдумывай название/адрес/телефон/услуги — бери из карточки.' });
        cardChars = cardData.length + 120;
      }
    }
    // copy/critique — лёгкие текстовые задачи (тексты и вычитка) с потолком 8000 токенов и без картинок.
    const cheapTask = (clean.task === 'copy' || clean.task === 'critique')
      && imageCount === 0
      && body.max_tokens <= COHERE_MAX_OUT
      && (body.model === COHERE_MODEL || clean.rawModel === 'fracs-ai-edit' || clean.rawModel === 'fracs-ai-copy');
    isSiteBuild = cheapTask ? false : (detectSiteBuild(body.messages, body.max_tokens, imageCount) || !!card);
    isPhraseGen = detectPhraseGen(body.messages, body.max_tokens, inChars, isSiteBuild);
    complexity = cheapTask
      ? { points: 1, tier: 'light', label: clean.task === 'copy' ? 'Тексты и концепция' : 'Вычитка', reserveOutputTokens: Math.min(body.max_tokens, 4500) }
      : assessAiComplexity(body.max_tokens, inChars, imageCount, isSiteBuild, isPhraseGen);

    // 0) Дизайн-система против «нейрослопа»: подмешиваем только при генерации/правке сайта,
    //    чтобы обычный диалог в чате, тест связи и генератор фраз не тратили лишние токены.
    const hasDesign = body.messages.some((m: any) => m.role === 'system' && typeof m.content === 'string' && m.content.includes(DESIGN_MARKER));
    if (isSiteBuild && !hasDesign) {
      const sys = `DESIGN_SYSTEM_VERSION: ${DESIGN_VERSION}\n` + FRACS_DESIGN_SYSTEM;
      body.messages.unshift({ role: 'system', content: sys });
      designChars = sys.length;
    }
  }
  const totalInChars = inChars + designChars + cardChars;

  // 1) Анти-флуд (минута / час) + лимит по сложности задач за окно (админу ADMIN_TG_ID — безлимит)
  if (!isAdmin) {
    if (!(await rateLimit(`ai-u-min:${uid}`, AI_LIMITS.perMinute, 60_000, true))) {
      return void res.status(429).json({ ok: false, error: 'quota_minute', resetAt: Date.now() + 60_000, message: 'Слишком частые запросы. Подождите минуту и повторите.' });
    }
    if (!(await rateLimit(`ai-u-hr:${uid}`, AI_LIMITS.perHour, 3_600_000, true))) {
      return void res.status(429).json({ ok: false, error: 'quota_hour', resetAt: Date.now() + 3_600_000, message: `Лимит Fracs AI: ${AI_LIMITS.perHour} обращений в час. Продолжите позже или подключите свой API-ключ — без лимитов.` });
    }
  }

  let balance = 0;
  let usage: Awaited<ReturnType<typeof aiUsageToday>> = { userRequests: 0, userCostUsd: 0, userTokens: 0, totalRequests: 0, totalCostUsd: 0, totalTokens: 0 };
  if (isAdmin) {
    [usage, balance] = await Promise.all([aiUsageToday(uid).catch(() => usage), aiTokensGet(uid).catch(() => 0)]);
  } else {
    try {
      [usage, balance] = await Promise.all([aiUsageToday(uid), aiTokensGet(uid)]);
    } catch (e) {
      console.error('[ai] usage/tokens read failed — запрос отклонён (предохранитель):', e);
      return void res.status(503).json({ ok: false, error: 'budget_unavailable', message: 'Fracs AI временно недоступен. Попробуйте позже или используйте свой API-ключ.' });
    }
  }

  const cxKey = isPhraseGen ? `ai-phrase-day:${uid}` : `ai-cx-day:${uid}`;
  const cxCost = isPhraseGen ? 1 : complexity.points;
  const cxLimit = isPhraseGen ? AI_LIMITS.dailyPhrases : AI_LIMITS.dailyComplexity;
  let cxUsed = 0;
  let cxConsumed = false;
  let cxResetAt = 0;
  if (!isAdmin && balance <= 0) {
    const cx = await consumeBudgetWindow(cxKey, cxCost, cxLimit, AI_LIMITS.perDayWindowMs, true);
    cxUsed = cx.used;
    cxResetAt = cx.resetAt || (Date.now() + AI_LIMITS.perDayWindowMs);
    if (!cx.allowed) {
      const hours = Math.max(1, Math.round((cxResetAt - Date.now()) / 3_600_000));
      return void res.status(429).json({
        ok: false,
        error: 'quota_day',
        complexity,
        complexityUsed: cx.used,
        complexityLimit: cxLimit,
        resetAt: cxResetAt,
        message: isPhraseGen
          ? `Дневной лимит генерации фраз Telegram исчерпан (${cx.used}/${cxLimit}). Он обновится через ${hours} ч — или докупите токены прямо в программе.`
          : `Лимит сложности Fracs AI исчерпан (${cx.used}/${cxLimit} ед.; задача «${complexity.label}» требует ${cxCost} ед.). Он обновится через ${hours} ч — или докупите токены прямо в программе.`,
        buyUrl: `${config.appUrl}/app`,
      });
    }
    cxConsumed = true;
  }

  // 2) Лимит по токенам: щедрое окно — 100 тыс. токенов Fracs AI (RusApix) за 6 часов.
  //    Оценку worstTokens резервируем в окне заранее; после ответа модели списываем фактический расход.
  //    Купленные пакеты не истекают и добавляются к окну. Админ — без лимитов.
  const worstTokens = Math.round(totalInChars / 3.5) + complexity.reserveOutputTokens;
  const tokensAllowed = AI_LIMITS.tokenBudget + balance;
  let tokReserved = 0;      // сколько зарезервировано в окне до запроса (списываем фактический расход после ответа)
  let tokUsedBefore = 0;    // сколько было израсходовано в окне до этого запроса
  if (!isAdmin) {
    const tw = await consumeBudgetWindow(`ai-tok-6h:${uid}`, worstTokens, tokensAllowed, AI_LIMITS.tokenWindowMs, true);
    if (!tw.allowed) {
      if (cxConsumed) await refundBudgetWindow(cxKey, cxCost);
      const resetAt = tw.resetAt || (Date.now() + AI_LIMITS.tokenWindowMs);
      const hours = Math.max(1, Math.ceil((resetAt - Date.now()) / 3_600_000));
      return void res.status(429).json({
        ok: false,
        error: 'quota_tokens',
        resetAt,
        tokensLeft: 0,
        message: `Лимит Fracs AI исчерпан: ${AI_LIMITS.tokenBudget.toLocaleString('ru-RU')} токенов за 6 часов. Обновление примерно через ${hours} ч — или докупите токены прямо в программе (они не истекают).`,
        buyUrl: `${config.appUrl}/app`,
      });
    }
    tokReserved = worstTokens;
    tokUsedBefore = Math.max(0, tw.used - worstTokens);
  }

  // 3) Бюджет в долларах: по пользователю и общий (предохранители от дорогих моделей).
  const [pin, pout] = priceOf(body.model);
  const worstUsd = (totalInChars / 3.5) * pin / 1e6 + complexity.reserveOutputTokens * pout / 1e6;
  if (!isAdmin && usage.totalCostUsd + worstUsd > AI_LIMITS.globalDailyUsd) {
    if (cxConsumed) await refundBudgetWindow(cxKey, cxCost);
    if (tokReserved > 0) await refundBudgetWindow(`ai-tok-6h:${uid}`, tokReserved).catch(() => {});
    return void res.status(503).json({ ok: false, error: 'daily_budget', message: 'Общий лимит Fracs AI на сегодня исчерпан — он обновится завтра. Со своим API-ключом можно работать без ограничений.' });
  }
  if (!isAdmin && balance <= 0 && usage.userCostUsd + worstUsd > AI_LIMITS.userDailyUsd) {
    if (cxConsumed) await refundBudgetWindow(cxKey, cxCost);
    if (tokReserved > 0) await refundBudgetWindow(`ai-tok-6h:${uid}`, tokReserved).catch(() => {});
    const nextUtcMidnight = new Date();
    nextUtcMidnight.setUTCHours(24, 0, 0, 0);
    return void res.status(429).json({ ok: false, error: 'quota_budget', resetAt: nextUtcMidnight.getTime(), message: 'Дневной лимит Fracs AI по объёму генерации исчерпан. Он обновится завтра или после покупки пакета токенов.' });
  }

  try {
    const callUpstreamSmart = async (
      u: Upstream,
      overallTimeoutMs: number,
      firstTokenTimeoutMs: number,
      useStream: boolean,
      slow = false,   // медленный провайдер (RusApix): длинные паузы между чанками и на «размышления»
    ): Promise<{ status: number; rawText: string; parsed?: any }> => {
      const ac = new AbortController();
      let timerReason = '';
      const overallTimer = setTimeout(() => { timerReason = 'overall_timeout'; ac.abort(); }, overallTimeoutMs);
      let firstTokenTimer: ReturnType<typeof setTimeout> | null = null;
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let partial = ''; // уже сгенерированный текст: при таймауте стрима отдаём его, а не выбрасываем
      const clearTimers = () => {
        clearTimeout(overallTimer);
        if (firstTokenTimer) { clearTimeout(firstTokenTimer); firstTokenTimer = null; }
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      };
      const reqBody = useStream
        ? { ...u.body, stream: true, ...(u.via === 'qwen' ? { stream_options: { include_usage: true } } : {}) }
        : u.body;
      if (useStream && firstTokenTimeoutMs < overallTimeoutMs) {
        firstTokenTimer = setTimeout(() => { timerReason = 'first_token_timeout'; ac.abort(); }, firstTokenTimeoutMs);
      }
      try {
        const r = await fetch(u.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.key}` },
          body: JSON.stringify(reqBody),
          signal: ac.signal,
        });
        const ctype = (r.headers.get('content-type') || '').toLowerCase();
        if (!r.ok || !useStream || !ctype.includes('text/event-stream') || !r.body) {
          const rawText = await r.text();
          return { status: r.status, rawText };
        }

        const reader = r.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let content = '';
        let finishReason = 'stop';
        let usageObj: any = null;
        let gotContent = false;
        const resetIdle = () => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => { timerReason = 'stream_idle_timeout'; ac.abort(); }, slow ? RUSAPIX_IDLE_MS : 20_000);
        };
        resetIdle();

        let sawReasoning = false;
        const consumeLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) return;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') return;
          let ev: any = null;
          try { ev = JSON.parse(payload); } catch { return; }
          if (ev?.error && !content) {
            throw new Error(`stream_error:${ev.error?.message || ev.error?.code || 'upstream'}`);
          }
          if (ev?.usage) usageObj = ev.usage;
          const ch = ev?.choices?.[0];
          if (!ch) return;
          if (ch.finish_reason) finishReason = ch.finish_reason;
          const delta = ch.delta;
          if (typeof delta?.content === 'string' && delta.content.length > 0) {
            content += delta.content;
            partial = content;
            if (!gotContent) {
              gotContent = true;
              if (firstTokenTimer) { clearTimeout(firstTokenTimer); firstTokenTimer = null; }
            }
          } else if (!gotContent && !sawReasoning && (
            (typeof delta?.reasoning === 'string' && delta.reasoning.length > 0) ||
            (typeof delta?.reasoning_content === 'string' && delta.reasoning_content.length > 0)
          )) {
            sawReasoning = true;
            if (firstTokenTimer) {
              clearTimeout(firstTokenTimer);
              firstTokenTimer = setTimeout(() => { timerReason = 'first_content_timeout'; ac.abort(); }, Math.min(overallTimeoutMs, slow ? RUSAPIX_REASONING_MS : 24_000));
            }
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          resetIdle();
          buf += decoder.decode(value, { stream: true });
          let nl = buf.indexOf('\n');
          while (nl !== -1) {
            consumeLine(buf.slice(0, nl));
            buf = buf.slice(nl + 1);
            nl = buf.indexOf('\n');
          }
        }
        buf += decoder.decode();
        if (buf.trim()) consumeLine(buf);

        const parsed = {
          id: `fracs-${Date.now()}`,
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finishReason }],
          ...(usageObj ? { usage: usageObj } : {}),
        };
        return { status: r.status, rawText: '', parsed };
      } catch (err: any) {
        // Serverless-лимит (55 с на Vercel) короче, чем генерация целой страницы. Если модель успела
        // выдать заметный кусок — возвращаем его как finish_reason:'length': программа допишет остаток
        // дозапросом «продолжи» (см. _continue_html в ai_agent.py), а не потеряет всё.
        if (partial.length > 1200) {
          console.warn('[ai] стрим оборван (' + (timerReason || err?.message || 'error') + '), отдаю частичный ответ:', partial.length, 'симв.');
          return {
            status: 200,
            rawText: '',
            parsed: {
              id: `fracs-${Date.now()}`, object: 'chat.completion',
              choices: [{ index: 0, message: { role: 'assistant', content: partial }, finish_reason: 'length' }],
            },
          };
        }
        if (timerReason) throw new Error(timerReason);
        throw err;
      } finally {
        clearTimers();
      }
    };

    await refreshRusapixCatalog();
    const aiMode: AiMode = isPhraseGen ? 'phrase' : isSiteBuild ? 'build' : 'light';
    const candidates = buildFallbackModels(body.model, imageCount, aiMode);
    const reasons = new Set<string>();   // коды причин для диагностики (без имён провайдеров и моделей)
    const trace: string[] = [];          // подробный след попыток — показываем только админу (ADMIN_TG_ID)
    const redact = (t: string) => t.replace(/sk-[A-Za-z0-9_\-]{6,}/g, 'sk-***').replace(/\s+/g, ' ').slice(0, 160);
    if (!candidates.length) trace.push('нет кандидатов (ни один провайдер не настроен)');
    // Если хотя бы один провайдер «жив», недавно упавших пропускаем сразу, не тратя на них дедлайн.
    const anyProviderUp = candidates.some((c) => { const u = resolveUpstream(body, false, c, false); return !!u && !isProviderDown(u.via); });
    const isVercel = Boolean(process.env.VERCEL);
    const deadline = reqStartedAt + envNum('AI_DEADLINE_MS', isVercel ? 280_000 : 300_000);
    let okUpstream: { status: number; parsed: any; model: string } | null = null;
    let lastStatus = 502;

    for (let idx = 0; idx < candidates.length; idx++) {
      const remaining = deadline - Date.now();
      if (remaining <= 3_000) { trace.push('вышло время (общий дедлайн ' + Math.round((deadline - reqStartedAt) / 1000) + ' с, прошло ' + Math.round((Date.now() - reqStartedAt) / 1000) + ' с)'); break; }
      const candidate = candidates[idx];
      const hasMore = idx + 1 < candidates.length;
      const overallMs = isVercel
        ? remaining
        : Math.min(remaining, hasMore ? 75_000 : remaining);
      const firstTokMs = isVercel
        ? (hasMore ? Math.min(remaining - 2_000, idx === 0 ? 15_000 : 13_000) : remaining)
        : (hasMore ? 22_000 : remaining);
      const attempts: Upstream[] = [];
      const u1 = resolveUpstream(body, false, candidate, false);
      if (u1) attempts.push(u1); else trace.push(`${candidate}: нет маршрута`);
      if (candidate === COHERE_MODEL && config.cohereApiKey && config.openrouterApiKey) {
        const uOr = resolveUpstream(body, true, candidate, false);
        if (uOr) attempts.push(uOr);
      }

      for (const route of attempts) {
        if (anyProviderUp && isProviderDown(route.via)) {
          console.warn('[ai] пропускаю', route.via, '— провайдер недавно падал');
          trace.push(`${route.via}: пропущен, недавно падал (${providerLastErr[route.via] || '?'})`);
          continue;
        }
        const canStream = route.via === 'openrouter' || route.via === 'ollama' || route.via === 'qwen' || route.via === 'rusapix' || route.via.startsWith('free:');
        const attemptStartedAt = Date.now();
        try {
          const slow = route.via === 'rusapix';
          const rOverall = slow ? Math.max(4_000, deadline - Date.now()) : overallMs;   // без урезания до 75 с
          const rFirstTok = slow ? Math.min(rOverall - 2_000, hasMore ? RUSAPIX_FIRST_TOKEN_MS : rOverall) : firstTokMs;
          let resUp = await callUpstreamSmart(route, rOverall, Math.max(4_000, rFirstTok), canStream, slow);
          // На HTTP 400/422 пробуем один раз без лишних параметров и с безопасным max_tokens <= 8192.
          if (resUp.status === 400 || resUp.status === 422) {
            const safeMaxTok = Math.min(Number(route.body.max_tokens) || 8192, 8192);
            const stripped = resolveUpstream(
              { ...body, max_tokens: safeMaxTok },
              route.via === 'openrouter' && candidate === COHERE_MODEL,
              candidate,
              true,
            );
            if (stripped) {
              const rem2 = Math.max(4_000, deadline - Date.now());
              resUp = await callUpstreamSmart(stripped, rem2, Math.min(rem2, slow ? rFirstTok : firstTokMs), canStream, slow);
            }
          }
          // На HTTP 402 на последнем кандидате пробуем с пониженным лимитом токенов.
          if (resUp.status === 402 && !hasMore && (Number(route.body.max_tokens) || 0) > 6144) {
            const capped = resolveUpstream(
              { ...body, max_tokens: 6144 },
              route.via === 'openrouter' && candidate === COHERE_MODEL,
              candidate,
              true,
            );
            if (capped) {
              const rem2 = Math.max(4_000, deadline - Date.now());
              resUp = await callUpstreamSmart(capped, rem2, rem2, canStream, slow);
            }
          }
          lastStatus = resUp.status;
          if (!(resUp.status >= 200 && resUp.status < 300)) {
            if ([401, 402, 403, 429].includes(resUp.status) || resUp.status >= 500) {
              markProviderFailure(route.via, resUp.status, redact(String(resUp.rawText)).slice(0, 110));
              reasons.add(failReason(resUp.status));
            }
          }
          if (resUp.status >= 200 && resUp.status < 300) {
            try {
              const parsed = resUp.parsed ?? JSON.parse(resUp.rawText);
              if (hasNonEmptyCompletion(parsed)) {
                okUpstream = { status: resUp.status, parsed, model: candidate };
                markProviderOk(route.via);
                break;
              }
              reasons.add('empty');
              trace.push(`${route.via}/${route.model} → пустой ответ`);
              console.error('[ai] upstream empty completion:', candidate, String(resUp.rawText).slice(0, 240));
            } catch (parseErr) {
              console.error('[ai] upstream invalid json:', candidate, parseErr);
            }
          } else {
            console.error('[ai] upstream error:', candidate, route.via, resUp.status, String(resUp.rawText).slice(0, 300));
            trace.push(`${route.via}/${route.model} → ${resUp.status} ${redact(String(resUp.rawText))}`);
          }
        } catch (err: any) {
          console.error('[ai] upstream fetch failed:', candidate, route.via, err?.message || err);
          markProviderFailure(route.via, 599, redact(String(err?.message || err)));
          reasons.add(/timeout/.test(String(err?.message)) ? 'timeout' : 'network');
          trace.push(`${route.via}/${route.model} → ${redact(String(err?.message || err))} (на попытку ушло ${Math.round((Date.now() - attemptStartedAt) / 1000)} с из дедлайна ${Math.round((deadline - reqStartedAt) / 1000)} с)`);
        }
      }
      if (okUpstream) break;
    }

    let safeBody: string;
    let outStatus: number;
    if (okUpstream) {
      outStatus = okUpstream.status;
      const parsed = okUpstream.parsed;
      const [usedIn, usedOut] = priceOf(okUpstream.model);
      // фактический расход: cost от OpenRouter, иначе по токенам и таблице цен фактически сработавшей модели
      try {
        const u = parsed?.usage || {};
        // Если провайдер не вернул usage (часто бывает в стриме) — оцениваем по длине текста, чтобы квота не обнулялась.
        const outText = parsed?.choices?.[0]?.message?.content;
        const outChars = typeof outText === 'string' ? outText.length : 0;
        const promptTok = Number(u.prompt_tokens) || Math.round(totalInChars / 3.5);
        const compTok = Number(u.completion_tokens) || (outChars ? Math.round(outChars / 3.5) : complexity.reserveOutputTokens);
        const tokens = Number(u.total_tokens) || promptTok + compTok;
        // cost от OpenRouter — в долларах; у RusApix поле может быть в другой валюте, поэтому считаем по таблице цен.
        const cost = Number(u.cost) > 0 && !okUpstream.model.startsWith('rusapix:') ? Number(u.cost)
          : (promptTok * usedIn + compTok * usedOut) / 1e6;
        await aiUsageAdd(uid, tokens, cost);
        if (!isAdmin) {
          // 6-часовое окно токенов: снимаем резерв оценки (worstTokens) и списываем фактический расход.
          const refund = tokReserved - tokens;
          if (refund > 0) await refundBudgetWindow(`ai-tok-6h:${uid}`, refund).catch(() => {});
          // Списание с купленного баланса: только дельта, на которую фактический расход
          // вышел за включённый лимит окна (100 тыс. токенов).
          const over = Math.max(0, tokUsedBefore + tokens - AI_LIMITS.tokenBudget);
          if (over > 0) await aiTokensSpend(uid, over).catch((e) => console.error('[ai] tokens spend failed:', e));
        }
      } catch (e) { console.error('[ai] usage write failed:', e); }
      // Скрываем имя реальной модели в ответе прокси
      if (parsed && typeof parsed === 'object') {
        parsed.model = 'fracs-ai';
        if ('provider' in parsed) delete parsed.provider;
        if ('system_fingerprint' in parsed) delete parsed.system_fingerprint;
      }
      safeBody = JSON.stringify(parsed);
    } else {
      if (cxConsumed) {
        await refundBudgetWindow(cxKey, cxCost);
      }
      if (!isAdmin && tokReserved > 0) {
        await refundBudgetWindow(`ai-tok-6h:${uid}`, tokReserved).catch(() => {});
      }
      outStatus = lastStatus >= 500 ? lastStatus : 502;
      const dbg = isAdmin && trace.length ? ` [диагностика админа: ${trace.join(' | ')}]` : '';
      safeBody = JSON.stringify({ ok: false, error: 'upstream', reasons: [...reasons], message: 'Fracs AI временно недоступен. Попробуйте позже.' + dbg });
    }
    res.setHeader('X-Fracs-Complexity-Tier', complexity.tier);
    res.setHeader('X-Fracs-Complexity-Cost', String(cxCost));
    if (!isAdmin && balance <= 0 && !isPhraseGen) {
      res.setHeader('X-Fracs-Complexity-Left', String(Math.max(0, cxLimit - cxUsed)));
    }
    if (!isAdmin && cxResetAt > 0) {
      res.setHeader('X-Fracs-Reset-At', String(cxResetAt));
    }
    res.status(outStatus).type('application/json').send(safeBody);
  } catch (e: any) {
    if (cxConsumed) await refundBudgetWindow(cxKey, cxCost);
    if (!isAdmin && tokReserved > 0) await refundBudgetWindow(`ai-tok-6h:${uid}`, tokReserved).catch(() => {});
    console.error('[ai] unexpected route error:', e);
    res.status(502).json({ ok: false, error: 'upstream', message: 'Fracs AI временно недоступен. Попробуйте позже.' });
  }
}));

appRouter.get('/ai/models', h(async (req, res) => {
  const rawKey = orAuthKey(req);
  const preUid = rawKey.length <= 256 ? parseKey(rawKey) : null;
  if (!preUid && !(await rateLimit(`app-ai-bad:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  const gate = await fracsAiGate(req);
  if ('error' in gate) return void res.status(gate.error[0]).json(gate.error[1]);
  if (!isAdminTg(gate.user.tgId) && !(await rateLimit(`app-ai-models:${req.ip}`, 120, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  if (!hasAnyAiKey()) {
    return void res.status(503).json({ ok: false, error: 'not_configured' });
  }
  // Не раскрываем внутренние модели — отдаём единый брендированный профиль Fracs AI.
  res.json({
    data: [
      { id: 'fracs-ai', name: 'Fracs AI', context_length: 256000 },
    ],
  });
}));

/** Остаток токенов Fracs AI: включённая дневная квота + купленный баланс + пакеты к покупке.
 *  Программа и кабинет показывают это в интерфейсе AI-агента. Для ADMIN_TG_ID — безлимит. */
appRouter.get('/ai/usage', h(async (req, res) => {
  const rawKey = orAuthKey(req);
  const preUid = rawKey.length <= 256 ? parseKey(rawKey) : null;
  if (!preUid && !(await rateLimit(`app-ai-bad:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  const gate = await fracsAiGate(req);
  if ('error' in gate) return void res.status(gate.error[0]).json(gate.error[1]);
  const isAdmin = isAdminTg(gate.user.tgId);
  if (!isAdmin && !(await rateLimit(`app-ai-usage:${req.ip}`, 120, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  try {
    const uid = String(gate.user.id);
    const emptyUsage = { userRequests: 0, userCostUsd: 0, userTokens: 0, totalRequests: 0, totalCostUsd: 0, totalTokens: 0 };
    const [usage, balance, cx, px, tw] = await Promise.all([
      isAdmin ? aiUsageToday(uid).catch(() => emptyUsage) : aiUsageToday(uid),
      isAdmin ? aiTokensGet(uid).catch(() => 0) : aiTokensGet(uid),
      getBudgetWindow(`ai-cx-day:${uid}`).catch(() => ({ used: 0, resetAt: 0 })),
      getBudgetWindow(`ai-phrase-day:${uid}`).catch(() => ({ used: 0, resetAt: 0 })),
      isAdmin ? Promise.resolve({ used: 0, resetAt: 0 }) : getBudgetWindow(`ai-tok-6h:${uid}`).catch(() => ({ used: 0, resetAt: 0 })),
    ]);
    const allowed = AI_LIMITS.tokenBudget + balance;
    res.json({
      ok: true,
      now: Date.now(),
      unlimited: isAdmin,
      // Окно токенов: 100 тыс. Fracs AI (RusApix) за 6 часов; купленные пакеты добавляются к окну.
      dailyIncluded: isAdmin ? null : AI_LIMITS.tokenBudget,
      tokenWindowMs: isAdmin ? null : AI_LIMITS.tokenWindowMs,
      windowUsed: isAdmin ? null : tw.used,
      usedToday: usage.userTokens,
      requestsToday: usage.userRequests,
      balance,
      tokensLeft: isAdmin ? null : Math.max(0, allowed - tw.used),
      tokensResetAt: isAdmin ? null : (tw.resetAt || null),
      dailyComplexityLimit: isAdmin ? null : AI_LIMITS.dailyComplexity,
      complexityUsed: cx.used,
      complexityLeft: isAdmin ? null : Math.max(0, AI_LIMITS.dailyComplexity - cx.used),
      complexityResetAt: isAdmin ? null : (cx.resetAt || null),
      dailyPhrasesLimit: isAdmin ? null : AI_LIMITS.dailyPhrases,
      phrasesUsed: px.used,
      phrasesLeft: isAdmin ? null : Math.max(0, AI_LIMITS.dailyPhrases - px.used),
      phrasesResetAt: isAdmin ? null : (px.resetAt || null),
      packs: loadTokenPacks(),
      paymentMethods: {
        cryptobot: Boolean(config.cryptobotToken),
        xrocket: Boolean(config.xrocketKey),
        requisites: true,
      },
      supportUsername: config.supportUsername,
    });
  } catch (e) {
    console.error('[ai] usage endpoint failed:', e);
    res.status(503).json({ ok: false, error: 'usage_unavailable' });
  }
}));

/** Покупка дополнительных токенов Fracs AI прямо из программы (по ключу лицензии). */
appRouter.post('/ai/buy', h(async (req, res) => {
  if (!(await rateLimit(`app-ai-buy-ip:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, error: 'rate_limited', message: 'Слишком часто. Подождите немного.' });
  }
  const gate = await fracsAiGate(req);
  if ('error' in gate) return void res.status(gate.error[0]).json(gate.error[1]);
  const user = gate.user;
  if (!(await rateLimit(`app-ai-buy:${user.id}`, 15, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, error: 'rate_limited', message: 'Слишком много попыток оплаты. Подождите пару минут.' });
  }
  const packId = String(req.body?.packId || '');
  const pack = loadTokenPacks().find((p) => p.id === packId);
  if (!pack) {
    return void res.status(400).json({ ok: false, error: 'bad_pack', message: 'Неизвестный пакет токенов.' });
  }
  const rawMethod = String(req.body?.method || 'cryptobot');
  const supportUser = (config.supportUsername || 'HelpManage').replace(/^@/, '');
  if (rawMethod === 'requisites') {
    const whoLabel = user.tgId != null
      ? `${user.username ? '@' + user.username : user.firstName} (id ${user.tgId})`
      : `${user.email || user.firstName} (почта)`;
    const targetGrant = user.tgId != null ? String(user.tgId) : (user.email || user.id);
    if (config.adminTgId > 0) {
      await notify(
        config.adminTgId,
        `🧾 Заявка на токены Fracs AI из программы (реквизиты)\n${whoLabel}\nПакет: ${pack.title}, ${pack.priceRub} ₽\n\nВыдать: /granttokens ${targetGrant} ${pack.tokens}`,
      ).catch(() => {});
    }
    const text = `Здравствуйте! Хочу докупить токены Fracs AI из программы: ${pack.title} (${pack.priceRub} ₽).`;
    return void res.json({
      ok: true,
      method: 'requisites',
      confirmationUrl: `https://t.me/${supportUser}?text=${encodeURIComponent(text)}`,
    });
  }
  const method: PaymentMethod = rawMethod === 'xrocket' ? 'xrocket' : 'cryptobot';
  try {
    const r = await createPayment(user, pack.id, method);
    res.json({ ok: true, method, paymentId: r.paymentId, confirmationUrl: r.confirmationUrl });
  } catch (e: any) {
    console.error('[app ai buy]', e);
    res.status(e.status || 502).json({
      ok: false,
      error: 'payment',
      message: e.status ? e.message : 'Не удалось создать счёт на оплату. Попробуйте «Реквизиты».',
    });
  }
}));

/** Дизайн-пакет: system-промт против «нейрослопа» + каталог MIT-библиотек.
 *  Программа может забрать его заранее (GET, Authorization: Bearer <license_key>)
 *  и положить в system-сообщение — тогда сервер не будет дублировать промт
 *  (маркер DESIGN_SYSTEM_VERSION: в первой строке). Обновляется без пересборки приложения. */
appRouter.get('/ai/design', h(async (req, res) => {
  const rawKey = orAuthKey(req);
  const preUid = rawKey.length <= 256 ? parseKey(rawKey) : null;
  if (!preUid && !(await rateLimit(`app-ai-bad:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  const gate = await fracsAiGate(req);
  if ('error' in gate) return void res.status(gate.error[0]).json(gate.error[1]);
  if (!isAdminTg(gate.user.tgId) && !(await rateLimit(`app-ai-design:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  }
  res.json({
    ok: true,
    version: DESIGN_VERSION,
    system: `DESIGN_SYSTEM_VERSION: ${DESIGN_VERSION}\n` + FRACS_DESIGN_SYSTEM,
    libraries: DESIGN_LIBRARIES,
  });
}));


// ═════════════════════════════════════════════════════════════════════════════
// Демо-страницы для QR на открытке: программа публикует сюда review.html (видеообзор
// сайта) и получает короткую ссылку https://<ваш сайт>/v/<id>. Своего хостинга не нужно:
// хранится в вашем Supabase, отдаётся этим же сервером на Vercel.
// ═════════════════════════════════════════════════════════════════════════════
const DEMO_MAX_BYTES = 1_200_000;
const DEMO_PER_DAY = envNum('DEMO_PER_DAY', 20);
const DEMO_MAX_ACTIVE = envNum('DEMO_MAX_ACTIVE', 300);
const DEMO_MARK = 'data-fracs-review="1"';

appRouter.post('/demo', h(async (req, res) => {
  const rawKey = orAuthKey(req);
  const uid = rawKey.length <= 256 ? parseKey(rawKey) : null;
  if (!uid && !(await rateLimit(`app-ai-bad:${req.ip}`, 60, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, error: 'rate_limited', message: 'Слишком часто. Повторите позже.' });
  }
  const user = uid ? await getUser(uid) : null;
  if (!user) return void res.status(401).json({ ok: false, reason: 'invalid' });
  const isAdmin = isAdminTg(user.tgId);
  if (!isAdmin && !(await rateLimit(`app-demo:${req.ip}`, 60, 3_600_000, true))) {
    return void res.status(429).json({ ok: false, error: 'rate_limited', message: 'Слишком часто. Повторите позже.' });
  }
  if (!isSubscribed(user)) return void res.status(402).json({ ok: false, reason: 'expired' });
  if (!(await checkChannelSubs(user.tgId))) {
    return void res.status(403).json({ ok: false, error: 'channels_required', message: 'Подпишитесь на обязательные каналы в боте Fracs.' });
  }
  const feats = await getActiveFeatures(user);
  if (!feats.some((f) => ['ai', 'ai_provider', 'fracs_ai'].includes(f))) {
    return void res.status(402).json({ ok: false, error: 'plan', message: 'Публикация демо доступна с AI-агентом (PRO / Ultra).' });
  }
  const html = req.body?.html;
  if (typeof html !== 'string' || !html.includes(DEMO_MARK)) return void res.status(400).json({ ok: false, error: 'bad_request', message: 'Ожидается страница видеообзора.' });
  if (Buffer.byteLength(html) > DEMO_MAX_BYTES) {
    return void res.status(413).json({ ok: false, error: 'too_big', message: 'Страница слишком большая (лимит 1,2 МБ) — уберите из сайта тяжёлые встроенные картинки.' });
  }
  if (!isAdmin) {
    const c = await demoCounts(user.id);
    if (c.day >= DEMO_PER_DAY) return void res.status(429).json({ ok: false, error: 'quota_day', message: `Лимит публикаций демо: ${DEMO_PER_DAY} в сутки.` });
    if (c.total >= DEMO_MAX_ACTIVE) return void res.status(429).json({ ok: false, error: 'quota_total', message: 'Слишком много активных демо — старые удаляются через 45 дней.' });
  }
  const slugRaw = typeof req.body?.slug === 'string' ? req.body.slug.trim().toLowerCase() : '';
  const slug = /^[a-z0-9-]{3,48}$/.test(slugRaw) ? slugRaw : '';
  let id: string;
  try {
    id = await demoCreate(user.id, html, slug || undefined);
  } catch (e: any) {
    if (String(e?.message || '').includes('slug_taken')) return void res.status(409).json({ ok: false, error: 'slug_taken', message: 'Это название уже занято — выберите другое.' });
    throw e;
  }
  const url = `${config.appUrl}/v/${id}`;
  res.json({ ok: true, id, url, slug: slug || null });
}));

/* ── База: сохранённые карточки + отправка открыток через Telegram Business ── */

/** Достаёт пользователя по ключу лицензии (Authorization: Bearer или body.key) — для
 *  desktop-программы (страница «База»). Без ключа — фолбэк на cookie-сессию кабинета
 *  (миниапп: страница «База» показывает те же карточки). Без гейта тарифа — гейт
 *  проверяется в каждом endpoint отдельно: cards — 'cards' (все тарифы), postcard/send — Ultra. */
async function appAuth(req: any): Promise<{ user: any; features: string[] } | { error: [number, any] }> {
  const raw = orAuthKey(req);
  if (!raw) {
    // Миниапп/кабинет: пользователь уже залогинен через cookie-сессию (attachUser).
    const su = req.user;
    if (!su) return { error: [401, { ok: false, reason: 'invalid' }] };
    if (!isSubscribed(su)) return { error: [402, { ok: false, reason: 'expired' }] };
    if (!(await checkChannelSubs(su.tgId))) return { error: [403, { ok: false, reason: 'channels_required' }] };
    return { user: su, features: await getActiveFeatures(su) };
  }
  const uid = raw.length <= 256 ? parseKey(raw) : null;
  if (!uid) return { error: [401, { ok: false, reason: 'invalid' }] };
  const user = await getUser(uid);
  if (!user) return { error: [401, { ok: false, reason: 'invalid' }] };
  if (!isSubscribed(user)) return { error: [402, { ok: false, reason: 'expired' }] };
  if (!(await checkChannelSubs(user.tgId))) return { error: [403, { ok: false, reason: 'channels_required' }] };
  return { user, features: await getActiveFeatures(user) };
}

const LAYOUT_FEATURES = ['ai_provider', 'fracs_ai', 'ai'];
const hasLayout = (feats: string[]) => feats.some((f) => LAYOUT_FEATURES.includes(f));
const BROADCAST_FEATURES = ['tg_broadcast', 'business'];
const hasBroadcast = (feats: string[]) => feats.some((f) => BROADCAST_FEATURES.includes(f));
const CARD_MAX_BYTES = 32_768;
const CARD_MAX_PER_USER = 500;

/** На тарифе Старт (без 'owners') — скрываем владельцев из data карточки в Базе:
 *  только Pro/Ultra видят owner info после парсинга. */
function stripOwners(data: any): any {
  if (!data || typeof data !== 'object') return data;
  const { owner, ...rest } = data;
  return rest;
}

/** Сохранить карточку в Базу (после парсинга). Гейт 'cards'. Тело: {data: {name,...}}. */
appRouter.post('/cards', h(async (req, res) => {
  if (!(await rateLimit(`app-cards:${req.ip}`, 120, 60_000, true))) return void res.status(429).json({ ok: false, reason: 'rate_limited' });
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  if (!a.features.includes('cards')) return void res.status(402).json({ ok: false, error: 'feature_required', message: 'Сохранение карточек — на любом тарифе с картами.' });
  const rawData = req.body?.data;
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) return void res.status(400).json({ ok: false, error: 'bad_data' });
  for (const field of ['url', 'ymaps'] as const) {
    const val = (rawData as any)[field];
    if (val != null && val !== '' && (typeof val !== 'string' || !/^https?:\/\//i.test(val.trim()))) {
      return void res.status(400).json({ ok: false, error: 'bad_url', message: 'Некорректная ссылка карточки.' });
    }
  }
  const data = a.features.includes('owners') ? rawData : stripOwners(rawData);
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized, 'utf8') > CARD_MAX_BYTES) {
    return void res.status(413).json({ ok: false, error: 'card_too_big', message: 'Данные карточки слишком большие.' });
  }
  try {
    if (!isAdminTg(a.user.tgId) && (await cardCount(a.user.id)) >= CARD_MAX_PER_USER) {
      return void res.status(429).json({ ok: false, error: 'cards_limit', message: `Лимит карточек в Базе (${CARD_MAX_PER_USER}) исчерпан.` });
    }
    const id = await cardSave(a.user.id, data);
    // Уведомление в бота для пользователей, зарегистрированных через Telegram:
    // «новая карточка в базе» с инлайн-кнопкой «Открыть базу» (миниапп, та же База).
    if (a.user.tgId != null) {
      const name = String(data.name || '').trim();
      const total = await cardCount(a.user.id).catch(() => 0);
      notifyWithBanner(a.user.tgId, `🗂 Новая карточка в Базе${name ? `: «${name}»` : ''}.\nВсего карточек в Базе: ${total}`,
        { reply_markup: { inline_keyboard: [[{ text: '🗂 Открыть базу', web_app: { url: `${publicUrl()}/app?tab=base` } }]] } }, 'base').catch(() => { /* не мешаем сохранению */ });
    }
    res.json({ ok: true, id });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: 'db', message: String(e?.message || e) });
  }
}));

/** Список карточек пользователя (База). Гейт 'cards'. На Старт — owner скрыт. */
appRouter.get('/cards', h(async (req, res) => {
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  if (!a.features.includes('cards')) return void res.status(402).json({ ok: false, error: 'feature_required' });
  try {
    const cards = await cardList(a.user.id);
    const showOwners = a.features.includes('owners');
    const out = cards.map((c) => ({ ...c, data: showOwners ? c.data : stripOwners(c.data) }));
    res.json({ ok: true, cards: out, features: a.features });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: 'db', message: String(e?.message || e) });
  }
}));

/** Удалить карточку из Базы. Гейт 'cards'. */
appRouter.delete('/cards/:id', h(async (req, res) => {
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  if (!a.features.includes('cards')) return void res.status(402).json({ ok: false, error: 'feature_required' });
  await cardDelete(String(req.params.id), a.user.id);
  res.json({ ok: true });
}));

/** Загрузить открытку (base64 PNG) к карточке — после сборки макета AI-агентом.
 *  Доступно PRO и Ultra. Тело: {png: base64, demoSlug?: string}. */
appRouter.post('/cards/:id/postcard', h(async (req, res) => {
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  if (!hasLayout(a.features)) return void res.status(402).json({ ok: false, error: 'feature_required', message: 'Сборка макета и открытки доступны на тарифах PRO и Ultra.' });
  const png = String(req.body?.png || '');
  if (!png || png.length > 2_000_000 || !/^[A-Za-z0-9+/=]+$/.test(png)) return void res.status(400).json({ ok: false, error: 'bad_png' });
  const rawSlug = typeof req.body?.demoSlug === 'string' ? req.body.demoSlug.trim() : '';
  const demoSlug = rawSlug && /^[A-Za-z0-9_-]{3,48}$/.test(rawSlug) ? rawSlug : null;
  try {
    const card = await cardGet(String(req.params.id), a.user.id);
    if (!card) return void res.status(404).json({ ok: false, error: 'not_found' });
    await cardSetPostcard(card.id, a.user.id, png, demoSlug);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: 'db', message: String(e?.message || e) });
  }
}));

/** Отправка открытки/сообщения владельцу через Telegram Business (от имени пользователя).
 *  Получатель: @username, числовой chat_id или номер телефона. Telegram Bot API не умеет
 *  искать людей по номеру: если передан телефон — пробуем Telegram-контакт из карточки
 *  (@username), иначе понятная ошибка. Гейт Ultra + business_connection_id + Premium. */
/** Номер телефона → похоже на телефон? */
const isPhoneRecipient = (r: string) => /^\+?\d[\d\s\-()]{7,16}\d$/.test(r) && r.replace(/\D/g, '').length >= 8;

/** Telegram-контакт из данных карточки: contacts.telegram / owner.telegram (username или ссылка t.me). */
function tgHandleFromCard(card: any): string {
  const d = card?.data || {};
  const raw = String(d.contacts?.telegram || d.owner?.telegram || '').trim();
  if (!raw) return '';
  const m = raw.match(/(?:t\.me|telegram\.me)\/(@?[A-Za-z0-9_+]+)/i) || raw.match(/^@?([A-Za-z0-9_]{4,32})$/);
  return m ? '@' + m[1].replace(/^@/, '').replace(/^\+/, '') : '';
}

/** Понятный текст ошибки Telegram для пользователя. */
function friendlySendError(res: { ok?: boolean; error?: string; error_code?: number }): string | null {
  if (res.ok) return null;
  const d = String(res.error || '').toLowerCase();
  if (d.includes('chat not found'))
    return 'Получатель не найден в Telegram: номер не зарегистрирован в Telegram (или неверный @username).';
  if (d.includes("can't initiate") || d.includes('cannot initiate') || d.includes('not have rights to send'))
    return 'Telegram не разрешает написать первым: получатель должен написать вам (или боту) первым, либо быть в ваших контактах.';
  if (d.includes('blocked'))
    return 'Получатель запретил сообщения от вас / заблокировал.';
  if (d.includes('premium'))
    return 'Отправка открыток требует Telegram Premium на вашем аккаунте.';
  if (d.includes('caption is too long'))
    return 'Сообщение слишком длинное для открытки (лимит Telegram — 1024 символа).';
  if (d.includes('too many requests'))
    return 'Telegram ограничил частоту отправки — подождите немного и повторите.';
  return 'Не удалось отправить: ' + (res.error || 'ошибка Telegram') + (res.error_code ? ` (${res.error_code})` : '');
}

appRouter.post('/cards/:id/send', h(async (req, res) => {
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  if (!hasBroadcast(a.features)) return void res.status(402).json({ ok: false, error: 'feature_required', message: 'Отправка открыток — на тарифе Ultra.' });
  if (!isAdminTg(a.user.tgId) && !(await rateLimit(`card-send:${a.user.id}`, 30, 10 * 60_000, true))) {
    return void res.status(429).json({ ok: false, error: 'rate_limited', message: 'Слишком частая отправка открыток. Подождите пару минут.' });
  }
  const bc = await getBusinessConnection(a.user.id);
  if (!bc.connectionId) return void res.status(403).json({ ok: false, error: 'no_business', message: 'Подключите бота в Telegram → Business (нужен Telegram Premium).' });
  if (!bc.isPremium) return void res.status(403).json({ ok: false, error: 'no_premium', message: 'Telegram Business доступен только с Telegram Premium.' });
  const recipient = String(req.body?.recipient || '').trim();
  if (!recipient) return void res.status(400).json({ ok: false, error: 'bad_recipient', message: 'Укажите получателя: @username или номер телефона.' });
  const message = String(req.body?.message || '').trim();
  if (!message) return void res.status(400).json({ ok: false, error: 'bad_message', message: 'Выберите или напишите шаблон сообщения.' });
  if (message.length > 2000) return void res.status(400).json({ ok: false, error: 'message_too_long', message: 'Сообщение слишком длинное (максимум 2000 символов).' });
  const card = await cardGet(String(req.params.id), a.user.id);
  if (!card) return void res.status(404).json({ ok: false, error: 'not_found' });
  // Получатель: @username/числовой id — как есть; телефон — Telegram Bot API номера не
  // резолвит, поэтому пробуем @username из карточки владельца, иначе честная ошибка.
  let chatId = recipient;
  let note = '';
  if (isPhoneRecipient(recipient)) {
    const handle = tgHandleFromCard(card);
    if (handle) {
      chatId = handle;
      note = `По номеру Telegram людей найти нельзя — отправлено на ${handle} из карточки.`;
    } else {
      return void res.json({ ok: false, error: 'no_telegram_by_phone',
        message: 'Номер не зарегистрирован в Telegram либо Telegram не даёт ботам находить людей по номеру, а в карточке нет Telegram-контакта. Укажите @username получателя.' });
    }
  } else if (!recipient.startsWith('@') && !/^-?\d+$/.test(recipient) && /^[A-Za-z0-9_]{4,32}$/.test(recipient)) {
    chatId = '@' + recipient;   // «username» без собаки — тоже принимаем
  }
  try {
    let result;
    if (card.postcardData) {
      const png = Buffer.from(card.postcardData, 'base64');
      result = await businessSendPhoto(bc.connectionId, chatId, png, message.slice(0, 1024));
    } else {
      const link = card.demoSlug ? `${config.appUrl}/v/${card.demoSlug}` : '';
      result = await businessSendMessage(bc.connectionId, chatId, link ? `${message}\n\n${link}` : message);
    }
    const friendly = friendlySendError(result);
    if (friendly) return void res.json({ ok: false, error: result.error || 'send_failed', message: friendly });
    res.json({ ok: true, ...(note ? { message: note } : {}) });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: 'send', message: String(e?.message || e) });
  }
}));

/** Отчёт о массовой рассылке открыток — сообщением в бота пользователя (Ultra).
 *  Тело: {total, sent, failed: [{name, reason}]}. Пользователь получает итоги
 *  с кнопкой «Открыть базу» (миниапп). Аккаунты без Telegram пропускаются. */
appRouter.post('/cards/send-report', h(async (req, res) => {
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  if (!hasBroadcast(a.features)) return void res.status(402).json({ ok: false, error: 'feature_required', message: 'Рассылка открыток — на тарифе Ultra.' });
  if (a.user.tgId == null) return void res.json({ ok: true, skipped: 'no_telegram' });
  const total = Math.max(0, Math.min(10000, Number(req.body?.total) || 0));
  const sent = Math.max(0, Math.min(10000, Number(req.body?.sent) || 0));
  const failed = (Array.isArray(req.body?.failed) ? req.body.failed : [])
    .slice(0, 40)
    .map((f: any) => ({ name: cleanText(f?.name, 80), reason: cleanText(f?.reason, 160) }))
    .filter((f: any) => f.name || f.reason);
  const lines = ['📤 Рассылка открыток завершена.', `Отправлено: ${sent} из ${total}.`];
  if (failed.length) {
    lines.push(`Не доставлено: ${failed.length}`, '',
      failed.slice(0, 15).map((f: any) => `• ${f.name}${f.reason ? ` — ${f.reason}` : ''}`).join('\n'));
  }
  notifyWithBanner(a.user.tgId, lines.join('\n'), {
    reply_markup: { inline_keyboard: [[{ text: '🗂 Открыть базу', web_app: { url: `${publicUrl()}/app?tab=base` } }]] },
  }, 'mail');
  res.json({ ok: true });
}));

/** Статус подключения Telegram Business: {connected, isPremium, botUsername, hasUltra}. */
appRouter.get('/business/state', h(async (req, res) => {
  const a = await appAuth(req);
  if ('error' in a) return void res.status(a.error[0]).json(a.error[1]);
  const bc = await getBusinessConnection(a.user.id);
  res.json({ ok: true, connected: !!bc.connectionId, isPremium: bc.isPremium, botUsername: config.botUsername || '', hasUltra: hasBroadcast(a.features) });
}));

/** GET /v/:id — публичная страница видеообзора (открывается по QR с телефона заказчика). */
export const demoPage: RequestHandler = async (req, res) => {
  try {
    const id = String(req.params.id || '');
    if (!/^[A-Za-z0-9_-]{3,48}$/.test(id)) return void res.status(404).type('text/plain').send('Не найдено');
    if (!(await rateLimit(`demo-view:${req.ip}`, 120, 60_000, false))) return void res.status(429).type('text/plain').send('Слишком часто');
    const rawHtml = await demoGet(id);
    if (!rawHtml) return void res.status(404).type('text/plain; charset=utf-8').send('Демо не найдено или срок хранения истёк.');
    // Лечим ранее сохранённые review.html, где `<!--` экранировался невалидным для JSON `<\!--`
    const html = rawHtml.replace(
      /(<script[^>]+id=["']site-data["'][^>]*>)([\s\S]*?)(<\/script>)/i,
      (_m, open, jsonBody, close) => `${open}${String(jsonBody).replace(/<\\!--/g, '\\u003c!--')}${close}`,
    );
    res.set({
      'Content-Type': 'text/html; charset=utf-8',
      // sandbox без allow-same-origin: страница видеообзора и её скрипты выполняются
      // в изолированном opaque origin и не имеют доступа к origin/API/cookie основного сайта.
      'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-popups',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'public, max-age=300',
    }).send(html);
  } catch (e) {
    console.error('[demo]', e);
    res.status(500).type('text/plain').send('Ошибка сервера');
  }
};
