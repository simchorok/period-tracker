-- 작업 기획서 N·P: user_memory에 '지금 내 목표'(goal)와 '대화 결'(style) 종류 추가
-- 대화 원문은 저장하지 않음. goal = 목표 이름 + 본인이 말한 30자 메모, style = 정해진 값의 날짜별 횟수
alter table public.user_memory drop constraint if exists user_memory_kind_check;
alter table public.user_memory add constraint user_memory_kind_check
  check (kind = any (array['flow'::text, 'pattern'::text, 'stmt'::text, 'cause'::text, 'said'::text, 'care_result'::text, 'signal'::text, 'persona'::text, 'goal'::text, 'style'::text]));
