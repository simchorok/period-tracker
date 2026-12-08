-- 회원별 메모리 (작업 기획서 F, 원칙 3-9)
-- 테이블 하나에 회원별(user_id)로 '이 사람에 대해 알게 된 것'을 한 항목씩 쌓는다. 항목마다 근거(기록 날짜·리포트 id)를 둔다.
-- 쓰기·지우기는 서버(service role)만. 앱(anon·authenticated)은 지금은 읽기도 못 함 (사용설명서 때 본인 읽기·숨기기만 열 예정).

create table if not exists public.user_memory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('flow','pattern','stmt','cause','said','care_result','signal')),
  key text not null check (char_length(key) <= 120),
  summary text not null check (char_length(summary) <= 160),
  facts jsonb not null default '{}'::jsonb check (pg_column_size(facts) <= 4000),
  evidence jsonb not null default '{}'::jsonb check (pg_column_size(evidence) <= 4000),
  status text not null default 'active' check (status in ('active','past')),
  source text not null check (source in ('code','ai','manual')),
  engine text not null,
  hidden_by_user boolean not null default false,
  first_seen date not null default (now() at time zone 'Asia/Seoul')::date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, kind, key)
);
create index if not exists user_memory_user_idx on public.user_memory (user_id, kind, status);

alter table public.user_memory enable row level security;
-- 정책 없음 = 앱에서는 읽기·쓰기 모두 불가. 서버 함수(service role)만 사용.
revoke all on public.user_memory from anon, authenticated;

-- 태그 옛 이름 → 대표 이름 (질문·예보 엔진과 같은 표)
create or replace function public.um_canon(t text) returns text language sql immutable as $$
  select case t when '복부팽만/소화불량' then '소화가 안돼요' when '생리통(복통)' then '생리통'
    when '식욕이 줄었어요' then '입맛이 없어요' else t end $$;

-- 글자 → JSON (깨진 글이면 null)
create or replace function public.um_try_jsonb(t text) returns jsonb language plpgsql immutable as $$
begin return t::jsonb; exception when others then return null; end $$;

-- 코드 계산 항목(몸의 흐름·반복 패턴·본인 고정 진술·우리가 한 말)을 원본에서 다시 맞춘다. AI 없음.
-- 근거가 약해진 패턴은 past. 근거가 사라진 항목의 id는 remove로 돌려주고, 부른 서버 함수가 지운다.
-- 서버(service role)와 관리자 SQL에서만 실행. 앱 로그인 토큰으로는 실행 불가.
create or replace function public.rebuild_user_memory(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_engine constant text := '2026-12-08.m1';
  v_role text := current_setting('request.jwt.claim.role', true);
  v_n integer := 0;
  v_avg integer;
  v_lens integer[];
  v_flow jsonb := '[]'; v_stmt jsonb := '[]'; v_pat jsonb := '[]'; v_said jsonb := '[]'; v_items jsonb;
  v_remove uuid[];
begin
  if v_role is not null and v_role <> '' and v_role <> 'service_role' then
    raise exception 'not allowed';
  end if;

  -- 최근 주기 길이 (18~45일만, 최근 6개)
  select array_agg(l order by s desc) into v_lens from (
    select (nx - s) l, s from (select start_date s, lead(start_date) over (order by start_date) nx from period_records where user_id = p_user) x
    where nx is not null and nx - s between 18 and 45 order by s desc limit 6) y;
  v_avg := coalesce((select round(avg(x))::int from unnest(v_lens) x), 28);

  -- 몸의 흐름
  if coalesce(array_length(v_lens, 1), 0) >= 2 then
    v_flow := jsonb_build_array(jsonb_build_object('kind', 'flow', 'key', 'flow|len',
      'summary', format('최근 주기는 %s~%s일, 평균 %s일이에요', (select min(x) from unnest(v_lens) x), (select max(x) from unnest(v_lens) x), v_avg),
      'facts', jsonb_build_object('lens', to_jsonb(v_lens), 'avg', v_avg),
      'evidence', jsonb_build_object('periods', (select jsonb_agg(start_date order by start_date desc) from (select start_date from period_records where user_id = p_user order by start_date desc limit 7) q))));
  end if;

  -- 본인 고정 진술: "만성·원래·평소에도" 문장 속 증상 낱말 (질문 엔진 Q_TAGS keys와 같은 표)
  with k(tag, kw) as (values
    ('소화가 안돼요','소화'),('소화가 안돼요','복부팽만'),('소화가 안돼요','더부룩'),('소화가 안돼요','체했'),
    ('메스꺼움','메스꺼'),('메스꺼움','울렁'),('식욕이 늘었어요','식욕이늘'),('식욕이 늘었어요','식욕터'),('식욕이 늘었어요','폭식'),
    ('입맛이 없어요','입맛이없'),('입맛이 없어요','입맛없'),('입맛이 없어요','식욕이없'),('입맛이 없어요','식욕없'),
    ('단 게 당겨요','단게당'),('단 게 당겨요','단거당'),('두드러기/여드름','두드러기'),('두드러기/여드름','여드름'),('두드러기/여드름','피부트러블'),
    ('두통','두통'),('두통','머리아'),('두통','머리가아'),('생리통','생리통'),('복통','복통'),('복통','배아프'),('복통','배가아'),
    ('허리통증','허리'),('유방통','유방'),('유방통','가슴통'),('온 몸이 쑤셔요','쑤시'),('온 몸이 쑤셔요','쑤셔'),('온 몸이 쑤셔요','몸살'),
    ('어지러워요','어지러'),('어지러워요','어지럽'),('붓기가 있어요','붓기'),('붓기가 있어요','부종'),('기력이 없어요','기력'),
    ('피곤해요','피곤'),('피곤해요','피로')),
  s as (select log_date, regexp_replace(sent, '\s', '', 'g') sent from daily_logs,
          regexp_split_to_table(coalesce(tag_answer,'') || ' . ' || coalesce(memo,''), '[.!?\n]') sent
        where user_id = p_user and sent ~ '(만성|원래|평소에도)'),
  hit as (select k.tag, array_agg(distinct s.log_date order by s.log_date) ds from s join k on position(k.kw in s.sent) > 0 group by k.tag)
  select coalesce(jsonb_agg(jsonb_build_object('kind', 'stmt', 'key', 'stmt|chronic|' || tag,
      'summary', format('''%s''%s 원래 있다고 하신 증상이에요', tag,
        case when (ascii(right(tag, 1)) - 44032) between 0 and 11171 and (ascii(right(tag, 1)) - 44032) % 28 > 0 then '은' else '는' end),
      'facts', jsonb_build_object('times', array_length(ds, 1)), 'evidence', jsonb_build_object('dates', to_jsonb(ds)))), '[]')
    into v_stmt from hit;

  -- 반복 패턴: 그 계절을 기록한 사이클 중 3번 이상 & 60% 이상, '보통이에요'·본인 고정 증상 제외 (최근 24사이클)
  with p as (select start_date, end_date, lead(start_date) over (order by start_date) nx from period_records where user_id = p_user),
  cyc as (select row_number() over (order by start_date)::int ci, start_date s, end_date - start_date + 1 pd,
            case when nx is not null and nx - start_date between 18 and 45 then nx - start_date else v_avg end len from p),
  lg as (
    select l.log_date, c.ci, c.len, c.pd, (l.log_date - c.s + 1) n,
      round(c.len * 0.4)::int + 1 se, round(c.len * 0.55)::int + 1 su,
      coalesce(l.mood,'{}') || coalesce(l.symptom,'{}') || coalesce(l.energy,'{}') tags
    from daily_logs l join lateral (select * from cyc where cyc.s <= l.log_date order by cyc.s desc limit 1) c on true
    where l.user_id = p_user and c.ci > (select max(ci) from cyc) - 24),
  sz as (select *, case when n <= pd then '겨울' when n <= se then '봄' when n <= su then '여름' when n <= len then '가을' end season from lg),
  t as (select season, ci, log_date, um_canon(unnest(tags)) tag from sz where season is not null),
  tot as (select season, count(distinct ci) total from sz where season is not null group by 1),
  agg as (select t.season, t.tag, count(distinct t.ci) seen, tot.total, array_agg(distinct t.log_date order by t.log_date) ds
          from t join tot using (season)
          where t.tag <> '보통이에요' and not (v_stmt @> jsonb_build_array(jsonb_build_object('key', 'stmt|chronic|' || t.tag)))
          group by t.season, t.tag, tot.total)
  select coalesce(jsonb_agg(jsonb_build_object('kind', 'pattern', 'key', 'pattern|' || season || '|' || tag,
      'summary', format('%s을 기록한 %s번의 사이클 중 %s번 ''%s''%s 있었어요', season, total, seen, tag,
        case when (ascii(right(tag, 1)) - 44032) between 0 and 11171 and (ascii(right(tag, 1)) - 44032) % 28 > 0 then '이' else '가' end),
      'facts', jsonb_build_object('seen', seen, 'total', total, 'days', array_length(ds, 1), 'weak', total < 5),
      'evidence', jsonb_build_object('dates', to_jsonb(ds[greatest(1, array_length(ds,1) - 19):])))), '[]')
    into v_pat from agg where seen >= 3 and seen::numeric / total >= 0.6;

  -- 우리가 한 말: 최근 새 형식(v2) 리포트 3개의 발견 제목·돌봄 제안·근거 숫자 (옛 형식 제외)
  select coalesce(jsonb_agg(jsonb_build_object('kind', 'said',
      'key', 'said|' || coalesce(r.period_start_date::text, r.id::text) || '|' || (d.ord - 1),
      'summary', left(d.v->>'title', 160),
      'facts', jsonb_strip_nulls(jsonb_build_object('care', left(d.v->>'care', 300), 'item', d.v->>'key', 'basis', d.v->'basis')),
      'evidence', jsonb_build_object('reports', jsonb_build_array(r.id), 'period_start', r.period_start_date))), '[]')
    into v_said
  from (select id, period_start_date, j from (select id, period_start_date, um_try_jsonb(ai_analysis) j from cycle_reports where user_id = p_user) x
        where j->>'v' = '2' order by period_start_date desc nulls last limit 3) r,
       jsonb_array_elements(coalesce(r.j->'discoveries', '[]'::jsonb)) with ordinality d(v, ord)
  where coalesce(d.v->>'title', '') <> '';

  v_items := v_flow || v_stmt || v_pat || v_said;

  -- 반영 (코드 항목만 덮어씀, AI·수동 항목은 건드리지 않음)
  insert into user_memory as m (user_id, kind, key, summary, facts, evidence, status, source, engine)
    select p_user, x.kind, x.key, x.summary, x.facts, x.evidence, 'active', 'code', v_engine
    from jsonb_to_recordset(v_items) as x(kind text, key text, summary text, facts jsonb, evidence jsonb)
  on conflict (user_id, kind, key) do update
    set summary = excluded.summary, facts = excluded.facts, evidence = excluded.evidence, status = 'active',
        source = 'code', engine = excluded.engine, updated_at = now()
    where m.source = 'code';
  get diagnostics v_n = row_count;

  -- 근거가 약해진 패턴 → 지난 일
  update user_memory m set status = 'past', updated_at = now()
    where m.user_id = p_user and m.source = 'code' and m.kind = 'pattern' and m.status = 'active'
      and not (v_items @> jsonb_build_array(jsonb_build_object('kind', m.kind, 'key', m.key)));

  -- 지울 항목: 사라진 코드 항목(흐름·진술·한 말) + 근거 날짜의 글이 모두 지워진 AI·수동 항목
  select array_agg(id) into v_remove from user_memory m
    where m.user_id = p_user and (
      (m.source = 'code' and m.kind in ('flow','stmt','said') and not (v_items @> jsonb_build_array(jsonb_build_object('kind', m.kind, 'key', m.key))))
      or (m.source in ('ai','manual') and jsonb_typeof(m.evidence->'dates') = 'array'
          and not exists (select 1 from daily_logs l, jsonb_array_elements_text(m.evidence->'dates') d
                          where l.user_id = p_user and l.log_date = d::date
                            and (coalesce(btrim(l.memo),'') <> '' or coalesce(btrim(l.tag_answer),'') <> ''))));

  return jsonb_build_object('upserted', v_n, 'remove', coalesce(to_jsonb(v_remove), '[]'::jsonb), 'engine', v_engine);
end $$;

revoke all on function public.rebuild_user_memory(uuid) from public, anon, authenticated;
grant execute on function public.rebuild_user_memory(uuid) to service_role;

revoke all on function public.um_canon(text) from public, anon, authenticated;
revoke all on function public.um_try_jsonb(text) from public, anon, authenticated;
grant execute on function public.um_try_jsonb(text) to service_role;
grant execute on function public.um_canon(text) to service_role;
