-- 외부 캘린더 일정 가져오기 (기획서 K, 1단계: 아이폰 단축어)
-- 단축어가 매일 일정 목록을 calendar-ingest 함수로 보내면, 여행 같은 일정만 trip_events에 후보로 저장한다.
-- 여행이 아닌 일정은 저장하지 않는다. 계정 삭제 시 모두 연쇄 삭제.

-- 1) 연결 코드: 원문은 사용자에게 한 번만 보여 주고, 서버엔 SHA-256 해시만 둔다. 서버 전용(정책 없음).
create table if not exists public.calendar_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_sync_at timestamptz
);
alter table public.calendar_links enable row level security;

-- 2) 가져온 여행 일정
create table if not exists public.trip_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null check (source in ('apple', 'google')),
  ext_key text not null check (char_length(ext_key) = 64),           -- 제목+날짜의 해시(같은 일정 다시 묻지 않기용)
  title text check (char_length(title) <= 100),                       -- [아니요]를 누르면 지운다
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  status text not null default 'pending' check (status in ('pending', 'kept', 'dismissed')),
  overlap text not null default 'unknown' check (overlap in ('yes', 'maybe', 'no', 'unknown')), -- 앱이 예측으로 계산
  consult_by date,                                                     -- 상담 권장 마감일(앱 계산)
  notified text[] not null default '{}',                               -- 보낸 알림 종류: consult, pack
  created_at timestamptz not null default now(),
  unique (user_id, source, ext_key)
);
create index if not exists trip_events_user_start_idx on public.trip_events(user_id, start_date);
alter table public.trip_events enable row level security;
create policy "trip_events_select_own" on public.trip_events
  for select to authenticated using (user_id = (select auth.uid()));
-- 쓰기는 아래 함수와 서버 함수로만

-- 연결 코드 만들기(다시 만들면 옛 코드는 즉시 무효)
create or replace function public.create_calendar_link()
 returns text
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  uid uuid := auth.uid();
  tok text;
begin
  if uid is null then raise exception 'unauthorized'; end if;
  tok := 'dk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.calendar_links (user_id, token_hash)
  values (uid, encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
  on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now(), last_sync_at = null;
  return tok;
end;
$$;

-- 연결 상태 보기
create or replace function public.get_calendar_link()
 returns table (connected boolean, created_at timestamptz, last_sync_at timestamptz)
 language sql
 security definer
 set search_path to ''
as $$
  select true, l.created_at, l.last_sync_at from public.calendar_links l where l.user_id = auth.uid();
$$;

-- 연결 끊기: 코드와 가져온 일정을 모두 지운다(예약된 알림도 함께 사라짐)
create or replace function public.delete_calendar_link()
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'unauthorized'; end if;
  delete from public.calendar_links where user_id = uid;
  delete from public.trip_events where user_id = uid and source = 'apple';
end;
$$;

-- 후보에 답하기 / 겹침 계산 결과 저장
create or replace function public.update_trip_event(p_id bigint, p_status text, p_overlap text, p_consult_by date)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'unauthorized'; end if;
  if p_status is not null and p_status not in ('kept', 'dismissed') then raise exception 'bad status'; end if;
  if p_overlap is not null and p_overlap not in ('yes', 'maybe', 'no', 'unknown') then raise exception 'bad overlap'; end if;
  update public.trip_events t set
    status = coalesce(p_status, t.status),
    title = case when p_status = 'dismissed' then null else t.title end,
    overlap = coalesce(p_overlap, t.overlap),
    consult_by = case when p_overlap is null then t.consult_by else p_consult_by end
  where t.id = p_id and t.user_id = uid;
end;
$$;

revoke all on function public.create_calendar_link() from public, anon;
revoke all on function public.get_calendar_link() from public, anon;
revoke all on function public.delete_calendar_link() from public, anon;
revoke all on function public.update_trip_event(bigint, text, text, date) from public, anon;
grant execute on function public.create_calendar_link() to authenticated;
grant execute on function public.get_calendar_link() to authenticated;
grant execute on function public.delete_calendar_link() to authenticated;
grant execute on function public.update_trip_event(bigint, text, text, date) to authenticated;

-- 3) 여행 알림 종류 추가
alter table public.push_log drop constraint if exists push_log_kind_check;
alter table public.push_log add constraint push_log_kind_check check (kind in ('evening', 'morning', 'test', 'trip'));
