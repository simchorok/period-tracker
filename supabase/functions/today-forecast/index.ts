// today-forecast — 홈 '오늘의 예보' (작업 기획서 E, [20])
// 코드가 오늘 할 이야기 하나를 고르고(engine.ts: 어제 기록·이맘때 반복·돌봄·목표·지연 안내), 회원 메모리에서 이유 단서를 더해
// AI가 2~3줄로 풀어 준다. 앱은 하루 한 번 받아 저장해 두고 다시 부르지 않는다. 서버 한도는 하루 3회.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadHidden, loadMemory, refreshMemoryDaily, type MemRow } from "../_shared/memory.ts";
import { buildForecast, planForecast, planNeedsAI, forecastPrompt, lateLines, fCheck, FENGINE, FMODEL, type FLog, type FPeriod } from "./engine.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const claudeApiKey = Deno.env.get("ANTHROPIC_API_KEY")!;

const FORECAST_DAILY_LIMIT = 3;
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
function kstDayStart(): string {
  const k = new Date(Date.now() + 9 * 3600_000);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - 9 * 3600_000).toISOString();
}
const dayNum = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const errorRes = (message: string, status: number) =>
  new Response(JSON.stringify({ error: message }), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const okRes = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { ...corsHeaders, "Content-Type": "application/json" } });

// 배포 검증용 지문: 엔진 함수와 상수
const selfCheck = async () => {
  const dump = JSON.stringify({ f: [planForecast.toString(), forecastPrompt.toString(), lateLines.toString(), buildForecast.toString(), fCheck.toString()], c: { FENGINE, FMODEL, FORECAST_DAILY_LIMIT } });
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(dump)))].map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method === "GET") return okRes({ engine: FENGINE, check: await selfCheck() });
  if (req.method !== "POST") return errorRes("Method not allowed", 405);

  try {
    let body: { user_id?: string; date?: string };
    try { body = await req.json(); } catch { return errorRes("요청 데이터가 올바르지 않아요.", 400); }
    const { user_id, date } = body;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!user_id || !uuidRegex.test(user_id)) return errorRes("유효하지 않은 사용자예요.", 400);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return errorRes("날짜 형식이 올바르지 않아요.", 400);
    // 오늘(KST) 앞뒤 하루만 (기기 시간대 차이 허용)
    if (Math.abs(dayNum(date) - dayNum(kstToday())) > 1) return errorRes("오늘 예보만 받을 수 있어요.", 400);

    const db = createClient(supabaseUrl, supabaseServiceKey);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return errorRes("로그인이 필요해요.", 401);
    const { data: authData, error: authError } = await db.auth.getUser(token);
    if (authError || !authData?.user) return errorRes("로그인이 필요해요.", 401);
    if (authData.user.id !== user_id) return errorRes("본인 기록만 이용할 수 있어요.", 403);

    const { data: periods } = await db.from("period_records").select("start_date, end_date").eq("user_id", user_id).lte("start_date", date);
    const { data: logsRaw } = await db.from("daily_logs").select("log_date, mood, symptom, energy, memo, tag_question, tag_answer, sleep_quality, sleep_hours, weight, etc")
      .eq("user_id", user_id).lt("log_date", date).order("log_date", { ascending: true });
    const { data: reps } = await db.from("cycle_reports").select("ai_analysis").eq("user_id", user_id)
      .lte("created_at", `${date}T00:00:00+09:00`).order("created_at", { ascending: false }).limit(1);
    // 회원 메모리: 하루 한 번 원본에서 다시 맞추고(AI 없음) 읽기. 실패해도 예보는 기록만으로
    try { await refreshMemoryDaily(db, user_id); } catch { /* 무시 */ }
    const memory = await loadMemory(db, user_id).catch(() => [] as MemRow[]);
    const hidden = await loadHidden(db, user_id); // 본인이 숨긴 기억. 못 읽으면 만들지 않음(아래 catch → 앱이 다음에 다시 부름)
    const inp = { date, periods: (periods ?? []) as FPeriod[], logs: (logsRaw ?? []) as FLog[], report: reps?.[0]?.ai_analysis ?? null, memory, hidden };

    // AI가 필요 없는 경우(기록 없음·지연 안내·기록 부족)는 한도를 쓰지 않음
    const plan = planForecast(inp);
    if (!plan) return okRes({ lines: null, hook: "기록 없음", engine: FENGINE });
    const noAI = !planNeedsAI(plan);

    let usageId: string | null = null;
    if (!noAI) {
      const { data, error } = await db.rpc("consume_ai_quota", { p_user: user_id, p_kind: "forecast", p_limit: FORECAST_DAILY_LIMIT, p_since: kstDayStart() });
      if (error) return errorRes("서버 오류가 발생했습니다. 잠시 후 다시 시도해주세요.", 500);
      if (data === null) return errorRes("오늘 예보는 이미 받았어요.", 429);
      usageId = data;
    }
    const refund = () => usageId ? db.from("ai_usage").delete().eq("id", usageId).then(() => {}, () => {}) : Promise.resolve();

    const callAI = async (messages: { role: string; content: string }[]) => {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": claudeApiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: FMODEL, max_tokens: 3000, messages }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error?.message ?? "Claude API error");
      // 5.5 모델은 앞에 생각(thinking) 블록이 올 수 있어 텍스트 블록만 모아서 읽음
      return (out.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    };
    let r;
    try { r = await buildForecast(inp, callAI, plan); }
    catch { await refund(); return errorRes("예보를 만드는 중 오류가 발생했어요.", 500); }
    if (!r) { await refund(); return okRes({ lines: null, hook: "기록 없음", engine: FENGINE }); }
    return okRes({ lines: r.lines, hook: r.hook, tag: r.tag, tops: r.tops ?? [], season: r.season, engine: r.engine, nochat: r.nochat });
  } catch {
    return errorRes("서버 오류가 발생했습니다. 잠시 후 다시 시도해주세요.", 500);
  }
});
