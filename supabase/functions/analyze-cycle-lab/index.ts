// analyze-cycle-lab — 개인화 리포트 비교 테스트용 (작업 기획서 A, v261205)
// 운영 analyze-cycle 과 별개. DB에 쓰지 않음. 테스트 키(해시만 코드에 저장) + 허용 계정 1명만 처리.
// 테스트가 끝나면 이 함수를 삭제한다.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const claudeApiKey = Deno.env.get("ANTHROPIC_API_KEY")!;
const LAB_KEY_SHA256 = "05d4edb2267b04f6d35b114276dd3fb0a6ef17007def422d508c2a46533a053a";
const sha256 = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const ALLOWED_USER = "bc03f5c3-9c86-4702-9101-ddf2ac51d1ae"; // 운영자 본인 계정

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-lab-key" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ── 날짜 유틸 (UTC 일 단위) ──
const toDay = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const md = (day: number) => { const d = new Date(day * 86400000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };

const SEASONS = ["겨울", "봄", "여름", "가을"] as const;
type Season = typeof SEASONS[number];
const ENERGY: Record<string, number> = { "활력 넘쳐요": 4, "보통이에요": 3, "좀 처져요": 2, "완전 방전": 1 };
const NEG_MOOD = new Set(["예민해요", "감정이 오락가락해요", "불안해요", "무기력해요", "슬퍼요", "우울해요", "갑자기 눈물이 나요"]);

type Log = {
  log_date: string; mood: string[] | null; symptom: string[] | null; energy: string[] | null; etc: string[] | null;
  memo: string | null; tag_question: string | null; tag_answer: string | null; weight: number | null;
  sleep_quality: string | null; sleep_hours: number | null; period_intensity: number | null;
};
type Placed = Log & { day: number; cyc: number; season: Season; sday: number; energyScore: number | null };

const avg = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const r1 = (n: number | null) => n === null ? null : Math.round(n * 10) / 10;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if ((await sha256(req.headers.get("x-lab-key") ?? "")) !== LAB_KEY_SHA256) return json({ error: "unauthorized" }, 401);

  let body: { user_id?: string; period_start_date?: string; dry?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body ok */ }
  const user_id = body.user_id ?? ALLOWED_USER;
  if (user_id !== ALLOWED_USER) return json({ error: "forbidden" }, 403);

  const db = createClient(supabaseUrl, supabaseServiceKey);

  const { data: periods } = await db.from("period_records").select("start_date, end_date")
    .eq("user_id", user_id).order("start_date", { ascending: true });
  if (!periods?.length) return json({ error: "no periods" }, 400);

  let t = periods.length - 1;
  if (body.period_start_date) {
    t = periods.findIndex((p) => p.start_date === body.period_start_date);
    if (t < 0) return json({ error: "period not found" }, 400);
  }
  const k0 = Math.max(0, t - 6);

  // ── 사이클 정의: k번째 생리 시작 ~ 다음 생리 시작 전날 ──
  const rawLens: number[] = [];
  for (let k = k0; k < t; k++) rawLens.push(toDay(periods[k + 1].start_date) - toDay(periods[k].start_date));
  const okLens = rawLens.filter((l) => l >= 18 && l <= 45);
  const avgLen = Math.round(avg(okLens) ?? 28);
  const cycles = [];
  for (let k = k0; k <= t; k++) {
    const s = toDay(periods[k].start_date), e = toDay(periods[k].end_date);
    const next = k < t ? toDay(periods[k + 1].start_date) : null;
    const realLen = next !== null ? next - s : null;
    const len = realLen !== null && realLen >= 18 && realLen <= 45 ? realLen : avgLen; // 기록 누락으로 긴 간격은 평균으로
    cycles.push({ k, s, e, next, realLen, len, periodDays: e - s + 1, label: `${md(s)} 시작` });
  }

  const { data: logsRaw } = await db.from("daily_logs")
    .select("log_date, mood, symptom, energy, etc, memo, tag_question, tag_answer, weight, sleep_quality, sleep_hours, period_intensity")
    .eq("user_id", user_id).gte("log_date", periods[k0].start_date).order("log_date", { ascending: true });

  // ── 각 기록을 사이클·계절·계절 며칠차로 배치 (운영 calcSeasons 와 같은 비율) ──
  const placed: Placed[] = [];
  for (const l of (logsRaw ?? []) as Log[]) {
    const day = toDay(l.log_date);
    const ci = cycles.findIndex((c) => day >= c.s && (c.next === null || day < c.next));
    if (ci < 0) continue;
    const c = cycles[ci];
    const n = day - c.s + 1; // 사이클 n일차
    if (n > c.len) continue; // 기록 누락 구간은 계절을 알 수 없어 제외
    const springEnd = Math.round(c.len * 0.4) + 1, summerEnd = Math.round(c.len * 0.55) + 1;
    let season: Season, sday: number;
    if (n <= c.periodDays) { season = "겨울"; sday = n; }
    else if (n <= springEnd) { season = "봄"; sday = n - c.periodDays; }
    else if (n <= summerEnd) { season = "여름"; sday = n - springEnd; }
    else { season = "가을"; sday = n - summerEnd; }
    const es = (l.energy ?? []).map((x) => ENERGY[x]).filter((x) => x !== undefined);
    placed.push({ ...l, day, cyc: ci, season, sday, energyScore: es.length ? Math.min(...es) : null });
  }

  const facts: string[] = [];
  const cur = cycles.length >= 2 ? cycles.length - 2 : cycles.length - 1; // 방금 끝난 사이클
  const prev = cur - 1;

  // F5 주기·생리 기간
  const lensTxt = cycles.filter((c) => c.realLen !== null).map((c) => `${c.label} ${c.realLen}일${c.realLen! > 45 ? "(기록 누락 의심)" : ""}`);
  facts.push(`[F5 주기] 최근 사이클 길이: ${lensTxt.join(", ")}. 정상 범위 평균 ${avgLen}일.`);
  facts.push(`[F5 생리 기간] ${cycles.map((c) => `${c.label} ${c.periodDays}일`).join(", ")}.`);
  const curC = cycles[cur];
  facts.push(`[이번 사이클] ${md(curC.s)}~${curC.next ? md(curC.next - 1) : "진행 중"} (${curC.realLen ?? "?"}일), 이어서 새 생리 ${md(cycles[cycles.length - 1].s)}~${md(cycles[cycles.length - 1].e)}.`);

  // 계절별 기록일 수
  const daysBySeason = (ci: number | null, s: Season) => placed.filter((p) => p.season === s && (ci === null || p.cyc === ci));

  // F1 반복 증상·감정 (2개 사이클 이상)
  for (const s of SEASONS) {
    const inS = daysBySeason(null, s);
    const cycWithLogs = new Set(inS.map((p) => p.cyc));
    if (cycWithLogs.size < 2) continue;
    const tagCyc = new Map<string, Set<number>>(), tagDays = new Map<string, number[]>();
    for (const p of inS) {
      const tags = [...(p.mood ?? []), ...(p.symptom ?? []), ...(p.sleep_quality === "피곤해요" ? ["피곤함(수면)"] : [])];
      for (const tg of tags) {
        if (!tagCyc.has(tg)) { tagCyc.set(tg, new Set()); tagDays.set(tg, []); }
        tagCyc.get(tg)!.add(p.cyc); tagDays.get(tg)!.push(p.sday);
      }
    }
    const rows = [...tagCyc.entries()].filter(([, cs]) => cs.size >= 2)
      .sort((a, b) => b[1].size - a[1].size || tagDays.get(b[0])!.length - tagDays.get(a[0])!.length).slice(0, 5)
      .map(([tg, cs]) => {
        const ds = tagDays.get(tg)!; const lo = Math.min(...ds), hi = Math.max(...ds);
        const when = hi - lo <= 4 ? `, 주로 ${s} ${lo === hi ? lo : `${lo}~${hi}`}일차` : "";
        return `${tg} ${cs.size}/${cycWithLogs.size}사이클(총 ${ds.length}일${when})`;
      });
    if (rows.length) facts.push(`[F1 반복 · ${s}] ${rows.join("; ")}.`);
  }

  // F2 계절별 에너지 (1=완전 방전 ~ 4=활력)
  const eTxt = SEASONS.map((s) => {
    const sc = daysBySeason(null, s).map((p) => p.energyScore).filter((x): x is number => x !== null);
    return sc.length >= 2 ? `${s} ${r1(avg(sc))}(${sc.length}일)` : null;
  }).filter(Boolean);
  const allE = placed.map((p) => p.energyScore).filter((x): x is number => x !== null);
  const baseE = avg(allE);
  if (eTxt.length) facts.push(`[F2 에너지 평균, 1=완전 방전~4=활력] ${eTxt.join(", ")}. 전체 평균 ${r1(baseE)}.`);

  // F3 다음 날 짝: 술·운동·피곤(수면)·수면 6시간 미만
  const byDay = new Map(placed.map((p) => [p.day, p]));
  const triggers: [string, (p: Placed) => boolean][] = [
    ["술 마신 다음 날", (p) => (p.etc ?? []).includes("술 마심")],
    ["운동한 다음 날", (p) => (p.etc ?? []).includes("운동함")],
    ["잠을 피곤하게 잔 날", (p) => p.sleep_quality === "피곤해요"],
    ["수면 6시간 미만인 날", (p) => p.sleep_hours !== null && Number(p.sleep_hours) < 6],
  ];
  for (const [name, fn] of triggers) {
    const sameDay = name.endsWith("날") && !name.includes("다음");
    const pairs = placed.filter(fn).map((p) => sameDay ? p : byDay.get(p.day + 1)).filter((x): x is Placed => !!x);
    const sc = pairs.map((p) => p.energyScore).filter((x): x is number => x !== null);
    const neg = pairs.filter((p) => (p.mood ?? []).some((m) => NEG_MOOD.has(m))).length;
    if (pairs.length >= 2 && sc.length >= 2 && baseE !== null)
      facts.push(`[F3 짝] ${name} 에너지 평균 ${r1(avg(sc))} (평소 ${r1(baseE)}), 부정 감정 ${neg}/${pairs.length}일. (n=${pairs.length})`);
  }

  // F4 직전 사이클 대비 (계절별 부정 감정 일수 / 기록 일수)
  if (prev >= 0) {
    const rows = SEASONS.map((s) => {
      const a = daysBySeason(cur, s), b = daysBySeason(prev, s);
      if (!a.length || !b.length) return null;
      const na = a.filter((p) => (p.mood ?? []).some((m) => NEG_MOOD.has(m))).length;
      const nb = b.filter((p) => (p.mood ?? []).some((m) => NEG_MOOD.has(m))).length;
      return `${s} 이번 ${na}/${a.length}일 vs 지난 ${nb}/${b.length}일`;
    }).filter(Boolean);
    if (rows.length) facts.push(`[F4 직전 대비 부정 감정 일수/기록 일수] ${rows.join("; ")}.`);
  }

  // F7 생리 강도·몸무게 (있을 때만)
  const inten = placed.filter((p) => p.period_intensity).map((p) => `${p.season === "겨울" ? `겨울 ${p.sday}일차` : p.season} ${p.period_intensity}`);
  if (inten.length >= 2) facts.push(`[F7 생리 강도 1~5] ${inten.slice(-8).join(", ")}.`);
  const wSeason = SEASONS.map((s) => { const w = daysBySeason(null, s).map((p) => p.weight).filter((x): x is number => x !== null).map(Number); return w.length ? `${s} ${r1(avg(w))}kg(${w.length}일)` : null; }).filter(Boolean);
  if (wSeason.length >= 2) facts.push(`[F7 몸무게] ${wSeason.join(", ")}.`);

  // F6 맥락 문장 (답변·메모 원문, 최근 30개)
  const ctx = placed.filter((p) => (p.tag_answer ?? "").trim() || (p.memo ?? "").trim()).slice(-30).map((p) => {
    const tags = [...(p.mood ?? []), ...(p.symptom ?? [])].slice(0, 4).join("·");
    const parts = [];
    if ((p.tag_answer ?? "").trim()) parts.push(`답변 "${p.tag_answer!.trim().slice(0, 160)}"`);
    if ((p.memo ?? "").trim()) parts.push(`메모 "${p.memo!.trim().slice(0, 160)}"`);
    return `- [${cycles[p.cyc].label} 사이클 · ${p.season} ${p.sday}일차${p.cyc === cur ? " · 이번 사이클" : ""}] ${tags ? `(${tags}) ` : ""}${parts.join(" / ")}`;
  });

  if (body.dry) return json({ facts, context: ctx, logs_used: placed.length });

  const prompt = `
당신은 이 사람의 몸과 마음의 리듬을 몇 달째 곁에서 지켜봐온 가장 가까운 친구예요.
'달의 기록'은 여성이 매일 기록한 몸 상태로 사이클의 리듬을 이해해, 나를 덜 탓하고 더 잘 돌보게 돕는 앱이에요.
핵심 메시지: "지치고 예민해지는 건 의지력 문제가 아니에요. 몸의 리듬이에요."

아래 【개인 사실】은 이 사람의 실제 기록을 코드로 계산한 결과예요. 이게 리포트의 유일한 근거예요.
계절: 겨울=생리기, 봄=여포기, 여름=배란기, 가을=황체기. "가을 2일차"는 가을이 시작된 지 2일째라는 뜻.

【개인 사실】
${facts.join("\n")}

【이 사람이 직접 쓴 말 (답변·메모)】
${ctx.length ? ctx.join("\n") : "없음"}

【할 일】
이 사람에게만 해당하는 "발견"을 최대 3개 고르세요. 누구에게나 할 수 있는 말(예: "가을엔 예민할 수 있어요")은 발견이 아니에요.
고르는 순서:
1) 여러 사이클에 반복된 것 (반복 횟수가 많을수록 우선)
2) 이 사람이 직접 쓴 말과 기록 패턴이 연결되는 것 (예: 답변에 쓴 상황이 에너지 저하와 같은 날에 겹침)
3) 직전 사이클과 달라진 것
근거가 부족하면 3개를 억지로 채우지 말고 개수를 줄이세요.

【규칙】
- evidence에는 【개인 사실】에 있는 숫자만 쓰세요. 숫자를 새로 만들거나 바꾸지 마세요.
- 호르몬 같은 일반 설명은 이 사람의 사실을 설명할 때만, 반 문장 이내로.
- "계절마다 한 문장" 식으로 나열하지 마세요.
- 날짜(예: 11/14)는 summary에만 쓰고, 나머지는 "가을 2~3일차"처럼 계절로 표현하세요.
- 의학적 진단·단정 금지. 칼로리 숫자·굶기·감량 압박 금지.
- 부드러운 존댓말, 오랜 친구 같은 말투.

【출력: JSON만, 코드블록 금지】
{
  "summary": "이번 사이클 길이·생리 기간을 날짜와 함께, 이번 사이클이 어땠는지 한두 문장",
  "discoveries": [
    { "title": "20자 이내, 이 사람만의 발견", "evidence": "근거 숫자를 담은 한 문장", "tip": "다음엔 이렇게 해보기, 구체적인 한 문장" }
  ],
  "next": "다음 사이클에서 이 사람의 반복 패턴이 나올 시기를 미리 알려주는 한 문장 (근거 없으면 null)",
  "encouragement": "이 사람이 직접 쓴 말을 하나 이상 구체적으로 언급하며 마무리하는 한두 문장",
  "diet": "식단·운동 두 문장. 몸무게 사실이 있으면 계절별 변화를 붓기 관점에서 안심시키기"
}
`;

  let rawText: string | null = null;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": claudeApiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 2048, messages: [{ role: "user", content: prompt }] }),
    });
    const out = await res.json();
    if (!res.ok) return json({ error: out.error?.message ?? "Claude API error", facts }, 500);
    rawText = out.content?.[0]?.text ?? null;
  } catch (e) {
    return json({ error: String(e), facts }, 500);
  }
  const clean = (rawText ?? "").replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
  let report: unknown = null;
  try { report = JSON.parse(clean); } catch { report = { raw: clean }; }

  // 비교용: 같은 생리 시작일의 기존 운영 리포트 (DB 저장분, 읽기만)
  const { data: old } = await db.from("cycle_reports").select("ai_analysis, feedback_rating, feedback_text, created_at")
    .eq("user_id", user_id).eq("period_start_date", periods[t].start_date).maybeSingle();

  return json({ period: periods[t], facts, context: ctx, report, old_report: old ?? null });
});
