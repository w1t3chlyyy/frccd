-- Local draft. Apply after queued_subscription_rewards.sql in an isolated environment.
create table if not exists public.fracs_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description)<=2000),
  url text,
  reward_plan text not null,
  reward_days integer not null check (reward_days between 1 and 3650),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.fracs_task_submissions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.fracs_tasks(id),
  user_id uuid not null references public.users(id),
  caption text not null check (char_length(caption) between 1 and 1000),
  screenshot_path text not null,
  reward_plan text not null,
  reward_days integer not null check (reward_days between 1 and 3650),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  rejection_reason text,
  notify_status text not null default 'pending' check (notify_status in ('pending','sent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(task_id,user_id)
);
alter table public.fracs_tasks enable row level security;
alter table public.fracs_task_submissions enable row level security;
revoke all on public.fracs_tasks,public.fracs_task_submissions from public,anon,authenticated;
grant select,insert,update,delete on public.fracs_tasks,public.fracs_task_submissions to service_role;

-- Screenshots are private; only the server service role may access them.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('fracs-task-screenshots','fracs-task-screenshots',false,2097152,array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create or replace function public.fracs_submit_task(p_task_id uuid,p_user_id uuid,p_caption text,p_path text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare t public.fracs_tasks; submission public.fracs_task_submissions;
begin
  if char_length(trim(coalesce(p_caption,''))) not between 1 and 1000 or char_length(coalesce(p_path,'')) not between 1 and 300 then raise exception 'invalid submission'; end if;
  select * into t from public.fracs_tasks where id=p_task_id and active=true for share;
  if not found then raise exception 'task unavailable'; end if;
  insert into public.fracs_task_submissions(task_id,user_id,caption,screenshot_path,reward_plan,reward_days)
  values(p_task_id,p_user_id,p_caption,p_path,t.reward_plan,t.reward_days)
  on conflict (task_id,user_id) do update set id=gen_random_uuid(),created_at=now(),caption=excluded.caption,screenshot_path=excluded.screenshot_path,status='pending',rejection_reason=null,notify_status='pending',reward_plan=excluded.reward_plan,reward_days=excluded.reward_days,updated_at=now()
  where fracs_task_submissions.status='rejected'
  returning * into submission;
  if submission.id is null then raise exception 'already submitted'; end if;
  return to_jsonb(submission);
end $$;

create or replace function public.fracs_review_task(p_submission_id uuid,p_approve boolean,p_reason text default null)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare sub public.fracs_task_submissions; t public.fracs_tasks; u jsonb;
begin
  select * into sub from public.fracs_task_submissions where id=p_submission_id for update;
  if not found then raise exception 'submission not found'; end if;
  if sub.status <> 'pending' then return jsonb_build_object('changed',false,'submission',to_jsonb(sub)); end if;
  if not p_approve and char_length(trim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'rejection reason required'; end if;
  if p_approve then
    u := public.fracs_award_subscription_reward(sub.user_id,'task:'||sub.id::text,sub.reward_plan,sub.reward_days);
  end if;
  update public.fracs_task_submissions set status=case when p_approve then 'approved' else 'rejected' end,
    rejection_reason=case when p_approve then null else trim(p_reason) end,updated_at=now()
    where id=sub.id returning * into sub;
  return jsonb_build_object('changed',true,'submission',to_jsonb(sub),'user',u);
end $$;
revoke all on function public.fracs_submit_task(uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.fracs_review_task(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.fracs_submit_task(uuid,uuid,text,text) to service_role;
grant execute on function public.fracs_review_task(uuid,boolean,text) to service_role;

-- AI drafts are never published until the administrator explicitly confirms.
create table if not exists public.fracs_task_drafts (
  id uuid primary key default gen_random_uuid(),
  title text not null check(char_length(title) between 1 and 160),
  description text not null default '' check(char_length(description)<=2000),
  url text,
  reward_plan text not null,
  reward_days integer not null check(reward_days between 1 and 3650),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
alter table public.fracs_task_drafts enable row level security;
revoke all on public.fracs_task_drafts from public,anon,authenticated;
grant select,insert,update on public.fracs_task_drafts to service_role;
create or replace function public.fracs_confirm_task_draft(p_id uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare d public.fracs_task_drafts; task public.fracs_tasks;
begin
  select * into d from public.fracs_task_drafts where id=p_id for update;
  if not found then raise exception 'draft not found'; end if;
  if d.confirmed_at is null and d.created_at < now()-interval '1 day' then raise exception 'draft expired'; end if;
  insert into public.fracs_tasks(id,title,description,url,reward_plan,reward_days)
  values(d.id,d.title,d.description,d.url,d.reward_plan,d.reward_days)
  on conflict(id) do nothing;
  update public.fracs_task_drafts set confirmed_at=coalesce(confirmed_at,now()) where id=d.id;
  select * into task from public.fracs_tasks where id=d.id;
  return to_jsonb(task);
end $$;
revoke all on function public.fracs_confirm_task_draft(uuid) from public,anon,authenticated;
grant execute on function public.fracs_confirm_task_draft(uuid) to service_role;
