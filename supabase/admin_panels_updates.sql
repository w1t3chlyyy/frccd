-- Safe service-only admin RPCs for manual API top-up declines and closing
-- reviewed payment discrepancies. Never grant execute to anon/authenticated.

create or replace function public.fracs_market_manual_decline(p_request_id uuid, p_actor_tg_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare request public.market_manual_topups;
begin
  if p_request_id is null or p_actor_tg_id is null or p_actor_tg_id <= 0 then
    raise exception 'invalid decline';
  end if;
  select * into request from public.market_manual_topups where id = p_request_id for update;
  if not found then
    raise exception 'unknown request';
  end if;
  if request.status = 'declined' then
    return jsonb_build_object('declined', false, 'status', 'declined');
  end if;
  if request.status <> 'pending' then
    raise exception 'request not pending';
  end if;
  update public.market_manual_topups
    set status = 'declined', reviewed_at = now(), reviewed_by_tg_id = p_actor_tg_id
    where id = request.id;
  return jsonb_build_object('declined', true, 'status', 'declined');
end $$;

revoke all on function public.fracs_market_manual_decline(uuid, bigint) from public, anon, authenticated;
grant execute on function public.fracs_market_manual_decline(uuid, bigint) to service_role;

create or replace function public.fracs_market_review_resolve(p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rev public.market_payment_reviews;
begin
  if p_payment_id is null then
    raise exception 'invalid payment id';
  end if;
  select * into rev from public.market_payment_reviews where payment_id = p_payment_id for update;
  if not found then
    raise exception 'unknown review';
  end if;
  if rev.resolved_at is not null then
    return jsonb_build_object('resolved', false);
  end if;
  update public.market_payment_reviews
    set resolved_at = now()
    where payment_id = p_payment_id;
  return jsonb_build_object('resolved', true);
end $$;

revoke all on function public.fracs_market_review_resolve(uuid) from public, anon, authenticated;
grant execute on function public.fracs_market_review_resolve(uuid) to service_role;
