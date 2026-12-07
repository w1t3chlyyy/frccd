-- Применить ДО выкладки кода. Не отправляет подарки и не меняет подписки.
create table if not exists public.fracs_gift_delivery (
  tg_id bigint primary key,
  user_id uuid references public.users(id),
  name text not null default '',
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','uncertain')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.fracs_manual_paid_grants (
  request_id text primary key,
  user_id uuid not null references public.users(id),
  plan_id text not null,
  days integer not null,
  created_at timestamptz not null default now()
);
alter table public.fracs_gift_delivery enable row level security;
alter table public.fracs_manual_paid_grants enable row level security;
revoke all on public.fracs_gift_delivery, public.fracs_manual_paid_grants from public, anon, authenticated;
grant select, insert, update, delete on public.fracs_gift_delivery, public.fracs_manual_paid_grants to service_role;

-- Переносим только ранее отмеченные как отправленные подарки, не старую очередь.
insert into public.fracs_gift_delivery(tg_id, status)
select distinct v::bigint, 'sent'
from public.app_settings s
cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s.value->'sent') = 'array' then s.value->'sent' else '[]'::jsonb end) a(v)
where s.key='gifts' and v ~ '^[0-9]{1,15}$'
on conflict (tg_id) do nothing;

-- Сохранить подтверждение, продлить подписку и поставить подарок в очередь одной транзакцией.
create or replace function public.fracs_confirm_manual_paid_grant(p_request_id text, p_user_id uuid, p_days integer, p_plan_id text, p_gift boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare u public.users; added text;
begin
  if coalesce(length(p_request_id),0)=0 or p_days < 1 or p_days > 3650 or coalesce(length(p_plan_id),0)=0 then raise exception 'invalid request'; end if;
  select * into u from public.users where id=p_user_id for update;
  if not found then raise exception 'user not found'; end if;
  insert into public.fracs_manual_paid_grants(request_id,user_id,plan_id,days)
  values(p_request_id,p_user_id,p_plan_id,p_days) on conflict do nothing returning request_id into added;
  if added is null then return jsonb_build_object('user',to_jsonb(u),'created',false); end if;
  update public.users set subscription_until=greatest(coalesce(subscription_until,now()),now()) + make_interval(days=>p_days), plan_id=p_plan_id
    where id=p_user_id returning * into u;
  if p_gift and u.tg_id is not null then
    insert into public.fracs_gift_delivery(tg_id,user_id,name) values(u.tg_id,u.id,coalesce(u.first_name,'')) on conflict(tg_id) do nothing;
  end if;
  return jsonb_build_object('user',to_jsonb(u),'created',true);
end $$;
revoke all on function public.fracs_confirm_manual_paid_grant(text,uuid,integer,text,boolean) from public,anon,authenticated;
grant execute on function public.fracs_confirm_manual_paid_grant(text,uuid,integer,text,boolean) to service_role;
-- Старую очередь переносим для ручной проверки, не отправляя повторно автоматически.
insert into public.fracs_gift_delivery(tg_id,name,status,last_error)
select distinct (x->>'tgId')::bigint,coalesce(x->>'name',''),'uncertain', 'Очередь старой версии: проверить вручную до повторной отправки'
from public.app_settings s
cross join lateral jsonb_array_elements(case when jsonb_typeof(s.value->'pending')='array' then s.value->'pending' else '[]'::jsonb end) x
where s.key='gifts' and x->>'tgId' ~ '^[0-9]{1,15}$'
on conflict(tg_id) do nothing;
