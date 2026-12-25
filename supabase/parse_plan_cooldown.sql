-- Apply BEFORE deploying the corresponding server code. Existing clients use
-- the same two-argument RPC, so no API signature changes are required.
-- A user's actual current plan is read server-side, never from the caller.
create or replace function public.fracs_claim_parse_slot(p_user_id uuid,p_run_id uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
declare
  user_plan text;
  cooldown interval;
  previous_deadline timestamptz;
  previous_count integer;
  previous_started timestamptz;
  deadline timestamptz;
  key_value text;
begin
  if p_user_id is null or p_run_id is null then raise exception 'invalid parse reservation'; end if;
  select plan_id into user_plan from public.users where id=p_user_id;
  if not found then raise exception 'user not found'; end if;
  cooldown := case user_plan when 'business' then interval '0 hours' when 'ultra' then interval '1 hour' when 'pro' then interval '3 hours' else interval '6 hours' end;
  key_value := 'maps-cooldown:'||p_user_id::text;

  -- Serialize reservations and finish operations on the same legacy rate limit.
  insert into public.rate_limits(key,n,reset_at) values(key_value,0,now()) on conflict(key) do nothing;
  select n,reset_at into previous_count,previous_deadline from public.rate_limits where key=key_value for update;
  select created_at into previous_started from public.fracs_parse_slots
    where user_id=p_user_id and (previous_count=0 or expires_at=previous_deadline);
  -- Cleanup may remove an expired rate row; retain the last slot's start time.
  -- Legacy rows without a slot were always created for six hours.
  if cooldown > interval '0 hours' and (previous_count >= 1 or previous_started is not null)
     and coalesce(previous_started, previous_deadline-interval '6 hours') + cooldown > now() then
    return false;
  end if;

  deadline := now()+cooldown;
  update public.rate_limits set n=1,reset_at=deadline where key=key_value;
  insert into public.fracs_parse_slots(user_id,run_id,state,expires_at,created_at)
    values(p_user_id,p_run_id,'running',deadline,now())
    on conflict(user_id) do update set run_id=excluded.run_id,state='running',expires_at=excluded.expires_at,created_at=excluded.created_at;
  return true;
end $$;
revoke all on function public.fracs_claim_parse_slot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.fracs_claim_parse_slot(uuid,uuid) to service_role;
