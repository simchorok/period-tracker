-- 달과 이야기 사용량 계산을 DB 한 곳에서 처리 (chat 함수 c8부터 사용)
-- 부르기 전에 예상 원가로 자리를 잡고(pending), 끝나면 chat 함수가 실제 원가로 고친다.
alter table public.ai_usage add column if not exists pending boolean not null default false;
create index if not exists ai_usage_kind_time_idx on public.ai_usage (kind, created_at);

-- state: ok(자리 잡음) · user_limit(오늘 한도 다 씀) · busy(앞의 대답을 만드는 중) · service_limit(서비스 전체 한도)
create or replace function public.reserve_chat_budget(
  p_user uuid, p_estimate integer, p_user_limit integer, p_service_limit integer, p_since timestamptz)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_done bigint;
  v_total bigint;
  v_all bigint;
  v_id bigint;
begin
  if p_estimate is null or p_estimate < 0 then raise exception 'bad estimate'; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-budget', 0));

  -- 5분 넘게 끝나지 않은 자리는 중간에 끊긴 것이라 쓴 것으로 본다
  select coalesce(sum(cost_micro) filter (where not pending or created_at < now() - interval '5 minutes'), 0),
         coalesce(sum(cost_micro), 0)
    into v_done, v_total
    from public.ai_usage where user_id = p_user and kind = 'chat' and created_at >= p_since;
  if v_done >= p_user_limit then return jsonb_build_object('state', 'user_limit'); end if;
  if v_total >= p_user_limit then return jsonb_build_object('state', 'busy'); end if;

  select coalesce(sum(cost_micro), 0) into v_all
    from public.ai_usage where kind = 'chat' and created_at >= p_since;
  if v_all >= p_service_limit then return jsonb_build_object('state', 'service_limit'); end if;

  insert into public.ai_usage (user_id, kind, cost_micro, pending)
  values (p_user, 'chat', p_estimate, true) returning id into v_id;
  return jsonb_build_object('state', 'ok', 'id', v_id);
end;
$$;
revoke all on function public.reserve_chat_budget(uuid, integer, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_chat_budget(uuid, integer, integer, integer, timestamptz) to service_role;
