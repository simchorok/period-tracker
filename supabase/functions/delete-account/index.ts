// 회원 탈퇴: 로그인 계정(auth.users)까지 지워 모든 테이블이 연쇄 삭제되게 한다.
// (앱에서 기록 테이블만 지우면 카카오 로그인 정보·회원별 메모리·AI 이용 기록이 남는 문제 해결)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const res = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return res({ error: "method not allowed" }, 405);
  try {
    const db = createClient(supabaseUrl, supabaseServiceKey);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: authData, error: authError } = await db.auth.getUser(token);
    const uid = authData?.user?.id;
    if (authError || !uid) return res({ error: "unauthorized" }, 401);

    // 본인 확인용: 앱이 보낸 confirm 값이 있어야만 지운다(잘못된 호출 방지)
    const body = await req.json().catch(() => ({}));
    if (body?.confirm !== "delete-my-account") return res({ error: "confirm required" }, 400);

    const { error } = await db.auth.admin.deleteUser(uid);
    if (error) {
      console.error("[delete-account] 삭제 실패", error.message);
      return res({ error: "delete failed" }, 500);
    }
    return res({ ok: true });
  } catch (e) {
    console.error("[delete-account] 오류", e instanceof Error ? e.message : e);
    return res({ error: "server error" }, 500);
  }
});
