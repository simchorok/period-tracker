-- 웹 푸시 알림 (기획서 I). 구독·알림 설정·발송 기록 3개 테이블.
-- 모두 계정 삭제 시 연쇄 삭제. 비밀값(VAPID 개인키, cron 비밀값)은 Vault에 두고 이 파일엔 넣지 않는다.

-- 1) 구독: 한 사람이 기기 여러 대를 쓸 수 있다. endpoint는 브라우저 회사 푸시 서버 주소.
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  platform text check (platform in ('ios', 'android', 'desktop', 'other')),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count int not null default 0
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "push_subscriptions_delete_own" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));
-- 넣기는 아래 save_push_subscription으로만(같은 기기에서 계정을 바꿔도 안전하게 주인을 바꾼다)

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_platform text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'unauthorized'; end if;
  -- 실제 브라우저 푸시 서버 주소만 받는다(구글·애플·모질라·마이크로소프트)
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    raise exception 'invalid endpoint';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id <> uid;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, platform)
  values (uid, p_endpoint, p_p256dh, p_auth, p_platform)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, platform = excluded.platform, fail_count = 0;
end;
$$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- 2) 알림 설정
create table if not exists public.notification_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  evening_on boolean not null default true,
  evening_time text not null default '21:00' check (evening_time in ('20:30', '21:00', '22:00')),
  morning_on boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;
create policy "notification_prefs_select_own" on public.notification_prefs
  for select to authenticated using (user_id = (select auth.uid()));
create policy "notification_prefs_insert_own" on public.notification_prefs
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "notification_prefs_update_own" on public.notification_prefs
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 3) 발송 기록: 하루 상한·빈도 줄이기·지표(열람률)용. 90일 지나면 지운다(아래 cron).
create table if not exists public.push_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('evening', 'morning', 'test')),
  sent_at timestamptz not null default now(),
  ok boolean,
  opened_at timestamptz
);
create index if not exists push_log_user_sent_idx on public.push_log(user_id, sent_at desc);
alter table public.push_log enable row level security;
create policy "push_log_select_own" on public.push_log
  for select to authenticated using (user_id = (select auth.uid()));
create policy "push_log_update_own" on public.push_log
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- 앱은 '열어 봄' 시각만 고칠 수 있다
revoke update on public.push_log from authenticated;
grant update (opened_at) on public.push_log to authenticated;

-- 4) 발송 함수만 비밀값을 읽게 한다(service_role 전용)
create or replace function public.get_push_secrets()
 returns table (vapid_keys text, cron_secret text)
 language sql
 security definer
 set search_path to ''
as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_keys' limit 1),
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret' limit 1);
$$;
revoke all on function public.get_push_secrets() from public, anon, authenticated;
grant execute on function public.get_push_secrets() to service_role;
