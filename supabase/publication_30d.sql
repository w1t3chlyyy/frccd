-- Draft: apply only after deployment configuration and billing have been verified.
-- One successful, verified payment creates one durable credit. Payment webhook and
-- entitlement creation happen in the same transaction and are safe to retry.
create table if not exists public.publication_credits (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references public.payments(id),
  user_id uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  site_slug text
);
create index if not exists publication_credits_available on public.publication_credits(user_id, created_at, id) where consumed_at is null;
alter table public.publication_credits enable row level security;
revoke all on public.publication_credits from public, anon, authenticated;
grant select,insert,update on public.publication_credits to service_role;

create or replace function public.fracs_activate_publication_payment(p_payment_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare payment public.payments;
begin
  select * into payment from public.payments where id = p_payment_id for update;
  if not found or payment.plan_id <> 'publication_30d' or payment.amount_rub <> 300 then
    raise exception 'invalid publication payment';
  end if;
  if payment.status = 'succeeded' then
    return exists(select 1 from public.publication_credits where payment_id=payment.id and user_id=payment.user_id);
  end if;
  if payment.status <> 'pending' then raise exception 'payment not pending'; end if;
  insert into public.publication_credits(payment_id, user_id) values(payment.id, payment.user_id);
  update public.payments set status='succeeded', paid_at=now() where id=payment.id;
  return true;
end $$;

-- Atomically check Ultra or lock a paid credit, reserve the hostname, and consume
-- the credit only after a site was successfully stored. No charge on conflicts.
create or replace function public.fracs_publish_site_30d(p_user_id uuid,p_slug text,p_html text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare user_record public.users; credit_id uuid; expiration timestamptz; free_ultra boolean;
begin
  if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$' or p_slug = any(array['www','api','app','admin','mail','smtp','imap','pop','ftp','cdn','static','assets','support','help','ns1','ns2','autodiscover','webmail']) then
    raise exception 'invalid slug';
  end if;
  if p_html is null or p_html !~* '<html[[:space:]>]' or octet_length(p_html) > 1200000 then raise exception 'invalid html'; end if;
  select * into user_record from public.users where id=p_user_id for update;
  if not found then raise exception 'unknown user'; end if;
  free_ultra := user_record.plan_id='ultra' and user_record.subscription_until>now();
  if not coalesce(free_ultra,false) then
    select id into credit_id from public.publication_credits
      where user_id=p_user_id and consumed_at is null order by created_at,id for update skip locked limit 1;
    if credit_id is null then return jsonb_build_object('status','payment_required'); end if;
  end if;
  insert into public.published_sites(slug,user_id,html,created_at,expires_at)
    values(p_slug,p_user_id,p_html,now(),now()+interval '30 days')
    on conflict(slug) do update set user_id=excluded.user_id,html=excluded.html,created_at=excluded.created_at,expires_at=excluded.expires_at
    where published_sites.expires_at<=now()
    returning expires_at into expiration;
  if expiration is null then return jsonb_build_object('status','slug_taken'); end if;
  if credit_id is not null then update public.publication_credits set consumed_at=now(),site_slug=p_slug where id=credit_id; end if;
  return jsonb_build_object('status','published','expires_at',expiration);
end $$;
revoke all on function public.fracs_activate_publication_payment(uuid) from public,anon,authenticated;
revoke all on function public.fracs_publish_site_30d(uuid,text,text) from public,anon,authenticated;
grant execute on function public.fracs_activate_publication_payment(uuid) to service_role;
grant execute on function public.fracs_publish_site_30d(uuid,text,text) to service_role;
