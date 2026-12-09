-- 동의 규칙 확정(12/9 사용자): 필수 5개 모두, 현재 버전(2026-12) 기준. 하나라도 없으면 AI 한도를 내주지 않는다.
-- 약관 버전을 올리면 앱의 CONSENT_VERSION과 함께 여기 버전도 바꿀 것.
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
       where user_id = p_user and version = '2026-12'
         and kind in ('terms', 'privacy', 'sensitive', 'overseas', 'age14')) < 5 then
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
