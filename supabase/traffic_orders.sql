create table if not exists public.traffic_orders (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users(id),
 request_id uuid not null, chat_id text not null, title text not null, settings jsonb not null,
 unit_rub integer not null check(unit_rub >= 15), total_rub integer not null check(total_rub >= unit_rub),
 created_at timestamptz not null default now(), unique(user_id,request_id)
);
alter table public.traffic_orders enable row level security;
revoke all on public.traffic_orders from public,anon,authenticated;
grant select,insert on public.traffic_orders to service_role;
alter table public.traffic_orders add column if not exists invite_link text unique;
create table if not exists public.traffic_participants(
 order_id uuid not null references public.traffic_orders(id),tg_id bigint not null,active boolean not null,event_id bigint not null,
 primary key(order_id,tg_id));
alter table public.traffic_participants enable row level security;
revoke all on public.traffic_participants from public,anon,authenticated;
grant select,insert,update on public.traffic_participants to service_role;
create or replace function public.traffic_membership(p_chat text,p_link text,p_member bigint,p_active boolean,p_event bigint)
returns void language plpgsql security invoker set search_path=public as $$
begin
 if p_active then
 insert into traffic_participants(order_id,tg_id,active,event_id)
 select id,p_member,true,p_event from traffic_orders where chat_id=p_chat and invite_link=p_link
 on conflict(order_id,tg_id) do update set active=true,event_id=excluded.event_id where traffic_participants.event_id<excluded.event_id;
 else
 update traffic_participants p set active=false,event_id=p_event from traffic_orders o where p.order_id=o.id and o.chat_id=p_chat and p.tg_id=p_member and p.event_id<p_event;
 end if;
end $$;
revoke all on function public.traffic_membership(text,text,bigint,boolean,bigint) from public,anon,authenticated;
grant execute on function public.traffic_membership(text,text,bigint,boolean,bigint) to service_role;
grant update(invite_link) on public.traffic_orders to service_role;
