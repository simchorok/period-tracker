-- 앱에서 직접 여행 일정 등록 (기획서 K 추가 요청 2026-12-12)
-- trip_events에 source 'app'을 더하고, 직접 넣기·지우기 함수를 만든다. 직접 넣은 일정은 바로 '챙길 일정'.

alter table public.trip_events drop constraint if exists trip_events_source_check;
alter table public.trip_events add constraint trip_events_source_check check (source in ('apple', 'google', 'app'));

create or replace function public.add_trip_event(p_title text, p_start date, p_end date)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  uid uuid := auth.uid();
  t text := nullif(btrim(coalesce(p_title, '')), '');
  new_id bigint;
begin
  if uid is null then raise exception 'unauthorized'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'bad dates'; end if;
  if p_end - p_start > 60 or p_end < current_date - 1 or p_start > current_date + 400 then raise exception 'bad dates'; end if;
  if t is not null and char_length(t) > 40 then raise exception 'title too long'; end if;
  if (select count(*) from public.trip_events where user_id = uid and source = 'app' and end_date >= current_date) >= 30 then
    raise exception 'too many';
  end if;
  insert into public.trip_events (user_id, source, ext_key, title, start_date, end_date, status)
  values (uid, 'app', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), coalesce(t, '여행'), p_start, p_end, 'kept')
  returning id into new_id;
  return new_id;
end;
$$;

-- 직접 넣은 일정만 지울 수 있다(캘린더에서 온 일정은 캘린더에서 지우면 사라짐)
create or replace function public.delete_trip_event(p_id bigint)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'unauthorized'; end if;
  delete from public.trip_events where id = p_id and user_id = uid and source = 'app';
end;
$$;

revoke all on function public.add_trip_event(text, date, date) from public, anon;
revoke all on function public.delete_trip_event(bigint) from public, anon;
grant execute on function public.add_trip_event(text, date, date) to authenticated;
grant execute on function public.delete_trip_event(bigint) to authenticated;
