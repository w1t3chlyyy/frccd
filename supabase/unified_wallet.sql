create or replace function public.fracs_wallet_change(
 p_user uuid, p_delta bigint, p_kind text, p_title text, p_ref text, p_idem text
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare
 k text := 'wallet:' || p_user::text;
 w jsonb;
 tx jsonb;
 previous jsonb;
 balance bigint;
 history jsonb;
begin
 if p_user is null or p_delta is null or p_delta=0 then raise exception 'invalid amount'; end if;
 insert into app_settings(key,value) values(k,'{}') on conflict(key) do nothing;
 select value into w from app_settings where key=k for update;
 balance:=coalesce((w->>'balanceKopecks')::bigint,0);
 if p_idem is not null then
   perform pg_advisory_xact_lock(hashtextextended(p_idem,0));
   select value into previous from app_settings where key='wallet-idem:'||p_idem;
   if found then
     if previous->>'userId' is distinct from p_user::text or (previous->>'amt')::bigint is distinct from p_delta then
       raise exception 'request_mismatch';
     end if;
     return jsonb_build_object('wallet',w,'applied',false,'tx',null);
   end if;
 end if;
 if balance+p_delta<0 then return null; end if;
 tx:=jsonb_strip_nulls(jsonb_build_object('id',gen_random_uuid(),'amountKopecks',p_delta,
   'kind',p_kind,'title',left(p_title,140),'createdAt',now(),'refId',p_ref));
 select jsonb_agg(item order by n) into history
 from jsonb_array_elements(jsonb_build_array(tx)||coalesce(w->'transactions','[]')) with ordinality as a(item,n) where n<=100;
 w:=w||jsonb_build_object('balanceKopecks',balance+p_delta,'transactions',history,
   'totalSpentKopecks',coalesce((w->>'totalSpentKopecks')::bigint,0)+greatest(-p_delta,0),
   'totalDepositedKopecks',coalesce((w->>'totalDepositedKopecks')::bigint,0)+case when p_kind='topup' then p_delta else 0 end,
   'totalReferralEarnedKopecks',coalesce((w->>'totalReferralEarnedKopecks')::bigint,0)+case when p_kind='referral_bonus' then p_delta else 0 end);
 update app_settings set value=w,updated_at=now() where key=k;
 if p_idem is not null then
   insert into app_settings(key,value) values('wallet-idem:'||p_idem,jsonb_build_object('userId',p_user,'amt',p_delta,'kind',p_kind,'at',now()));
 end if;
 return jsonb_build_object('wallet',w,'applied',true,'tx',tx);
end $$;
revoke all on function public.fracs_wallet_change(uuid,bigint,text,text,text,text) from public,anon,authenticated;
grant execute on function public.fracs_wallet_change(uuid,bigint,text,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.fracs_market_activate_payment(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare payment public.payments; result_balance bigint; inserted uuid; expected_rub bigint;
begin
  select * into payment from public.payments where id=p_payment_id for update;
  if not found or payment.plan_id !~ '^market_topup_([1-9][0-9]{0,5}|1000000)$' then raise exception 'invalid payment'; end if;
  expected_rub := substring(payment.plan_id from 14)::bigint;
  if payment.amount_rub <> expected_rub then raise exception 'payment amount mismatch'; end if;
  if payment.status='succeeded' then
    if not exists(select 1 from public.market_ledger where request_id=payment.id and user_id=payment.user_id and amount_kopecks=payment.amount_rub*100 and kind='payment_credit') then raise exception 'missing credit'; end if;
    select (value->>'balanceKopecks')::bigint into result_balance from public.app_settings where key='wallet:'||payment.user_id::text;
    return jsonb_build_object('balance_kopecks',result_balance,'credited',false);
  end if;
  if payment.status<>'pending' then raise exception 'payment not pending'; end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind)
    values(payment.id,payment.user_id,payment.amount_rub*100,'payment_credit')
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is null then raise exception 'duplicate payment request'; end if;
  result_balance := (public.fracs_wallet_change(payment.user_id,payment.amount_rub*100,'topup','Пополнение общего баланса',p_payment_id::text,null)->'wallet'->>'balanceKopecks')::bigint;
  update public.payments set status='succeeded',paid_at=now() where id=payment.id;
  return jsonb_build_object('balance_kopecks',result_balance,'credited',true);
end $function$
;

CREATE OR REPLACE FUNCTION public.fracs_market_admin_credit(p_user_id uuid, p_amount_kopecks bigint, p_request_id uuid, p_actor_tg_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare inserted uuid; previous public.market_ledger; result_balance bigint;
begin
  if p_user_id is null or p_request_id is null or p_actor_tg_id is null or p_actor_tg_id <= 0
     or p_amount_kopecks is null or p_amount_kopecks < 100 or p_amount_kopecks > 100000000 then
    raise exception 'invalid credit request';
  end if;
  if not exists(select 1 from public.users where id=p_user_id) then raise exception 'unknown user'; end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind,actor_tg_id)
    values(p_request_id,p_user_id,p_amount_kopecks,'admin_credit',p_actor_tg_id)
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is null then
    select * into previous from public.market_ledger where request_id=p_request_id;
    if previous.user_id<>p_user_id or previous.amount_kopecks<>p_amount_kopecks
       or previous.kind<>'admin_credit' or previous.actor_tg_id<>p_actor_tg_id then
      raise exception 'credit request mismatch';
    end if;
    select (value->>'balanceKopecks')::bigint into result_balance from public.app_settings where key='wallet:'||p_user_id::text;
    if result_balance is null then raise exception 'missing wallet'; end if;
    return jsonb_build_object('balance_kopecks',result_balance,'credited',false);
  end if;
  result_balance := (public.fracs_wallet_change(p_user_id,p_amount_kopecks,'topup','Пополнение общего баланса',p_request_id::text,null)->'wallet'->>'balanceKopecks')::bigint;
  return jsonb_build_object('balance_kopecks',result_balance,'credited',true);
end $function$
;

CREATE OR REPLACE FUNCTION public.fracs_market_manual_approve(p_request_id uuid, p_actor_tg_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare request public.market_manual_topups; result_balance bigint; inserted uuid;
begin
  if p_request_id is null or p_actor_tg_id is null or p_actor_tg_id<=0 then raise exception 'invalid approval'; end if;
  select * into request from public.market_manual_topups where id=p_request_id for update;
  if not found then raise exception 'unknown request'; end if;
  if request.status='credited' then
    select (value->>'balanceKopecks')::bigint into result_balance from public.app_settings where key='wallet:'||request.user_id::text;
    if result_balance is null then raise exception 'missing wallet'; end if;
    return jsonb_build_object('balance_kopecks',result_balance,'credited',false);
  end if;
  if request.status<>'pending' then raise exception 'request not pending'; end if;
  insert into public.market_ledger(request_id,user_id,amount_kopecks,kind,actor_tg_id)
    values(request.id,request.user_id,request.amount_kopecks,'payment_credit',p_actor_tg_id)
    on conflict(request_id) do nothing returning id into inserted;
  if inserted is null then raise exception 'duplicate request id'; end if;
  result_balance := (public.fracs_wallet_change(request.user_id,request.amount_kopecks,'topup','Пополнение общего баланса',p_request_id::text,null)->'wallet'->>'balanceKopecks')::bigint;
  update public.market_manual_topups set status='credited',reviewed_at=now(),reviewed_by_tg_id=p_actor_tg_id where id=request.id;
  return jsonb_build_object('balance_kopecks',result_balance,'credited',true);
end $function$
;

CREATE OR REPLACE FUNCTION public.traffic_pay(p_user uuid, p_request uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare o traffic_orders; cost bigint;
begin
 select * into o from traffic_orders where user_id=p_user and request_id=p_request for update;
 if not found then return false; end if;
 if o.status<>'unpaid' then return o.status<>'rejected'; end if;
 cost:=o.total_rub::bigint*100;
 if public.fracs_wallet_change(p_user,-cost,'purchase_traffic','Трафик: '||o.title,o.id::text,null) is null then return false; end if;
 update traffic_orders set status='review',paid_kopecks=cost where id=o.id;
 return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.traffic_set_status(p_id uuid, p_status text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare o traffic_orders;
begin
 select * into o from traffic_orders where id=p_id for update;
 if not found or not ((o.status='review' and p_status in ('active','rejected')) or (o.status='active' and p_status in ('done','rejected'))) then return false; end if;
 if p_status='rejected' and o.paid_kopecks>0 then
  perform public.fracs_wallet_change(o.user_id,o.paid_kopecks,'refund','Возврат за трафик: '||o.title,o.id::text,null);
 end if;
 update traffic_orders set status=p_status where id=o.id;
 return true;
end $function$
;

do $$
declare old_wallet record;
begin
 if exists(select 1 from public.market_usage_reservations where status='reserved') then raise exception 'pending API reservations'; end if;
 for old_wallet in select user_id,balance_kopecks from public.market_wallets where balance_kopecks>0 for update loop
   perform public.fracs_wallet_change(old_wallet.user_id,old_wallet.balance_kopecks,'admin_adjust','Перенос остатка API на общий баланс',null,null);
   update public.market_wallets set balance_kopecks=0,updated_at=now() where user_id=old_wallet.user_id;
 end loop;
end $$;

