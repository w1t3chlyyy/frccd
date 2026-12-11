-- Gift queue insertion and the related subscription update share one transaction.
-- The original payment function remains available for older deployments.
create or replace function public.fracs_activate_paid_subscription_v2(p_payment_id uuid,p_days integer,p_extend boolean,p_gift boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare result jsonb; u public.users;
begin
  result := public.fracs_activate_paid_subscription(p_payment_id,p_days,p_extend);
  if result is null then return null; end if;
  if p_gift and p_days=30 then
    select * into u from public.users where id=(result->>'id')::uuid;
    if u.tg_id is not null then
      insert into public.fracs_gift_delivery(tg_id,user_id,name) values(u.tg_id,u.id,coalesce(u.first_name,'')) on conflict(tg_id) do nothing;
    end if;
  end if;
  return result;
end $$;

create table if not exists public.fracs_admin_grants (
  request_id text primary key,
  user_id uuid not null references public.users(id),
  days integer not null,
  plan_id text,
  created_at timestamptz not null default now()
);
alter table public.fracs_admin_grants enable row level security;
revoke all on public.fracs_admin_grants from public,anon,authenticated;
grant select,insert on public.fracs_admin_grants to service_role;
create or replace function public.fracs_admin_grant(p_request_id text,p_user_id uuid,p_days integer,p_plan_id text,p_gift boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare u public.users; prior public.fracs_admin_grants; inserted text;
begin
  if coalesce(length(p_request_id),0) not between 1 and 200 or p_user_id is null or p_days is null or p_days not between 1 and 3650 then raise exception 'invalid grant'; end if;
  select * into u from public.users where id=p_user_id for update;
  if not found then raise exception 'user not found'; end if;
  insert into public.fracs_admin_grants(request_id,user_id,days,plan_id) values(p_request_id,p_user_id,p_days,p_plan_id)
    on conflict(request_id) do nothing returning request_id into inserted;
  if inserted is null then
    select * into prior from public.fracs_admin_grants where request_id=p_request_id;
    if prior.user_id<>p_user_id or prior.days<>p_days or prior.plan_id is distinct from p_plan_id then raise exception 'grant request mismatch'; end if;
    return jsonb_build_object('user',to_jsonb(u),'created',false);
  end if;
  update public.users set subscription_until=greatest(coalesce(subscription_until,now()),now())+make_interval(days=>p_days),
    plan_id=coalesce(p_plan_id,plan_id,'start') where id=u.id returning * into u;
  if p_gift and p_days=30 and u.tg_id is not null then
    insert into public.fracs_gift_delivery(tg_id,user_id,name) values(u.tg_id,u.id,coalesce(u.first_name,'')) on conflict(tg_id) do nothing;
  end if;
  return jsonb_build_object('user',to_jsonb(u),'created',true);
end $$;
revoke all on function public.fracs_activate_paid_subscription_v2(uuid,integer,boolean,boolean) from public,anon,authenticated;
revoke all on function public.fracs_admin_grant(text,uuid,integer,text,boolean) from public,anon,authenticated;
grant execute on function public.fracs_activate_paid_subscription_v2(uuid,integer,boolean,boolean) to service_role;
grant execute on function public.fracs_admin_grant(text,uuid,integer,text,boolean) to service_role;

-- Works with and without CRM integration: payment and gift cannot be split by a crash.
create or replace function public.fracs_activate_paid_subscription_v3(p_payment_id uuid,p_days integer,p_extend boolean,p_gift boolean,p_record_crm boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p public.payments; u public.users;
begin
  if p_days is null or p_days not between 1 and 3650 then raise exception 'invalid subscription duration'; end if;
  select * into p from public.payments where id=p_payment_id for update;
  if not found then raise exception 'payment not found'; end if;
  if p.status <> 'pending' then return null; end if;
  if p.amount_rub <= 0 then raise exception 'invalid payment amount'; end if;
  select * into u from public.users where id=p.user_id for update;
  if not found then raise exception 'user not found'; end if;
  if p_extend then
    update public.users set subscription_until=greatest(coalesce(subscription_until,now()),now())+make_interval(days=>p_days),plan_id=p.plan_id where id=u.id returning * into u;
  end if;
  update public.payments set status='succeeded',paid_at=now() where id=p.id returning * into p;
  if p_record_crm then
    insert into public.crm_payment_events(payment_id,plan_key,amount,buyer_name,occurred_at)
    values(p.id,p.plan_id,p.amount_rub,coalesce(nullif(u.first_name,''),nullif(u.username,''),'Покупатель'),p.paid_at);
  end if;
  if p_gift and p_days=30 and u.tg_id is not null then
    insert into public.fracs_gift_delivery(tg_id,user_id,name) values(u.tg_id,u.id,coalesce(u.first_name,'')) on conflict(tg_id) do nothing;
  end if;
  return to_jsonb(u);
end $$;
revoke all on function public.fracs_activate_paid_subscription_v3(uuid,integer,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.fracs_activate_paid_subscription_v3(uuid,integer,boolean,boolean,boolean) to service_role;
