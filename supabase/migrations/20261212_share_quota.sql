-- 공유 받는 화면 고도화 (작업 기획서 L): 공유 문장 다듬기(AI) 하루 한도용 종류 'share' 추가
-- Supabase SQL Editor에서 한 번 Run 하면 돼요. 여러 번 실행해도 결과는 같아요.
alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check
  check (kind = any (array['report'::text, 'question'::text, 'forecast'::text, 'chat'::text, 'share'::text]));
