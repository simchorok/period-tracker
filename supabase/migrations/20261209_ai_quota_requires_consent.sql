-- AI 호출 안전장치 (기획서 H): 민감정보·국외 이전 동의가 없는 회원은 AI 한도를 내주지 않는다.
-- analyze-cycle·generate-question·today-forecast가 모두 이 함수를 거치므로, 동의 전에는 Anthropic으로 아무것도 보내지 않는다.
-- (앱이 동의 화면에서 먼저 막고, 이건 예전 화면이 남은 기기를 위한 서버 쪽 확인)
create or replace function public.consume_ai_quota(p_user uuid, p_kind text, p_limit integer, p_since timestamp with time zone)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  used int;
  new_id bigint;
begin
  if (select count(distinct kind) from public.user_consents
       where user_id = p_user and kind in ('sensitive', 'overseas')) < 2 then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_kind, 0));
  select count(*) into used from public.ai_usage
   where user_id = p_user and kind = p_kind and created_at >= p_since;
  if used >= p_limit then
    return null;
  end if;
  insert into public.ai_usage (user_id, kind) values (p_user, p_kind) returning id into new_id;
  return new_id;
end;
$function$;
