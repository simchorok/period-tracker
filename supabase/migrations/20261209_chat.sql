-- 달과 이야기 (작업 기획서 G)
-- · 대화 원문은 저장하지 않는다. DB에는 ①메모리 한 줄(user_memory, source='chat') ②오늘 쓴 대화량(ai_usage.cost_micro)만 남는다.
-- · 하루 한도는 횟수가 아니라 원가(마이크로 달러) 합계로 잰다. 한 명당 하루 30원어치 (계산은 chat 함수)

-- ai_usage: 'chat' 종류 + 원가 칸
alter table public.ai_usage add column if not exists cost_micro integer not null default 0 check (cost_micro >= 0);
alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check
  check (kind = any (array['report'::text, 'question'::text, 'forecast'::text, 'chat'::text]));
create index if not exists ai_usage_user_kind_time_idx on public.ai_usage (user_id, kind, created_at);

-- user_memory: 채팅에서 나온 단서(source='chat')와 말투 설정(kind='persona')
-- rebuild_user_memory는 source='code' 항목과 ai·manual의 근거 날짜만 다시 맞추므로 chat 항목은 건드리지 않는다
alter table public.user_memory drop constraint if exists user_memory_source_check;
alter table public.user_memory add constraint user_memory_source_check
  check (source = any (array['code'::text, 'ai'::text, 'manual'::text, 'chat'::text]));
alter table public.user_memory drop constraint if exists user_memory_kind_check;
alter table public.user_memory add constraint user_memory_kind_check
  check (kind = any (array['flow'::text, 'pattern'::text, 'stmt'::text, 'cause'::text, 'said'::text, 'care_result'::text, 'signal'::text, 'persona'::text]));
