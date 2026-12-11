// 외부 캘린더 일정 받기 (기획서 K, 1단계: 아이폰 단축어)
// - 단축어가 매일 POST { token, data } 로 앞으로의 일정을 보낸다.
//   data는 한 줄에 일정 하나: "YYYY-MM-DD;YYYY-MM-DD;제목" (시작일;종료일;제목)
// - 연결 코드(token)는 해시로만 대조한다. 로그인 없이 부르므로 코드 말고는 아무것도 믿지 않는다.
// - 여행 같은 일정(키워드 또는 2일 이상)만 trip_events에 후보로 저장하고, 나머지는 저장·기록하지 않고 버린다.
// - 일정 제목은 로그에 남기지 않는다. AI로 보내지 않는다.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CONSENT_VERSION = "2026-12";
const CONSENT_KINDS = ["terms", "privacy", "sensitive", "overseas", "age14"];

const MAX_BODY = 200_000;   // 바이트
const MAX_LINES = 500;
const HORIZON_DAYS = 120;   // 앞으로 이 기간 안의 일정만
const MIN_INTERVAL_MS = 60_000; // 같은 연결로 1분에 한 번까지

const res = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

// 여행으로 볼 단어(대소문자 무시). 2일 이상 이어지는 일정은 단어가 없어도 후보.
const TRIP_WORDS = [
  "여행", "휴가", "출장", "비행", "항공", "공항", "호텔", "숙소", "펜션", "리조트", "캠핑", "글램핑",
  "체크인", "체크아웃", "워크숍", "워크샵", "엠티", "수학여행", "해외", "제주", "바다", "워터파크", "수영장", "온천",
  "에어비앤비", "airbnb", "trip", "travel", "flight", "vacation", "holiday", "hotel", "✈", "🛫", "🏝", "🏖",
];

const KST_MS = 9 * 3600 * 1000;
const kstToday = () => new Date(Date.now() + KST_MS).toISOString().slice(0, 10);
const addDays = (ds: string, n: number) => new Date(Date.parse(ds + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isTrip(title: string, start: string, end: string) {
  if (end > start) return true;
  const t = title.toLowerCase();
  return TRIP_WORDS.some((w) => t.includes(w.toLowerCase()));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return res({ error: "method not allowed" }, 405);
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return res({ error: "too large" }, 413);
    let body: { token?: unknown; data?: unknown };
    try { body = JSON.parse(raw); } catch { return res({ error: "bad request" }, 400); }
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!/^dk_[0-9a-f]{64}$/.test(token)) return res({ error: "unauthorized" }, 401);

    const db = createClient(supabaseUrl, supabaseServiceKey);
    const { data: link } = await db.from("calendar_links")
      .select("user_id, last_sync_at").eq("token_hash", await sha256Hex(token)).maybeSingle();
    if (!link) return res({ error: "unauthorized" }, 401);
    if (link.last_sync_at && Date.now() - Date.parse(link.last_sync_at) < MIN_INTERVAL_MS) {
      return res({ error: "too many requests" }, 429);
    }
    const uid = link.user_id as string;

    const { data: consents } = await db.from("user_consents").select("kind")
      .eq("user_id", uid).eq("version", CONSENT_VERSION);
    const have = new Set((consents ?? []).map((c: { kind: string }) => c.kind));
    if (CONSENT_KINDS.some((k) => !have.has(k))) return res({ error: "consent required" }, 403);

    await db.from("calendar_links").update({ last_sync_at: new Date().toISOString() }).eq("user_id", uid);

    // 일정 읽기 → 여행 후보만 남기기
    const today = kstToday();
    const until = addDays(today, HORIZON_DAYS);
    const text = typeof body.data === "string" ? body.data : "";
    const lines = text.split(/\r?\n/).slice(0, MAX_LINES);
    let received = 0;
    const found = new Map<string, { title: string; start: string; end: string }>();
    for (const line of lines) {
      const a = line.indexOf(";"), b = a < 0 ? -1 : line.indexOf(";", a + 1);
      if (b < 0) continue;
      const start = line.slice(0, a).trim(), end0 = line.slice(a + 1, b).trim();
      const title = line.slice(b + 1).trim().replace(/[\u0000-\u001f]/g, " ").slice(0, 100);
      if (!validDate(start) || !validDate(end0)) continue;
      received++;
      const end = end0 < start ? start : end0;
      if (end < today || start > until) continue;
      if (!title || !isTrip(title, start, end)) continue;
      const key = await sha256Hex(`${uid}|${title}|${start}|${end}`);
      found.set(key, { title, start, end });
    }

    const { data: existing } = await db.from("trip_events")
      .select("id, ext_key").eq("user_id", uid).eq("source", "apple").gte("end_date", today);
    const existingKeys = new Set((existing ?? []).map((e: { ext_key: string }) => e.ext_key));

    const toInsert = [...found].filter(([k]) => !existingKeys.has(k)).map(([k, v]) => ({
      user_id: uid, source: "apple", ext_key: k, title: v.title, start_date: v.start, end_date: v.end,
    }));
    if (toInsert.length) {
      const { error } = await db.from("trip_events").insert(toInsert);
      if (error) console.error("[calendar-ingest] insert", error.code);
    }
    // 캘린더에서 사라지거나 바뀐 일정은 지운다. 단, 아무 일정도 못 받았으면(권한 문제 등) 지우지 않는다.
    let removed = 0;
    if (received > 0) {
      const gone = (existing ?? []).filter((e: { ext_key: string }) => !found.has(e.ext_key)).map((e: { id: number }) => e.id);
      if (gone.length) {
        await db.from("trip_events").delete().in("id", gone).eq("user_id", uid);
        removed = gone.length;
      }
    }
    return res({ ok: true, received, trips: found.size, added: toInsert.length, removed });
  } catch (e) {
    console.error("[calendar-ingest] 오류", e instanceof Error ? e.name : "unknown");
    return res({ error: "server error" }, 500);
  }
});
