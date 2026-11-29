# Fracs — платформа лидогенерации

Веб-платформа + Telegram-бот + десктопный парсер для поиска клиентов по 2GIS и Telegram,
ведения базы контактов, рассылки открыток через Telegram Business и генерации контента
с помощью Fracs AI.

## Что умеет

- **Поиск по 2GIS** (`MAPS_PROVIDER=2gis`): организации города по нише — телефон, рейтинг,
  отзывы, наличие сайта/соцсетей. Демо-данных больше нет: если источник не подключён, поиск
  честно отвечает ошибкой.
- **Поиск по Telegram** (`TG_PROVIDER`): люди и чаты по ключевым словам через внешний
  парсер-воркер (`TG_PARSER_URL`, ключ `TG_PARSER_KEY`).
- **База**: карточки лидов с полями (имя, город, контакты, ниша и т.д.), история парсинга,
  импорт результатов поиска в карточки.
- **Рассылка открыток**: персональные PNG-открытки отправляются в чаты от имени пользователя
  через Telegram Business (`business_connection_id`); отчёт о рассылке приходит в бот.
- **Fracs AI**: генерация сайтов-визиток (ZIP+PNG), текстов и фраз для открыток.
  Основной движок — RusApix (OpenAI-совместимый шлюз, баланс в рублях), резервные —
  OpenRouter и Ollama.
- **Telegram-бот**: вход по одноразовому коду (`/start`), линки на Mini App (личный кабинет),
  уведомления («новая карточка в Базе», отчёты о рассылке, напоминания о подписке).
- **Личный кабинет (SPA `/app`)**: поиск, база, открытки, обучение (тренировки), тарифы,
  пакеты токенов, история.
- **Платежи**: CryptoBot и xRocket (автоопределение режима legacy/Pay API по формату ключа),
  тарифы, промокоды, пакеты токенов.

## Архитектура

```
src/          — SPA: лендинг (React 19 + Vite 8 + Tailwind 4), кабинет в src/cabinet
server/       — Express-бэкенд (TypeScript, ESM), собирается esbuild
  app.ts      — сборка приложения: статика, вебхук бота, /api/*, /v/:id (редиректы)
  appRoutes.ts— эндпоинты кабинета: /api/app/* (карточки, поиск, AI, обучение, тарифы)
  aiDesign.ts — генерация сайтов-визиток Fracs AI
  patches/    — AI-прокси и AI-дизайн (подключаются к appRoutes)
  bot.ts      — Telegram-бот: polling или webhook, баннеры, бизнес-открытки
  auth.ts     — вход по Telegram initData и одноразовым кодам (email/Resend)
  payments.ts — CryptoBot / xRocket
  providers.ts— источники данных (2GIS, Telegram, демо для новичков)
  db.ts       — доступ к Supabase (Postgres)
  cron.ts     — очистка просроченных токенов/поисков, напоминания о подписке
  config.ts   — все переменные окружения в одном месте
api/index.js  — serverless-точка входа (Vercel) из server/vercel.ts
dev-server.ts — Node-сервер (статика dist/ + API + бот), собирается в server.js
supabase/     — SQL-миграции: users, login_tokens, searches, trial_usage, payments,
                rate_limits, app_settings, cards, ai_tokens, ai_usage, demos
desktop/      — десктопный парсер (Python): форк parser-2gis + trial_worker.py,
                Dockerfile.worker для парсер-воркера, tests
scripts/      — set-webhook.mjs (установка webhook бота), gen-tg-session.py
public/       — статика: admin.html/admin.js (админка), assets, 2gis
```

## Запуск

```bash
npm install
# применить схему БД: psql $SUPABASE_URL -f supabase/schema.sql (+ остальные .sql)
npm run dev          # разработка: tsx dev-server.ts
npm run build        # vite build + api/index.js + server.js
npm start            # production: NODE_ENV=production node server.js
npm run webhook:set  # установить webhook бота (нужен APP_URL + секрет)
```

## Переменные окружения

**Ядро**: `APP_URL`, `PORT`, `NODE_ENV`, `SESSION_SECRET`, `EXTRA_ORIGINS`,
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATA_FILE` (fallback-хранилище без БД).

**Telegram**: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_BOT_MODE`
(`polling`|`webhook`), `TELEGRAM_WEBHOOK_SECRET`, `REQUIRED_CHANNELS` (проверка подписки),
`ADMIN_TG_ID`, `ADMIN_TG_USERNAME`, `SUPPORT_TG_USERNAME`.

**Баннеры бота — свой на каждое сообщение** (см. ниже): `BOT_BANNER_START_URL`,
`BOT_BANNER_MAIL_URL`, `BOT_BANNER_BASE_URL`.

**Источники данных**: `MAPS_PROVIDER` (`mock`|`2gis`), `GIS_API_KEY`, `MAPS_WORKER_URL`,
`MAPS_WORKER_TOKEN`, `TG_PROVIDER`, `TG_PARSER_URL`, `TG_PARSER_KEY`, `DEMO_MAX_ACTIVE`,
`DEMO_PER_DAY`, `DAILY_SEARCH_LIMIT`, `SEARCH_RETENTION_DAYS`.

**Fracs AI**: `RUSAPIX_API_KEY`, `RUSAPIX_BASE_URL`, `RUSAPIX_BUILD_MODEL`
(по умолчанию `openai/gpt-6.1-terra,openai/gpt-6-luna`), `RUSAPIX_FAST_MODEL`
(`deepseek/deepseek-v4.1-flash`), `FRACS_AI_BACKEND` (`ollama`|`openrouter`),
`OPENROUTER_API_KEY`, `OPENROUTER_FREE_MODEL`, `OLLAMA_URL`, `OLLAMA_API_KEY`,
`QWEN_API_KEY`, `QWEN_BASE_URL`, `QWEN_MODEL`, `COHERE_API_KEY`,
`AI_USER_TOKEN_BUDGET` (по умолчанию 1 000 000), `AI_USER_TOKEN_WINDOW_MS`
(по умолчанию 6 часов), `AI_TOKEN_PACKS`.

**Платежи**: `PAYMENT_PROVIDER`, `CRYPTOBOT_API_TOKEN`, `XROCKET_API_KEY`,
`XROCKET_API_VERSION`, `XROCKET_WEBHOOK_TOKEN`, `USDT_RUB_RATE`.

**Прочее**: `RESEND_API_KEY`, `RESEND_FROM` (email-коды), `CRON_SECRET`,
`APP_MIN_VERSION`, `APP_LATEST_VERSION`.

## Баннеры в боте — свой баннер на каждое сообщение

Три вида сообщений отправляются с баннером (текст — в подписи; текст длиннее
1024 символов уходит отдельным сообщением после картинки):

| Сообщение | Метод | Файл в `public/` | env |
| --- | --- | --- | --- |
| `/start` (приветствие) | `sendAnimation` (GIF) | `banner-start.gif` | `BOT_BANNER_START_URL` |
| Отчёт о рассылке открыток | `sendPhoto` (PNG) | `banner-mail.png` | `BOT_BANNER_MAIL_URL` |
| «Новая карточка в Базе» | `sendPhoto` (PNG) | `banner-base.png` | `BOT_BANNER_BASE_URL` |

Файлы кладутся в `public/` и отдаются сайтом (`APP_URL + /banner-*.gif|png`); env
переопределяет файл. GIF для `/start` обязателен: Telegram не принимает GIF через
`sendPhoto`, поэтому баннер `/start` отправляется через `sendAnimation`
(Telegram сам запускает анимацию). Если баннера нет — бот шлёт обычный текст.

**Кэш Telegram**: картинка кешируется по URL, замена файла по тому же адресу не
подхватится. Поэтому к каждому URL добавляется версия (`?v=...`): env
`BOT_BANNER_VERSION`, а по умолчанию — время старта процесса (после каждого рестарта
Telegram перекачает картинку заново). Если версия уже зашита в ссылку вручную
(`...png?v=2`), она не дублируется.

## Лимиты Fracs AI

- Безлимита у тарифа Ultra нет: действует окно «`AI_USER_TOKEN_BUDGET` токенов
  (по умолчанию 1 000 000) за `AI_USER_TOKEN_WINDOW_MS` (по умолчанию 6 часов)».
  Исчерпал окно → блок с таймером до его сброса.
- Купленные пакеты токенов не истекают и добавляются к окну.
- Безлимит — только у `ADMIN_TG_ID`.
- Расход учитывается в Supabase (`ai_tokens.sql`, `ai_usage.sql`), у админа —
  эндпоинты `/api/admin/*` (пользователи, гранты, промокоды, планы).

## Деплой

- **Vercel**: `api/index.js` (serverless, `server/vercel.ts` → `buildApp()`), статика — `dist/`.
- **Node/VPS**: `npm run build` → `node server.js` (один процесс: API + бот + статика).
- **Cron** (cron-job.org или системный): раз в час/сутки `GET /api/cron/cleanup` с заголовком
  `Authorization: Bearer $CRON_SECRET` — чистка просроченных токенов/поисков и
  напоминания о подписке (рейт-лимит Telegram 30 msg/sec соблюдается внутри).
- **Парсер-воркер**: `desktop/Dockerfile.worker` — HTTP-воркер для 2GIS/Telegram-поиска,
  адрес и ключ выдаются пользователю через `MAPS_WORKER_URL` / `TG_PARSER_URL`.

## Обновление 29.11.2026

- **Лимиты AI**: убран безлимит у Ultra (см. раздел «Лимиты Fracs AI»).
- **История парсинга**: починена карточка удаления — в `title` кнопки был SVG с кавычками,
  который ломал разметку (мусорный текст, «битая картинка»).
- **Главная страница**: секция «Telegram-рассылка» убрана из настроек парсинга
  (ранее сохранённые шаблоны читаются из localStorage — кнопка «Telegram» в карточке работает).
- **Баннеры**: три отдельных баннера — GIF для `/start` через `sendAnimation`,
  PNG для отчёта о рассылке и «Новой карточки в Базе» через `sendPhoto`; к URL
  добавляется cache-buster (`?v=`) против вечного кэша Telegram.
- **Menu Button бота**: кнопка меню открывает личный кабинет (`/app`) для всех;
  админ-панель (`/admin.html`) назначается кнопкой только в чате `ADMIN_TG_ID`.
- **admin.html**: при 403 у не-админа весь интерфейс глушится (табы отключаются,
  «нет доступа»), API по-прежнему защищено HMAC initData + `ADMIN_TG_ID`.
