-- Static multi-page publication: files are validated before this RPC is called.
alter table public.published_sites add column if not exists files jsonb not null default '[]'::jsonb;
create table if not exists public.publication_credits (
  id uuid primary key default gen_random_uuid(), payment_id uuid not null unique references public.payments(id),
  user_id uuid not null references public.users(id), created_at timestamptz not null default now(), consumed_at timestamptz, site_slug text
);
-- A direct wallet debit uses the order UUID as the credit id. Provider payments
-- still use the unique payments FK, and only service_role can create credits.
alter table public.publication_credits alter column payment_id drop not null;
create index if not exists publication_credits_available on public.publication_credits(user_id, created_at, id) where consumed_at is null;
alter table public.publication_credits enable row level security;
revoke all on public.publication_credits from public, anon, authenticated;
grant select,insert,update,delete on public.publication_credits to service_role;

create or replace function public.fracs_publish_site_30d(p_user_id uuid,p_slug text,p_html text,p_files jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare user_record public.users; credit_id uuid; expiration timestamptz; free_ultra boolean;
begin
  if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$' or p_slug = any(array['www','api','app','admin','mail','smtp','imap','pop','ftp','cdn','static','assets','support','help','ns1','ns2','autodiscover','webmail']) then raise exception 'invalid slug'; end if;
  if p_html is null or p_html !~* '<(html|body|main)[[:space:]>]' or octet_length(p_html) > 2097152 then raise exception 'invalid html'; end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) < 1 or jsonb_array_length(p_files) > 200 or octet_length(p_files::text) > 12000000 then raise exception 'invalid site files'; end if;
  if exists(select 1 from jsonb_array_elements(p_files) f where jsonb_typeof(f) <> 'object' or coalesce(f->>'path','') !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$' or (f->>'path') like '%..%' or coalesce(f->>'contentBase64','') = '') then raise exception 'invalid site file'; end if;
  select * into user_record from public.users where id=p_user_id for update;
  if not found then raise exception 'unknown user'; end if;
  free_ultra := user_record.plan_id in ('ultra','business') and user_record.subscription_until>now();
  if not coalesce(free_ultra,false) then
    select id into credit_id from public.publication_credits where user_id=p_user_id and consumed_at is null order by created_at,id for update skip locked limit 1;
    if credit_id is null then return jsonb_build_object('status','payment_required'); end if;
  end if;
  insert into public.published_sites(slug,user_id,html,files,created_at,expires_at)
    values(p_slug,p_user_id,p_html,p_files,now(),now()+interval '30 days')
    on conflict(slug) do update set user_id=excluded.user_id,html=excluded.html,files=excluded.files,created_at=excluded.created_at,expires_at=excluded.expires_at
    where published_sites.expires_at<=now()
    returning expires_at into expiration;
  if expiration is null then return jsonb_build_object('status','slug_taken'); end if;
  if credit_id is not null then update public.publication_credits set consumed_at=now(),site_slug=p_slug where id=credit_id; end if;
  return jsonb_build_object('status','published','expires_at',expiration);
end $$;
revoke all on function public.fracs_publish_site_30d(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.fracs_publish_site_30d(uuid,text,text,jsonb) to service_role;
