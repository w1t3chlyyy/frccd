-- Поток V2 — отдельный от подписки доступ, только через сервер с service role.
create table if not exists public.fracs_course_access (
  user_id uuid not null references public.users(id) on delete cascade,
  course_slug text not null check (course_slug = 'potok-v2'),
  granted_at timestamptz not null default now(),
  primary key (user_id, course_slug)
);
alter table public.fracs_course_access enable row level security;
revoke all on public.fracs_course_access from anon, authenticated;

-- Из входящих сообщений бизнес-подключения сохраняем только идентификатор диалога.
create table if not exists public.fracs_business_chats (
  user_id uuid not null references public.users(id) on delete cascade,
  connection_id text not null,
  chat_id bigint not null,
  username text,
  last_incoming_at timestamptz not null,
  primary key (user_id, connection_id, chat_id)
);
create index if not exists fracs_business_chats_lookup on public.fracs_business_chats(user_id, connection_id, lower(username), last_incoming_at);
alter table public.fracs_business_chats enable row level security;
revoke all on public.fracs_business_chats from anon, authenticated;
grant select, insert, update, delete on public.fracs_course_access to service_role;
grant select, insert, update, delete on public.fracs_business_chats to service_role;
