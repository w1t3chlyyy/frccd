-- База: сохранённые карточки после парсинга (страница «База» в программе).
-- Старт — только сохранение; PRO — видно владельцев (owner в data); Ultra — кнопка
-- «собрать макет» → после сборки «отправить открытку» через Telegram Business.
-- Выполните один раз в Supabase → SQL Editor.
create table if not exists public.cards (
  id uuid primary key,
  user_id text not null,
  data jsonb not null,            -- {name, address, city, rubrics, contacts, owner, url, rating, ...}
  postcard_data text,             -- base64 PNG открытки (после сборки макета AI-агентом)
  demo_slug text,                 -- slug видеообзора review.html (публикуется через /api/app/demo)
  postcard_built boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists cards_user_created on public.cards (user_id, created_at desc);
alter table public.cards enable row level security;   -- доступ только у service_role (сервер)

-- Telegram Business: подключение бота Fracs (config.botToken, business mode включён через
-- @BotFather) к аккаунту пользователя. Нужен Telegram Premium. Telegram шлёт webhook
-- update.business_connection с {id, user:{id,is_premium}, is_enabled} — сохраняем по tg_id.
alter table public.users add column if not exists business_connection_id text;
alter table public.users add column if not exists is_premium boolean not null default false;
