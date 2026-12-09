-- 가입 동의 기록 (기획서 H). 약관이 바뀌면 version만 올려 다시 받는다.
-- 본인만 읽고 쓸 수 있고, 고치거나 지우는 정책은 없다(철회 = 탈퇴, 계정 삭제 시 연쇄 삭제).
create table if not exists public.user_consents (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('terms', 'privacy', 'sensitive', 'overseas', 'age14')),
  version text not null check (char_length(version) <= 20),
  agreed_at timestamptz not null default now(),
  primary key (user_id, kind, version)
);
alter table public.user_consents enable row level security;
create policy "user_consents_select_own" on public.user_consents
  for select to authenticated using (user_id = (select auth.uid()));
create policy "user_consents_insert_own" on public.user_consents
  for insert to authenticated with check (user_id = (select auth.uid()));
