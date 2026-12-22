-- Exact amount submitted for each new API top-up invoice, to prevent crediting
-- the wrong amount. This is not a wallet balance and does not charge anybody.
create table if not exists public.market_payment_quotes (
  payment_id uuid primary key references public.payments(id),
  provider_mode text not null check (provider_mode in ('legacy','pay')),
  currency text not null check (currency='USDT'),
  amount_minor bigint not null check (amount_minor between 1 and 1000000000),
  created_at timestamptz not null default now()
);
alter table public.market_payment_quotes enable row level security;
revoke all on public.market_payment_quotes from public,anon,authenticated;
grant select,insert on public.market_payment_quotes to service_role;

-- A paid invoice that fails amount or currency verification must be visible
-- to the operator and must never be silently credited or discarded.
create table if not exists public.market_payment_reviews (
  payment_id uuid primary key references public.payments(id),
  provider text not null check (provider in ('cryptobot','xrocket')),
  reason text not null check (reason in ('invoice_mismatch','quote_missing')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table public.market_payment_reviews enable row level security;
revoke all on public.market_payment_reviews from public,anon,authenticated;
grant select,insert on public.market_payment_reviews to service_role;
