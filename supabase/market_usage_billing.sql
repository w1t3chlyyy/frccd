-- Atomic wallet reservation and settlement for API usage.
create table if not exists public.market_usage_reservations (
  id uuid primary key,
  request_id uuid not null unique,
  run_id uuid not null references public.market_test_runs(id),
  user_id uuid not null references public.users(id),
  reserved_kopecks bigint not null check (reserved_kopecks > 0),
  charged_kopecks bigint check (charged_kopecks is null or charged_kopecks >= 0),
  status text not null default 'pending' check (status in ('pending','settled','rejected')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index if not exists market_usage_reservations_user_created on public.market_usage_reservations(user_id,created_at desc);
alter table public.market_usage_reservations enable row level security;
revoke all on public.market_usage_reservations from public,anon,authenticated;
grant select on public.market_usage_reservations to service_role;

alter table public.market_test_runs
  add column if not exists charged_kopecks bigint check (charged_kopecks is null or charged_kopecks >= 0);

create or replace function public.fracs_market_reserve_usage(p_reservation_id uuid,p_user_id uuid,p_run_id uuid,p_amount_kopecks bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.market_usage_reservations; balance bigint; inserted uuid;
begin
  if p_reservation_id is null or p_user_id is null or p_run_id is null or p_amount_kopecks is null or p_amount_kopecks < 1 then raise exception 'invalid usage reservation'; end if;
  insert into public.market_usage_reservations(id,request_id,run_id,user_id,reserved_kopecks)
    values(p_reservation_id,p_reservation_id,p_run_id,p_user_id,p_amount_kopecks)
    on conflict(request_id) do nothing;
  select * into r from public.market_usage_reservations where request_id=p_reservation_id for update;
  if r.user_id<>p_user_id or r.run_id<>p_run_id or r.reserved_kopecks<>p_amount_kopecks then raise exception 'usage reservation mismatch'; end if;
  select balance_kopecks into balance from public.market_wallets where user_id=p_user_id for update;
  if r.status='settled' then return jsonb_build_object('ok',true,'reservation_id',r.id,'balance_kopecks',coalesce(balance,0)); end if;
  if r.status='rejected' then return jsonb_build_object('ok',false,'balance_kopecks',coalesce(balance,0)); end if;
  -- Idempotent retry guard: if the debit ledger row already exists, do not debit twice.
  select id into inserted from public.market_ledger where request_id=r.id;
  if inserted is not null then
    return jsonb_build_object('ok',true,'reservation_id',r.id,'balance_kopecks',coalesce(balance,0));
  end if;
  if balance is null or balance < p_amount_kopecks then
    update public.market_usage_reservations set status='rejected',settled_at=now() where id=r.id;
    return jsonb_build_object('ok',false,'balance_kopecks',coalesce(balance,0));
  end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind)
    values(r.id,p_user_id,-p_amount_kopecks,'usage_debit')
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is not null then
    update public.market_wallets set balance_kopecks=balance_kopecks-p_amount_kopecks,updated_at=now() where user_id=p_user_id returning balance_kopecks into balance;
  end if;
  return jsonb_build_object('ok',true,'reservation_id',r.id,'balance_kopecks',balance);
end $$;
revoke all on function public.fracs_market_reserve_usage(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.fracs_market_reserve_usage(uuid,uuid,uuid,bigint) to service_role;

create or replace function public.fracs_market_settle_usage(p_reservation_id uuid,p_actual_kopecks bigint,p_refund_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.market_usage_reservations; refund bigint; balance bigint; inserted uuid;
begin
  if p_reservation_id is null or p_actual_kopecks is null or p_actual_kopecks < 0 or p_refund_request_id is null then raise exception 'invalid usage settlement'; end if;
  select * into r from public.market_usage_reservations where id=p_reservation_id for update;
  if not found then raise exception 'unknown usage reservation'; end if;
  if r.status='settled' then
    select balance_kopecks into balance from public.market_wallets where user_id=r.user_id;
    return jsonb_build_object('charged_kopecks',r.charged_kopecks,'balance_kopecks',coalesce(balance,0));
  end if;
  if r.status='rejected' then
    return jsonb_build_object('charged_kopecks',0,'balance_kopecks',coalesce((select balance_kopecks from public.market_wallets where user_id=r.user_id),0));
  end if;
  if p_actual_kopecks > r.reserved_kopecks then raise exception 'usage exceeded reservation'; end if;
  refund := r.reserved_kopecks-p_actual_kopecks;
  if refund > 0 then
    insert into public.market_ledger(request_id,user_id,amount_kopecks,kind)
      values(p_refund_request_id,r.user_id,refund,'usage_refund')
      on conflict(request_id) do nothing returning id into inserted;
    if inserted is not null then
      update public.market_wallets set balance_kopecks=balance_kopecks+refund,updated_at=now() where user_id=r.user_id returning balance_kopecks into balance;
    else
      select balance_kopecks into balance from public.market_wallets where user_id=r.user_id;
    end if;
  else
    select balance_kopecks into balance from public.market_wallets where user_id=r.user_id;
  end if;
  update public.market_usage_reservations set status='settled',charged_kopecks=p_actual_kopecks,settled_at=now() where id=r.id;
  update public.market_test_runs set charged_kopecks=p_actual_kopecks where id=r.run_id;
  return jsonb_build_object('charged_kopecks',p_actual_kopecks,'balance_kopecks',coalesce(balance,0));
end $$;
revoke all on function public.fracs_market_settle_usage(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.fracs_market_settle_usage(uuid,bigint,uuid) to service_role;
