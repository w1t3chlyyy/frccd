-- The content is served through a sandboxed Cloudflare Worker for 7 days.
create table if not exists public.published_sites (
  slug text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  html text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.published_sites enable row level security;
revoke all on public.published_sites from anon, authenticated;
create index if not exists published_sites_expiry on public.published_sites(expires_at);
create or replace function public.publish_fracs_site(p_slug text,p_user uuid,p_html text)
returns timestamptz language plpgsql security definer set search_path=public as $$
declare expiration timestamptz;
begin
 insert into public.published_sites(slug,user_id,html,created_at,expires_at)
 values(p_slug,p_user,p_html,now(),now()+interval '7 days')
 on conflict(slug) do update set user_id=excluded.user_id,html=excluded.html,created_at=excluded.created_at,expires_at=excluded.expires_at
 where published_sites.expires_at<=now()
 returning expires_at into expiration;
 return expiration;
end $$;
revoke all on function public.publish_fracs_site(text,uuid,text) from public,anon,authenticated;
grant execute on function public.publish_fracs_site(text,uuid,text) to service_role;
