-- Local draft: install only after review in an isolated environment.
create table if not exists public.fracs_broadcasts (
  id uuid primary key,
  message text not null check (char_length(message) between 1 and 4000),
  created_at timestamptz not null default now()
);
create table if not exists public.fracs_broadcast_recipients (
  broadcast_id uuid not null references public.fracs_broadcasts(id),
  tg_id bigint not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','uncertain')),
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (broadcast_id,tg_id)
);
create index if not exists fracs_broadcast_pending on public.fracs_broadcast_recipients(broadcast_id,tg_id) where status='pending';
alter table public.fracs_broadcasts enable row level security;
alter table public.fracs_broadcast_recipients enable row level security;
revoke all on public.fracs_broadcasts,public.fracs_broadcast_recipients from public,anon,authenticated;
grant select,insert,update on public.fracs_broadcasts,public.fracs_broadcast_recipients to service_role;

create or replace function public.fracs_broadcast_create(p_id uuid,p_message text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare added uuid; existing text; total integer;
begin
  if p_id is null or char_length(trim(coalesce(p_message,''))) not between 1 and 4000 then raise exception 'invalid broadcast'; end if;
  insert into public.fracs_broadcasts(id,message) values(p_id,p_message) on conflict(id) do nothing returning id into added;
  if added is null then
    select message into existing from public.fracs_broadcasts where id=p_id;
    if existing is distinct from p_message then raise exception 'broadcast id reused'; end if;
  else
    insert into public.fracs_broadcast_recipients(broadcast_id,tg_id)
    select p_id,tg_id from public.users where tg_id is not null group by tg_id;
  end if;
  select count(*) into total from public.fracs_broadcast_recipients where broadcast_id=p_id;
  return jsonb_build_object('id',p_id,'total',total);
end $$;

create or replace function public.fracs_broadcast_claim_next()
returns jsonb language plpgsql security invoker set search_path=public as $$
declare r public.fracs_broadcast_recipients; msg text;
begin
  select * into r from public.fracs_broadcast_recipients where status='pending' order by broadcast_id,tg_id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.fracs_broadcast_recipients set status='sending',updated_at=now() where broadcast_id=r.broadcast_id and tg_id=r.tg_id;
  select message into msg from public.fracs_broadcasts where id=r.broadcast_id;
  return jsonb_build_object('broadcastId',r.broadcast_id,'tgId',r.tg_id,'message',msg);
end $$;
revoke all on function public.fracs_broadcast_create(uuid,text) from public,anon,authenticated;
revoke all on function public.fracs_broadcast_claim_next() from public,anon,authenticated;
grant execute on function public.fracs_broadcast_create(uuid,text) to service_role;
grant execute on function public.fracs_broadcast_claim_next() to service_role;
