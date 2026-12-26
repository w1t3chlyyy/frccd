create table if not exists public.traffic_orders (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users(id),
 request_id uuid not null, chat_id text not null, title text not null, settings jsonb not null,
 unit_rub integer not null check(unit_rub >= 15), total_rub integer not null check(total_rub >= unit_rub),
 created_at timestamptz not null default now(), unique(user_id,request_id)
);
alter table public.traffic_orders enable row level security;
revoke all on public.traffic_orders from public,anon,authenticated;
grant select,insert on public.traffic_orders to service_role;
