// generate-question — 오늘의 질문 v2 (작업 기획서 D) → [18]부터는 달이 대화 탭에서 먼저 건네는 첫 말
// 서버가 직접 기억(어제 대화 · 지난 같은 계절의 같은 태그와 그때 답 · 지난 리포트의 이 계절 돌봄 제안)을 읽고
// 코드가 질문 고리 하나를 고른 뒤 AI는 말로 풀기만 한다. 검사 → 1회 재시도 → 실패 시 코드 기본 질문.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadHidden, loadMemory, refreshMemoryDaily, type MemRow } from "../_shared/memory.ts";
import { buildQuestion, QMODEL, QENGINE, selfCheck } from "./question.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const claudeApiKey = Deno.env.get("ANTHROPIC_API_KEY")!;

// ── 사용량 한도 (서버 전용 ai_usage 테이블, consume_ai_quota RPC) ──
const QUESTION_DAILY_LIMIT = 20;
function kstDayStart(): string {
  const k = new Date(Date.now() + 9 * 3600_000);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - 9 * 3600_000).toISOString();
}
// 태그 한 개: 40자 이내, 줄바꿈·꺾쇠·백틱 없음
const isSafeTag = (t: unknown): t is string =>
  typeof t === "string" && t.trim().length > 0 && t.length <= 40 && !/[\r\n<>`]/.test(t);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const errorRes = (message: string, status: number) =>
  new Response(JSON.stringify({ error: message }), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const okRes = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  // 배포 검증: 배포된 질문 로직·상수의 지문(해시)만 돌려줌. 저장소 코드에서 같은 값을 계산해 비교
  if (req.method === "GET") return okRes({ engine: QENGINE, check: await selfCheck() });
  if (req.method !== "POST") return errorRes("Method not allowed", 405);

  try {
    // 앱은 user_id·log_date·top_tag·cycle_phase를 보낸다. 계절과 기억은 서버가 직접 계산하므로 cycle_phase는 쓰지 않음
    let body: { user_id?: string; log_date?: string; top_tag?: string };
    try { body = await req.json(); }
    catch { return errorRes("요청 데이터가 올바르지 않아요.", 400); }
    const { user_id, log_date, top_tag } = body;

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!user_id || !uuidRegex.test(user_id)) return errorRes("유효하지 않은 사용자예요.", 400);
    if (!log_date || !/^\d{4}-\d{2}-\d{2}$/.test(log_date)) return errorRes("날짜 형식이 올바르지 않아요.", 400);
    if (top_tag != null && !isSafeTag(top_tag)) return errorRes("태그 정보가 올바르지 않아요.", 400);

    const db = createClient(supabaseUrl, supabaseServiceKey);

    // ── 본인 확인: 로그인 토큰의 사용자와 요청한 user_id가 같을 때만 처리 ──
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return errorRes("로그인이 필요해요.", 401);
    const { data: authData, error: authError } = await db.auth.getUser(token);
    if (authError || !authData?.user) return errorRes("로그인이 필요해요.", 401);
    if (authData.user.id !== user_id) return errorRes("본인 기록만 이용할 수 있어요.", 403);

    const callAI = async (messages: { role: string; content: string }[]) => {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": claudeApiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: QMODEL, max_tokens: 3000, messages }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error?.message ?? "Claude API error");
      // 5.5 모델은 앞에 생각(thinking) 블록이 올 수 있어 텍스트 블록만 모아서 읽음
      return (out.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    };

    // ── 하루 한도: 서버 전용 사용량 테이블에 원자적으로 기록, 실패하면 되돌림 ──
    const { data: usageId, error: quotaError } = await db.rpc("consume_ai_quota", {
      p_user: user_id, p_kind: "question", p_limit: QUESTION_DAILY_LIMIT, p_since: kstDayStart(),
    });
    if (quotaError) return errorRes("서버 오류가 발생했습니다. 잠시 후 다시 시도해주세요.", 500);
    if (usageId === null) return errorRes("오늘 받을 수 있는 질문을 모두 받았어요. 내일 다시 만나요.", 429);
    const refund = () => db.from("ai_usage").delete().eq("id", usageId).then(() => {}, () => {});

    let r: Awaited<ReturnType<typeof buildQuestion>>;
    // 회원 메모리: 하루 한 번 원본에서 다시 맞추고(AI 없음) 읽기. 실패해도 질문은 그대로
    try { await refreshMemoryDaily(db, user_id); } catch { /* 무시 */ }
    const memory = await loadMemory(db, user_id).catch(() => [] as MemRow[]);
    let hidden: string[]; // 본인이 숨긴 기억. 못 읽으면 숨긴 것을 꺼낼 수 있어 만들지 않음
    try { hidden = await loadHidden(db, user_id); }
    catch { await refund(); return errorRes("질문 생성 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.", 500); }
    // 대화 말투(달과 이야기 첫 설정): 질문이 대화의 첫 말풍선이 되므로 같은 말투로 (작업 기획서 [18])
    const toneRow = memory.find((m) => m.kind === "persona" && m.key === "persona|tone");
    const tone = toneRow?.summary === "반말" ? "반말" : "존댓말";
    try { r = await buildQuestion(db, user_id, log_date, top_tag ?? null, callAI, { memory, hidden, tone }); }
    catch { await refund(); return errorRes("질문 생성 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.", 500); }
    if (!r) { await refund(); return errorRes("태그 정보가 없어요.", 400); }

    // 질문 저장 (답변은 나중에 앱이 저장)
    await db.from("daily_logs").upsert({ user_id, log_date, tag_question: r.question }, { onConflict: "user_id,log_date" });
    return okRes({ question: r.question, title: r.title || null });
  } catch {
    return errorRes("서버 오류가 발생했습니다. 잠시 후 다시 시도해주세요.", 500);
  }
});
