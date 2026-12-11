-- Local migration draft. The shared legacy rate_limits row keeps old desktop clients,
-- production web, and the new version on one limit during a staged deployment.
create table if not exists public.fracs_parse_slots (
  user_id uuid primary key references public.users(id),
  run_id uuid not null,
  state text not null check (state in ('running','completed')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.fracs_parse_slots enable row level security;
revoke all on public.fracs_parse_slots from public,anon,authenticated;
grant select,insert,update,delete on public.fracs_parse_slots to service_role;

create or replace function public.fracs_claim_parse_slot(p_user_id uuid,p_run_id uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
declare deadline timestamptz; key_value text;
begin
  if p_user_id is null or p_run_id is null then raise exception 'invalid parse reservation'; end if;
  key_value := 'maps-cooldown:'||p_user_id::text;
  insert into public.rate_limits as r(key,n,reset_at)
    values(key_value,1,now()+interval '6 hours')
    on conflict(key) do update set n=1,reset_at=excluded.reset_at
    where r.reset_at<=now() or r.n<1
    returning reset_at into deadline;
  if deadline is null then return false; end if;
  insert into public.fracs_parse_slots(user_id,run_id,state,expires_at)
    values(p_user_id,p_run_id,'running',deadline)
    on conflict(user_id) do update set run_id=excluded.run_id,state='running',expires_at=excluded.expires_at,created_at=now();
  return true;
end $$;
create or replace function public.fracs_finish_parse_slot(p_user_id uuid,p_run_id uuid,p_success boolean)
returns boolean language plpgsql security invoker set search_path=public as $$
declare slot public.fracs_parse_slots; deadline timestamptz; key_value text;
begin
  if p_success is null then raise exception 'outcome required'; end if;
  key_value := 'maps-cooldown:'||p_user_id::text;
  -- Lock in the same order as claim: rate limit then slot.
  select reset_at into deadline from public.rate_limits where key=key_value for update;
  if not found then return false; end if;
  select * into slot from public.fracs_parse_slots where user_id=p_user_id for update;
  if not found or slot.run_id<>p_run_id or slot.state<>'running' or slot.expires_at<>deadline then return false; end if;
  if p_success then
    update public.fracs_parse_slots set state='completed' where user_id=p_user_id;
  else
    delete from public.rate_limits where key=key_value and reset_at=deadline;
    delete from public.fracs_parse_slots where user_id=p_user_id and run_id=p_run_id;
  end if;
  return true;
end $$;
revoke all on function public.fracs_claim_parse_slot(uuid,uuid) from public,anon,authenticated;
revoke all on function public.fracs_finish_parse_slot(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.fracs_claim_parse_slot(uuid,uuid) to service_role;
grant execute on function public.fracs_finish_parse_slot(uuid,uuid,boolean) to service_role;
