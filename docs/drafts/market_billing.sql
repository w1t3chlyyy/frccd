-- DRAFT, NOT CONNECTED. Do not apply or use for customer billing until provider
-- charge semantics, maximum-cost reservation and reconciliation are verified.
-- A kopeck is 10,000 microrubles. Existing top-ups continue to update kopecks.
alter table public.market_wallets add column if not exists balance_microrub_remainder integer not null default 0
  check (balance_microrub_remainder between 0 and 9999);

create table if not exists public.market_usage_reservations (
  request_id uuid primary key,
  user_id uuid not null references public.users(id),
  reserved_microrub bigint not null check(reserved_microrub between 1 and 10000000000000),
  settled_microrub bigint check(settled_microrub between 0 and reserved_microrub),
  status text not null default 'reserved' check(status in ('reserved','settled')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  check ((status='reserved' and settled_microrub is null and settled_at is null) or
         (status='settled' and settled_microrub is not null and settled_at is not null))
);
create index if not exists market_usage_reservations_user on public.market_usage_reservations(user_id,created_at desc);
alter table public.market_usage_reservations enable row level security;
revoke all on public.market_usage_reservations from public,anon,authenticated;
grant select on public.market_usage_reservations to service_role;

-- Lock the wallet before looking up/inserting a request. A replay must match.
-- A hold is never automatically released after a timeout: the provider might
-- have charged for an interrupted request, so reconciliation is required.
create or replace function public.fracs_market_reserve_usage(p_user uuid,p_request uuid,p_hold bigint)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare wallet public.market_wallets; previous public.market_usage_reservations; inserted uuid; available numeric; remaining numeric;
begin
 if p_user is null or p_request is null or p_hold is null or p_hold < 1 or p_hold > 10000000000000 then raise exception 'invalid hold'; end if;
 select * into wallet from public.market_wallets where user_id=p_user for update;
 if not found then return jsonb_build_object('status','insufficient'); end if;
 select * into previous from public.market_usage_reservations where request_id=p_request;
 if found then
   if previous.user_id<>p_user or previous.reserved_microrub<>p_hold then raise exception 'reservation mismatch'; end if;
   return jsonb_build_object('status',previous.status,'created',false);
 end if;
 available := wallet.balance_kopecks::numeric*10000 + wallet.balance_microrub_remainder;
 if available < p_hold then return jsonb_build_object('status','insufficient'); end if;
 insert into public.market_usage_reservations(request_id,user_id,reserved_microrub)
 values(p_request,p_user,p_hold) on conflict(request_id) do nothing returning request_id into inserted;
 if inserted is null then raise exception 'reservation conflict'; end if;
 remaining:=available-p_hold;
 update public.market_wallets set balance_kopecks=trunc(remaining/10000)::bigint,
  balance_microrub_remainder=mod(remaining,10000)::integer,updated_at=now() where user_id=p_user;
 return jsonb_build_object('status','reserved','created',true);
end $$;

-- Settle only a reliably determined final price. Never exceed the hold.
create or replace function public.fracs_market_settle_usage(p_user uuid,p_request uuid,p_cost bigint)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare wallet public.market_wallets; hold public.market_usage_reservations; remaining numeric;
begin
 if p_user is null or p_request is null or p_cost is null or p_cost<0 then raise exception 'invalid settlement'; end if;
 select * into wallet from public.market_wallets where user_id=p_user for update;
 if not found then raise exception 'wallet missing'; end if;
 select * into hold from public.market_usage_reservations where request_id=p_request for update;
 if not found or hold.user_id<>p_user then raise exception 'reservation missing'; end if;
 if hold.status='settled' then
   if hold.settled_microrub<>p_cost then raise exception 'settlement mismatch'; end if;
   return jsonb_build_object('status','settled','settled',false);
 end if;
 if p_cost>hold.reserved_microrub then raise exception 'cost exceeds reservation'; end if;
 remaining := wallet.balance_kopecks::numeric*10000+wallet.balance_microrub_remainder+hold.reserved_microrub-p_cost;
 update public.market_wallets set balance_kopecks=trunc(remaining/10000)::bigint,
   balance_microrub_remainder=mod(remaining,10000)::integer,updated_at=now() where user_id=p_user;
 update public.market_usage_reservations set status='settled',settled_microrub=p_cost,settled_at=now() where request_id=p_request;
 return jsonb_build_object('status','settled','settled',true);
end $$;
revoke all on function public.fracs_market_reserve_usage(uuid,uuid,bigint) from public,anon,authenticated;
revoke all on function public.fracs_market_settle_usage(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.fracs_market_reserve_usage(uuid,uuid,bigint) to service_role;
grant execute on function public.fracs_market_settle_usage(uuid,uuid,bigint) to service_role;
