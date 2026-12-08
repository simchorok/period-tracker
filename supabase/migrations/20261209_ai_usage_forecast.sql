-- 오늘의 예보(today-forecast)도 하루 한도 계수기를 쓰도록 kind에 'forecast' 추가
alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check check (kind = any (array['report'::text, 'question'::text, 'forecast'::text]));
