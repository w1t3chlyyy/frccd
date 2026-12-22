-- Private beta only. Keys never contain the upstream credential and are stored hashed.
create table if not exists public.market_api_keys (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.users(id),
 key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
 label text not null default 'Ключ API',
 created_at timestamptz not null default now(),
 revoked_at timestamptz
);
create index if not exists market_api_keys_owner on public.market_api_keys(user_id,created_at desc);
create table if not exists public.market_test_runs (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.users(id),
 api_key_id uuid not null references public.market_api_keys(id),
 model text not null check(length(model) between 1 and 120),
 status text not null default 'started' check(status in ('started','completed','failed','interrupted')),
 input_tokens bigint check(input_tokens is null or input_tokens >= 0),
 output_tokens bigint check(output_tokens is null or output_tokens >= 0),
 created_at timestamptz not null default now(),
 finished_at timestamptz
);
create index if not exists market_test_runs_owner on public.market_test_runs(user_id,created_at desc);
alter table public.market_api_keys enable row level security;
alter table public.market_test_runs enable row level security;
revoke all on public.market_api_keys,public.market_test_runs from public,anon,authenticated;
grant select,insert,update on public.market_api_keys,public.market_test_runs to service_role;
