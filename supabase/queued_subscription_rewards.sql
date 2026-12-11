-- Apply on an isolated database before deploying code that uses these functions.
-- One source creates at most one reward; a reward never replaces an active plan.
create table if not exists public.fracs_subscription_rewards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id),
  source_key text not null unique,
  plan_id text not null,
  days integer not null check (days between 1 and 3650),
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  ends_at timestamptz
);
create index if not exists fracs_rewards_pending_idx on public.fracs_subscription_rewards(user_id,created_at,id) where activated_at is null;
alter table public.fracs_subscription_rewards enable row level security;
revoke all on public.fracs_subscription_rewards from public,anon,authenticated;
grant select,insert,update on public.fracs_subscription_rewards to service_role;

create or replace function public.fracs_process_subscription_rewards(p_user_id uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare u public.users; reward public.fracs_subscription_rewards; starts timestamptz; ends timestamptz;
begin
  select * into u from public.users where id=p_user_id for update;
  if not found then return null; end if;
  loop
    exit when u.subscription_until is not null and u.subscription_until > now();
    select * into reward from public.fracs_subscription_rewards
      where user_id=u.id and activated_at is null order by created_at,id limit 1 for update;
    exit when not found;
    starts := greatest(coalesce(u.subscription_until,reward.created_at),reward.created_at);
    ends := starts + make_interval(days => reward.days);
    update public.fracs_subscription_rewards set activated_at=starts,ends_at=ends where id=reward.id;
    update public.users set subscription_until=ends,plan_id=reward.plan_id where id=u.id returning * into u;
  end loop;
  return to_jsonb(u);
end $$;

create or replace function public.fracs_award_subscription_reward(p_user_id uuid,p_source_key text,p_plan_id text,p_days integer)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare u public.users; inserted_id uuid; previous public.fracs_subscription_rewards;
begin
  if coalesce(length(p_source_key),0) not between 1 and 200 or coalesce(length(p_plan_id),0) not between 1 and 100 or p_days is null or p_days not between 1 and 3650 then raise exception 'invalid reward'; end if;
  select * into u from public.users where id=p_user_id for update;
  if not found then raise exception 'user not found'; end if;
  insert into public.fracs_subscription_rewards(user_id,source_key,plan_id,days)
  values(p_user_id,p_source_key,p_plan_id,p_days) on conflict(source_key) do nothing returning id into inserted_id;
  if inserted_id is null then
    select * into previous from public.fracs_subscription_rewards where source_key=p_source_key;
    if previous.user_id <> p_user_id or previous.plan_id <> p_plan_id or previous.days <> p_days then raise exception 'reward source mismatch'; end if;
  end if;
  return public.fracs_process_subscription_rewards(p_user_id);
end $$;
revoke all on function public.fracs_process_subscription_rewards(uuid) from public,anon,authenticated;
revoke all on function public.fracs_award_subscription_reward(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.fracs_process_subscription_rewards(uuid) to service_role;
grant execute on function public.fracs_award_subscription_reward(uuid,text,text,integer) to service_role;

-- A roulette reward and its visible history must commit together.
create or replace function public.fracs_award_roulette_tariff(p_user_id uuid,p_prize jsonb,p_plan_id text,p_days integer)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare u jsonb; prize_id text; setting_key text;
begin
  prize_id := p_prize->>'id';
  if prize_id is null or prize_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or p_prize->>'kind' <> 'tariff' or (p_prize->>'days')::integer is distinct from p_days then raise exception 'invalid roulette prize'; end if;
  setting_key := 'roulette:'||p_user_id::text;
  u := public.fracs_award_subscription_reward(p_user_id,'roulette:'||prize_id,p_plan_id,p_days);
  insert into public.app_settings(key,value,updated_at)
  values(setting_key,jsonb_build_object('prizes',jsonb_build_array(p_prize)),now())
  on conflict(key) do update set value=jsonb_set(coalesce(app_settings.value,'{}'::jsonb),'{prizes}',
    (select coalesce(jsonb_agg(z.elem order by z.ord),'[]'::jsonb)
     from (select elem,ord from jsonb_array_elements(jsonb_build_array(p_prize) ||
       case when jsonb_typeof(app_settings.value->'prizes')='array' then app_settings.value->'prizes' else '[]'::jsonb end)
       with ordinality as entries(elem,ord) where ord=1 or elem->>'id' is distinct from prize_id order by ord limit 30) z),true), updated_at=now();
  return u;
end $$;
revoke all on function public.fracs_award_roulette_tariff(uuid,jsonb,text,integer) from public,anon,authenticated;
grant execute on function public.fracs_award_roulette_tariff(uuid,jsonb,text,integer) to service_role;
