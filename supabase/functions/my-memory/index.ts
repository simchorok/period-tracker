// my-memory — '내 기억' 화면: 회원이 자기 기억을 보고 숨기고 되돌리고 지운다 (기억 기획서 3-1, AI 없음)
// · 누구의 기억인지는 로그인 토큰에서만 정한다. 앱이 보낸 회원 번호는 받지 않는다
// · 앱은 user_memory를 직접 읽거나 쓰지 못한다(RLS). 모든 요청이 이 함수를 거친다
// · 기억 내용은 로그에 남기지 않는다
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { refreshMemoryDaily } from "../_shared/memory.ts";
import { canDelete, canHide, KINDS, toList, type Row } from "./core.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const res = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return res({ error: "Method not allowed" }, 405);
  try {
    const db = createClient(supabaseUrl, supabaseServiceKey);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return res({ error: "로그인이 필요해요." }, 401);
    const { data: auth, error: authError } = await db.auth.getUser(token);
    const uid = auth?.user?.id;
    if (authError || !uid) return res({ error: "로그인이 필요해요." }, 401);

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");

    const list = async () => {
      const { data, error } = await db.from("user_memory")
        .select("id, kind, key, summary, facts, evidence, status, source, hidden_by_user, updated_at")
        .eq("user_id", uid).in("kind", KINDS);
      if (error) throw error;
      return toList((data ?? []) as Row[]);
    };

    if (action === "list") {
      try { await refreshMemoryDaily(db, uid); } catch { /* 정리에 실패해도 있는 기억은 보여 줌 */ }
      return res({ items: await list() });
    }

    if (action === "delete_chat") {
      const { error } = await db.from("user_memory").delete()
        .eq("user_id", uid).eq("source", "chat").in("kind", KINDS.filter((kind) => canDelete({ kind, source: "chat" })));
      if (error) throw error;
      return res({ items: await list() });
    }

    if (["hide", "show", "delete"].includes(action)) {
      const id = String(body?.id ?? "");
      if (!UUID.test(id)) return res({ error: "요청이 올바르지 않아요." }, 400);
      const { data: row, error } = await db.from("user_memory").select("kind, source").eq("id", id).eq("user_id", uid).maybeSingle();
      if (error) throw error;
      if (!row) return res({ error: "이미 없는 기억이에요.", items: await list() }, 404);
      if (action === "delete" ? !canDelete(row) : !canHide(row)) return res({ error: "이 기억은 바꿀 수 없어요." }, 400);
      // updated_at은 '오늘 이미 정리했는지'를 가리는 데 쓰이므로 건드리지 않는다
      const q = action === "delete"
        ? db.from("user_memory").delete().eq("id", id).eq("user_id", uid)
        : db.from("user_memory").update({ hidden_by_user: action === "hide" }).eq("id", id).eq("user_id", uid);
      const { error: e2 } = await q;
      if (e2) throw e2;
      return res({ items: await list() });
    }

    return res({ error: "요청이 올바르지 않아요." }, 400);
  } catch (e) {
    console.error("[my-memory] 오류", (e as any)?.code ?? (e as any)?.name ?? "error");
    return res({ error: "잠시 후 다시 시도해 주세요." }, 500);
  }
});
