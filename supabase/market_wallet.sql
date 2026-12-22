-- Draft only. Do not apply until the gateway, payment reconciliation and rollout are ready.
-- Amounts are integer kopecks; credentials and payment details never enter the ledger.
create table if not exists public.market_wallets (
  user_id uuid primary key references public.users(id),
  balance_kopecks bigint not null default 0 check (balance_kopecks >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.market_ledger (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  user_id uuid not null references public.users(id),
  amount_kopecks bigint not null check (amount_kopecks <> 0),
  kind text not null check (kind in ('admin_credit','payment_credit','usage_debit','usage_refund')),
  actor_tg_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists market_ledger_user_history on public.market_ledger (user_id,created_at desc,id);
alter table public.market_wallets enable row level security;
alter table public.market_ledger enable row level security;
revoke all on public.market_wallets,public.market_ledger from public,anon,authenticated;
grant select on public.market_wallets,public.market_ledger to service_role;

-- One request ID is one credit, including when the reply is lost and retried.
create or replace function public.fracs_market_admin_credit(p_user_id uuid,p_amount_kopecks bigint,p_request_id uuid,p_actor_tg_id bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare inserted uuid; previous public.market_ledger; result_balance bigint;
begin
  if p_user_id is null or p_request_id is null or p_actor_tg_id is null or p_actor_tg_id <= 0
     or p_amount_kopecks is null or p_amount_kopecks < 100 or p_amount_kopecks > 100000000 then
    raise exception 'invalid credit request';
  end if;
  if not exists(select 1 from public.users where id=p_user_id) then raise exception 'unknown user'; end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind,actor_tg_id)
    values(p_request_id,p_user_id,p_amount_kopecks,'admin_credit',p_actor_tg_id)
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is null then
    select * into previous from public.market_ledger where request_id=p_request_id;
    if previous.user_id<>p_user_id or previous.amount_kopecks<>p_amount_kopecks
       or previous.kind<>'admin_credit' or previous.actor_tg_id<>p_actor_tg_id then
      raise exception 'credit request mismatch';
    end if;
    select balance_kopecks into result_balance from public.market_wallets where user_id=p_user_id;
    if result_balance is null then raise exception 'missing wallet'; end if;
    return jsonb_build_object('balance_kopecks',result_balance,'credited',false);
  end if;
  insert into public.market_wallets(user_id,balance_kopecks) values(p_user_id,p_amount_kopecks)
    on conflict(user_id) do update set balance_kopecks=market_wallets.balance_kopecks+excluded.balance_kopecks,updated_at=now()
    returning balance_kopecks into result_balance;
  return jsonb_build_object('balance_kopecks',result_balance,'credited',true);
end $$;
revoke all on function public.fracs_market_admin_credit(uuid,bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.fracs_market_admin_credit(uuid,bigint,uuid,bigint) to service_role;

-- Requisites are a request, not proof of payment. Only an authenticated admin
-- may confirm the transfer; the request and ledger commit in one transaction.
create table if not exists public.market_manual_topups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id),
  amount_kopecks bigint not null check(amount_kopecks between 100 and 100000000),
  status text not null default 'pending' check(status in ('pending','credited','declined')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by_tg_id bigint
);
create index if not exists market_manual_topups_pending on public.market_manual_topups(created_at) where status='pending';
alter table public.market_manual_topups enable row level security;
revoke all on public.market_manual_topups from public,anon,authenticated;
grant select,insert on public.market_manual_topups to service_role;

create or replace function public.fracs_market_manual_approve(p_request_id uuid,p_actor_tg_id bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare request public.market_manual_topups; result_balance bigint; inserted uuid;
begin
  if p_request_id is null or p_actor_tg_id is null or p_actor_tg_id<=0 then raise exception 'invalid approval'; end if;
  select * into request from public.market_manual_topups where id=p_request_id for update;
  if not found then raise exception 'unknown request'; end if;
  if request.status='credited' then
    select balance_kopecks into result_balance from public.market_wallets where user_id=request.user_id;
    if result_balance is null then raise exception 'missing wallet'; end if;
    return jsonb_build_object('balance_kopecks',result_balance,'credited',false);
  end if;
  if request.status<>'pending' then raise exception 'request not pending'; end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind,actor_tg_id)
    values(request.id,request.user_id,request.amount_kopecks,'payment_credit',p_actor_tg_id)
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is null then raise exception 'duplicate request id'; end if;
  insert into public.market_wallets(user_id,balance_kopecks) values(request.user_id,request.amount_kopecks)
    on conflict(user_id) do update set balance_kopecks=market_wallets.balance_kopecks+excluded.balance_kopecks,updated_at=now()
    returning balance_kopecks into result_balance;
  update public.market_manual_topups set status='credited',reviewed_at=now(),reviewed_by_tg_id=p_actor_tg_id where id=request.id;
  return jsonb_build_object('balance_kopecks',result_balance,'credited',true);
end $$;
revoke all on function public.fracs_market_manual_approve(uuid,bigint) from public,anon,authenticated;
grant execute on function public.fracs_market_manual_approve(uuid,bigint) to service_role;

-- Atomic credit for verified online invoices. Price must match the stored SKU;
-- webhook verification happens before the caller invokes this service-only RPC.
create or replace function public.fracs_market_activate_payment(p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare payment public.payments; result_balance bigint; inserted uuid; expected_rub bigint;
begin
  select * into payment from public.payments where id=p_payment_id for update;
  if not found or payment.plan_id !~ '^market_topup_([1-9][0-9]{0,5}|1000000)$' then raise exception 'invalid payment'; end if;
  expected_rub := substring(payment.plan_id from 14)::bigint;
  if payment.amount_rub <> expected_rub then raise exception 'payment amount mismatch'; end if;
  if payment.status='succeeded' then
    if not exists(select 1 from public.market_ledger where request_id=payment.id and user_id=payment.user_id and amount_kopecks=payment.amount_rub*100 and kind='payment_credit') then raise exception 'missing credit'; end if;
    select balance_kopecks into result_balance from public.market_wallets where user_id=payment.user_id;
    return jsonb_build_object('balance_kopecks',result_balance,'credited',false);
  end if;
  if payment.status<>'pending' then raise exception 'payment not pending'; end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind)
    values(payment.id,payment.user_id,payment.amount_rub*100,'payment_credit')
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is null then raise exception 'duplicate payment request'; end if;
  insert into public.market_wallets(user_id,balance_kopecks) values(payment.user_id,payment.amount_rub*100)
    on conflict(user_id) do update set balance_kopecks=market_wallets.balance_kopecks+excluded.balance_kopecks,updated_at=now()
    returning balance_kopecks into result_balance;
  update public.payments set status='succeeded',paid_at=now() where id=payment.id;
  return jsonb_build_object('balance_kopecks',result_balance,'credited',true);
end $$;
revoke all on function public.fracs_market_activate_payment(uuid) from public,anon,authenticated;
grant execute on function public.fracs_market_activate_payment(uuid) to service_role;
