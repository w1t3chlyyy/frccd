-- One independent demo per account. Apply with the Supabase SQL editor.
create table if not exists public.cabinet_demo_usage (
  user_id uuid primary key references public.users(id) on delete cascade,
  run_id uuid not null,
  state text not null check (state in ('running','completed')),
  reserved_until timestamptz not null,
  ticket text,
  result jsonb,
  updated_at timestamptz not null default now()
);
alter table public.cabinet_demo_usage enable row level security;
revoke all on public.cabinet_demo_usage from anon, authenticated;
grant select, insert, update, delete on public.cabinet_demo_usage to service_role;
create or replace function public.reserve_cabinet_demo(p_user uuid, p_run uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.cabinet_demo_usage(user_id,run_id,state,reserved_until)
  values (p_user,p_run,'running',now()+interval '30 minutes')
  on conflict (user_id) do update set run_id=excluded.run_id, state='running',
    reserved_until=excluded.reserved_until, ticket=null, result=null, updated_at=now()
  where cabinet_demo_usage.state='running' and cabinet_demo_usage.ticket is null and cabinet_demo_usage.reserved_until < now();
  get diagnostics n = row_count;
  return n=1;
end $$;
revoke all on function public.reserve_cabinet_demo(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reserve_cabinet_demo(uuid,uuid) to service_role;
