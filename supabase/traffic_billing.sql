-- выполнить после traffic_orders.sql и market_wallet.sql
alter table public.traffic_orders add column if not exists status text not null default 'review'
 check(status in ('unpaid','review','active','done','rejected'));
alter table public.traffic_orders add column if not exists paid_kopecks bigint not null default 0;
alter table public.traffic_orders alter column status set default 'unpaid';
create table if not exists public.traffic_drafts(user_id uuid primary key references public.users(id),data jsonb not null);
alter table public.traffic_drafts enable row level security;
revoke all on public.traffic_drafts from public,anon,authenticated;
grant select,insert,update on public.traffic_drafts to service_role;
grant update(status,paid_kopecks) on public.traffic_orders to service_role;

create or replace function public.traffic_pay(p_user uuid,p_request uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
declare o traffic_orders; cost bigint;
begin
 select * into o from traffic_orders where user_id=p_user and request_id=p_request for update;
 if not found then return false; end if;
 if o.status<>'unpaid' then return o.status<>'rejected'; end if;
 cost:=o.total_rub::bigint*100;
 update market_wallets set balance_kopecks=balance_kopecks-cost,updated_at=now() where user_id=p_user and balance_kopecks>=cost;
 if not found then return false; end if;
 update traffic_orders set status='review',paid_kopecks=cost where id=o.id;
 return true;
end $$;

create or replace function public.traffic_set_status(p_id uuid,p_status text)
returns boolean language plpgsql security invoker set search_path=public as $$
declare o traffic_orders;
begin
 select * into o from traffic_orders where id=p_id for update;
 if not found or not ((o.status='review' and p_status in ('active','rejected')) or (o.status='active' and p_status in ('done','rejected'))) then return false; end if;
 if p_status='rejected' and o.paid_kopecks>0 then
  update market_wallets set balance_kopecks=balance_kopecks+o.paid_kopecks,updated_at=now() where user_id=o.user_id;
 end if;
 update traffic_orders set status=p_status where id=o.id;
 return true;
end $$;
revoke all on function public.traffic_pay(uuid,uuid),public.traffic_set_status(uuid,text) from public,anon,authenticated;
grant execute on function public.traffic_pay(uuid,uuid),public.traffic_set_status(uuid,text) to service_role;
