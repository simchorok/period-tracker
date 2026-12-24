// 오늘의 예보 엔진 (작업 기획서 E) — share-note용 사본: today-forecast/engine.ts에서 pickForecast만 가져옴(예보 엔진 바꾸면 같이 맞출 것)
// 코드가 지난 기록에서 "오늘 올 수 있는 것" 하나를 고르고(근거 숫자 포함), AI는 3줄로 풀기만 한다.
// 계절 계산·증상 묶음은 리포트·질문 엔진과 같은 규칙. 오늘 이전 기록만 사용(아침에 보는 예보).

export const FMODEL = "claude-haiku-5-5";
export const FENGINE = "2026-12-17.f3";

export type FLog = { log_date: string; mood: string[] | null; symptom: string[] | null; energy: string[] | null;
  memo: string | null; tag_question: string | null; tag_answer: string | null };
export type FPeriod = { start_date: string; end_date: string };
// 회원별 메모리(user_memory) 한 항목. memory가 주어지면 이유 단서·원래 있는 증상·지난 리포트 제안·생리 전 신호를 여기서 읽는다
export type FMem = { kind: string; key: string; summary: string; facts: any; evidence: any; status: string; hidden_by_user?: boolean };
export type FInput = { date: string; periods: FPeriod[]; logs: FLog[]; report: any | null; memory?: FMem[] | null; hidden?: string[] };
export type FResult = { lines: string[]; hook: string; tag: string | null; tops?: string[]; season: string | null; ai: boolean; retried: boolean; fellBack: boolean; engine: string; facts?: string };

const fDay = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const SEASONS = ["겨울", "봄", "여름", "가을"] as const;
type Season = typeof SEASONS[number];
const spans = (len: number, pd: number): [Season, number, number][] => {
  const springEnd = Math.round(len * 0.4) + 1, summerEnd = Math.round(len * 0.55) + 1;
  return [["겨울", 1, pd], ["봄", pd + 1, springEnd], ["여름", springEnd + 1, summerEnd], ["가을", summerEnd + 1, len]];
};

// 질문 엔진과 같은 태그 표 (옛 이름 포함). 첫 이름을 대표 이름으로 쓴다
const TAGS: { tags: string[]; keys: string[] }[] = [
  { tags: ["소화가 안돼요", "복부팽만/소화불량"], keys: ["소화", "복부팽만", "더부룩", "체했"] },
  { tags: ["메스꺼움"], keys: ["메스꺼", "울렁"] },
  { tags: ["식욕이 늘었어요"], keys: ["식욕이늘", "식욕터", "식욕폭발", "폭식"] },
  { tags: ["입맛이 없어요", "식욕이 줄었어요"], keys: ["입맛이없", "입맛없", "식욕이없", "식욕없", "식욕이줄"] },
  { tags: ["단 게 당겨요"], keys: ["단게당", "단거당", "단것이당", "단게땡", "단거땡"] },
  { tags: ["두드러기/여드름"], keys: ["두드러기", "여드름", "뾰루지", "피부트러블"] },
  { tags: ["두통"], keys: ["두통", "머리아", "머리가아"] },
  { tags: ["생리통", "생리통(복통)"], keys: ["생리통"] },
  { tags: ["복통"], keys: ["복통", "배아프", "배가아"] },
  { tags: ["허리통증"], keys: ["허리"] },
  { tags: ["유방통"], keys: ["유방", "가슴통", "가슴이아"] },
  { tags: ["온 몸이 쑤셔요"], keys: ["쑤시", "쑤셔", "몸살", "근육통"] },
  { tags: ["어지러워요"], keys: ["어지러", "어지럽"] },
  { tags: ["냉이 많아요"], keys: ["냉이", "분비물"] },
  { tags: ["붓기가 있어요"], keys: ["붓기", "부종", "부었", "부어"] },
  { tags: ["기력이 없어요"], keys: ["기력"] },
  { tags: ["좀 처져요"], keys: ["처져", "처지"] },
  { tags: ["완전 방전"], keys: ["방전"] },
  { tags: ["피곤해요"], keys: ["피곤", "피로"] },
];
const nsp = (t: string) => t.replace(/\s/g, "");
const canon = (tg: string) => TAGS.find((r) => r.tags.some((t) => nsp(t) === nsp(tg)))?.tags[0] ?? tg;
const tagKeys = (tg: string) => [...(TAGS.find((r) => r.tags[0] === tg)?.keys ?? []),
  ...tg.split("/").map((p) => nsp(p.replace(/\(.*\)/, "")).replace(/(해요|어요|아요|예요|이에요)$/, "")).filter((s) => s.length >= 2)];
const SKIP = new Set(["보통이에요"]);
// 힘든 태그 우선순위 (질문 엔진과 같은 순서)
const PRIORITY = ["예민해요", "불안해요", "슬퍼요", "무기력해요", "감정이 오락가락해요", "우울해요", "갑자기 눈물이 나요",
  "생리통", "복통", "두통", "온 몸이 쑤셔요", "메스꺼움", "유방통", "기력이 없어요", "식욕이 늘었어요", "입맛이 없어요",
  "좀 처져요", "완전 방전", "소화가 안돼요", "두드러기/여드름", "허리통증"];
const rank = (t: string) => { const i = PRIORITY.indexOf(t); return i < 0 ? 99 : i; };
// 예보는 태그 하나가 아니라 '결'로 한다 (같은 날도 예민/불안/오락가락을 섞어 고르기 때문). 묶이지 않은 태그는 태그 자체가 결
const GROUPS: { name: string; tags: string[] }[] = [
  { name: "기운이 처지는 쪽", tags: ["무기력해요", "기력이 없어요", "좀 처져요", "완전 방전", "피곤해요"] },
  { name: "마음이 흔들리는 쪽", tags: ["예민해요", "불안해요", "감정이 오락가락해요", "슬퍼요", "우울해요", "갑자기 눈물이 나요"] },
  { name: "몸이 아픈 쪽", tags: ["생리통", "복통", "두통", "허리통증", "온 몸이 쑤셔요", "유방통"] },
  { name: "속이 불편한 쪽", tags: ["소화가 안돼요", "메스꺼움", "입맛이 없어요", "식욕이 늘었어요", "단 게 당겨요"] },
  { name: "기분이 맑은 쪽", tags: ["행복해요", "자신감 넘쳐요", "활력 넘쳐요", "집중이 잘 돼요", "평온해요"] },
];
const groupOf = (t: string) => GROUPS.find((g) => g.tags.includes(t))?.name ?? t;
const GOOD_GROUP = "기분이 맑은 쪽";
const tagsOf = (l: FLog) => [...new Set([...(l.mood ?? []), ...(l.symptom ?? []), ...(l.energy ?? [])].map(canon))].filter((t) => !SKIP.has(t));
const wordsOf = (l: FLog) => `${l.tag_answer ?? ""} ${l.memo ?? ""}`.trim();

// AI 없이 코드가 고른 사실만 정리 (질문 엔진이 '예보 이어가기'에 쓰거나, 테스트에서 사실만 볼 때 사용)
export function pickForecast(inp: FInput) {
  const D = fDay(inp.date);
  const P = [...inp.periods].filter((p) => fDay(p.start_date) <= D).sort((a, b) => fDay(a.start_date) - fDay(b.start_date));
  const logs = inp.logs.filter((l) => fDay(l.log_date) < D).sort((a, b) => fDay(a.log_date) - fDay(b.log_date));
  if (!P.length) return null;

  // ── 사이클·계절 (리포트·질문 엔진과 같은 계산) ──
  const lens: number[] = [];
  // 지금 사이클 길이는 전체 기록 평균 (홈 D-day·달력 예정일과 같은 규칙: 10~60일 간격만, 2026-12-17 사용자 결정)
  for (let k = 0; k < P.length - 1; k++) { const l = fDay(P[k + 1].start_date) - fDay(P[k].start_date); if (l > 10 && l < 60) lens.push(l); }
  const avgLen = lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 28;
  const cyc = P.map((p, k) => {
    const s = fDay(p.start_date), next = k + 1 < P.length ? fDay(P[k + 1].start_date) : null;
    const real = next !== null ? next - s : null;
    return { s, len: real !== null && real >= 18 && real <= 45 ? real : avgLen, pd: fDay(p.end_date) - s + 1 };
  });
  const where = (day: number) => {
    for (let i = cyc.length - 1; i >= 0; i--) if (day >= cyc[i].s) {
      const n = day - cyc[i].s + 1; if (n > cyc[i].len) return null;
      const sp = spans(cyc[i].len, cyc[i].pd).find(([, a, b]) => n >= a && n <= b)!;
      return { ci: i, n, season: sp[0], sday: n - sp[1] + 1, sLen: sp[2] - sp[1] + 1, toEnd: cyc[i].len - n };
    }
    return null;
  };
  const now = where(D);
  if (!now) return { hook: "예정일 지남" as const, now: null, avgLen };
  const tomorrow = where(D + 1);

  // ── 본인이 "원래·평소에도·만성"이라고 한 증상은 계절 예보에서 뺌 ──
  // 메모리: 오늘 이전 근거로만 만들어진 항목만 (근거 날짜가 모두 오늘 전). 숨긴 항목·지난 항목은 안 씀
  const useMem = Array.isArray(inp.memory);
  const memDates = (m: FMem) => [...(m.evidence?.dates ?? []), ...(m.evidence?.period_start ? [m.evidence.period_start] : [])] as string[];
  const mem = (inp.memory ?? []).filter((m) => m.status === "active" && !m.hidden_by_user && memDates(m).length > 0 && memDates(m).every((d) => d < inp.date));
  // 본인이 숨긴 '원래 있는 증상'도 여기서는 계속 뺌 (숨겼더니 오히려 예보에 나오는 일이 없게)
  const hiddenKeys = inp.hidden ?? [];
  const chronicSet = new Set([...mem.map((m) => m.key), ...hiddenKeys].filter((k) => k.startsWith("stmt|chronic|")).map((k) => canon(k.split("|")[2])));
  // 본인이 숨긴 계절 패턴: 기록에서 다시 계산해도 그 계절의 그 태그는 세지 않음
  const hiddenPat = new Set(hiddenKeys.filter((k) => k.startsWith("pattern|")).map((k) => { const [, s, t] = k.split("|"); return `${s}|${canon(t ?? "")}`; }));
  const chronicTxt = useMem ? [] : logs.flatMap((l) => wordsOf(l).split(/[.!?\n]/)).filter((x) => /(만성|원래|평소에도)/.test(x)).map(nsp);
  const isChronic = (tg: string) => useMem ? chronicSet.has(tg) : tagKeys(tg).some((k) => chronicTxt.some((x) => x.includes(k)));

  // ── 지난 사이클들의 "같은 자리" 기록 모으기 ──
  // 같은 자리: 같은 계절 + 계절 안 일차 ±2일. 가을은 다음 생리까지 남은 날 ±2일로 맞춤(생리 전 증상은 끝에서 세는 게 맞음)
  const near = (w: NonNullable<ReturnType<typeof where>>, season: Season, sday: number, toEnd: number) =>
    w.season === season && (season === "가을" ? Math.abs(w.toEnd - toEnd) <= 2 : Math.abs(w.sday - sday) <= 2);
  const collect = (season: Season, sday: number, toEnd: number) => {
    const byCycle = new Map<number, FLog[]>();
    for (const l of logs) {
      const w = where(fDay(l.log_date)); if (!w || w.ci === now.ci) continue;
      if (!near(w, season, sday, toEnd)) continue;
      if (!byCycle.has(w.ci)) byCycle.set(w.ci, []);
      byCycle.get(w.ci)!.push(l);
    }
    const counts = new Map<string, { cycles: Set<number>; days: FLog[]; tags: Map<string, number> }>();
    for (const [ci, ls] of byCycle) for (const l of ls) for (const t of tagsOf(l)) {
      if (isChronic(t) || hiddenPat.has(`${season}|${t}`)) continue;
      const g = groupOf(t);
      if (!counts.has(g)) counts.set(g, { cycles: new Set(), days: [], tags: new Map() });
      const c = counts.get(g)!; c.cycles.add(ci); if (!c.days.includes(l)) c.days.push(l); c.tags.set(t, (c.tags.get(t) ?? 0) + 1);
    }
    return { logged: byCycle.size, counts };
  };
  // 평소 비율: 지난 기록한 날 중 이 결이 있던 날의 비율 (이맘때가 평소보다 뚜렷할 때만 예보)
  const loggedDays = logs.filter((l) => tagsOf(l).length);
  const usual = (g: string) => loggedDays.length ? loggedDays.filter((l) => tagsOf(l).some((t) => !isChronic(t) && groupOf(t) === g)).length / loggedDays.length : 0;
  // 반복 기준: 2번 이상 + 기록한 사이클의 절반 이상 + 평소 비율보다 0.2 이상 높음
  const repeated = (c: ReturnType<typeof collect>, good: boolean) =>
    [...c.counts.entries()]
      .filter(([g, v]) => (g === GOOD_GROUP) === good && v.cycles.size >= 2 && v.cycles.size / c.logged >= 0.5 && v.cycles.size / c.logged >= usual(g) + 0.2)
      .sort((a, b) => b[1].cycles.size / c.logged - a[1].cycles.size / c.logged || b[1].cycles.size - a[1].cycles.size || b[1].days.length - a[1].days.length)
      .map(([g, v]) => [g, { ...v, top: [...v.tags.entries()].sort((x, y) => y[1] - x[1] || rank(x[0]) - rank(y[0])).slice(0, 2).map(([t]) => t) }] as const);

  // 그때 이 태그를 물은 질문에 한 답 (질문 엔진과 같은 규칙: 그날 질문이 이 태그를 물었을 때만)
  // 메모리가 있으면 '이유 단서(cause)' 항목에서: 고른 태그 순서대로, 없으면 같은 결의 단서
  const causeFor = (tops: string[]) => {
    const cs = mem.filter((m) => m.kind === "cause");
    const tagsOfMem = (m: FMem) => ((m.facts?.tags ?? []) as string[]).map(canon);
    for (const t of tops) { const c = cs.find((m) => tagsOfMem(m).includes(t)); if (c) return c.summary; }
    const g = tops.length ? groupOf(tops[0]) : ""; return cs.find((m) => tagsOfMem(m).some((x) => groupOf(x) === g))?.summary ?? "";
  };
  const reasonFor = (tops: string[], days: FLog[]) => useMem ? causeFor(tops) : (tops.map((t) => reasonOne(t, days)).find(Boolean) ?? "");
  const reasonOne = (tg: string, days: FLog[]) => {
    const keys = tagKeys(tg).concat(tg.split(/[\s/]+/).map((w) => w.replace(/(해요|어요|아요|예요|이에요|요)$/, "")).filter((w) => w.length >= 2 && !["갑자기", "완전", "감정"].includes(w)));
    const hit = days.filter((l) => l.tag_answer?.trim() && l.tag_answer.trim().length >= 6 && keys.some((k) => nsp(l.tag_question ?? "").includes(k))).pop();
    return hit ? hit.tag_answer!.trim().slice(0, 60) : "";
  };

  // 지난 리포트의 돌봄 제안 (이 계절, 가능하면 같은 태그)
  let rep: any = inp.report; try { if (typeof rep === "string") rep = JSON.parse(rep); } catch { rep = null; }
  const cares: { key: string; care: string }[] = rep?.v === 2 ? (rep.discoveries ?? []).filter((d: any) => d?.care).map((d: any) => ({ key: String(d.key ?? ""), care: String(d.care).slice(0, 90) })) : [];
  const careFor0 = (season: Season, group: string) =>
    cares.find((c) => c.key.split("|")[1] === season && c.key.split("|")[2] && groupOf(canon(c.key.split("|")[2])) === group)?.care ?? "";
  const careFor = (season: Season, group: string) => useMem ? careSeason(season) : careFor0(season, group);
  const careSeason0 = (season: Season) => cares.find((c) => c.key.split("|")[1] === season)?.care ?? "";
  // 메모리가 있으면 '우리가 한 말(said)'에서: 가장 최근 리포트의 제안 중 이 계절을 말한 것. 그 제안에 대한 반응(care_result)도 같이
  const saids = mem.filter((m) => m.kind === "said" && m.facts?.care).sort((a, b) => String(b.evidence?.period_start ?? "").localeCompare(String(a.evidence?.period_start ?? "")));
  const latest = saids.length ? String(saids[0].evidence?.period_start ?? "") : "";
  const saidIn = (season: Season) => saids.find((m) => String(m.evidence?.period_start ?? "") === latest && m.summary.includes(season));
  const reaction = (key: string) => mem.find((m) => m.kind === "care_result" && m.facts?.said === key)?.summary ?? "";
  const careOf = (season: Season) => { const m = saidIn(season); return m ? { care: String(m.facts.care).slice(0, 90), reaction: reaction(m.key) } : null; };
  const careSeason = (season: Season) => useMem ? (careOf(season)?.care ?? "") : careSeason0(season);
  const careReaction = (season: Season) => useMem ? (careOf(season)?.reaction ?? "") : "";
  // 본인이 짚은 생리 전 신호 (가을 끝 나흘)
  const premonition = useMem && now.season === "가을" && now.toEnd <= 4 ? (mem.find((m) => m.key.startsWith("stmt|premonition"))?.summary ?? "") : "";

  const base = { now, avgLen, cycles: cyc.length, premonition, memUsed: useMem ? mem.length : null };

  // ① 다가오는 반복 (힘든 쪽)
  const here = collect(now.season, now.sday, now.toEnd);
  const bad = repeated(here, false);
  if (bad.length) {
    const [g, v] = bad[0];
    return { ...base, hook: "다가오는 반복" as const, tag: g, tops: v.top, hits: v.cycles.size, logged: here.logged,
      also: bad.slice(1, 2).map(([x]) => x), reason: reasonFor(v.top, v.days), care: careFor(now.season, g), reaction: careFor(now.season, g) ? careReaction(now.season) : "" };
  }
  // ② 계절 바뀜: 오늘이 계절 첫날이거나 내일 계절이 바뀌면, 지난 그 계절 첫 사흘
  const turning = now.sday === 1 ? now.season : (tomorrow && tomorrow.ci === now.ci && tomorrow.season !== now.season ? tomorrow.season : null);
  if (turning) {
    const toEnd = turning === "가을" ? (now.sday === 1 ? now.toEnd : now.toEnd - 1) : 0;
    const first = collect(turning, 2, toEnd); // 첫날 기준 ±2일 = 첫 사흘 남짓
    const r = [...repeated(first, false), ...repeated(first, true)];
    if (r.length) {
      const [g, v] = r[0];
      return { ...base, hook: "계절 바뀜" as const, turning, when: now.sday === 1 ? "오늘" : "내일", tag: g, tops: v.top, good: g === GOOD_GROUP,
        hits: v.cycles.size, logged: first.logged, reason: reasonFor(v.top, v.days), care: careFor(turning, g) || careSeason(turning) };
    }
  }
  // ③ 좋은 날
  const good = repeated(here, true);
  if (good.length) {
    const [g, v] = good[0];
    return { ...base, hook: "좋은 날" as const, tag: g, tops: v.top, hits: v.cycles.size, logged: here.logged, reason: reasonFor(v.top, v.days) };
  }
  // ④ 돌봄 이어가기
  const care = careSeason(now.season);
  if (care) return { ...base, hook: "돌봄 이어가기" as const, care, reaction: careReaction(now.season) };
  // ⑤ 기록 부족
  return { ...base, hook: "기록 부족" as const, logged: here.logged };
}
