// 웹 푸시 발송 (기획서 I)
// - cron(10분마다, x-cron-secret): 저녁 기록 알림·아침 예보 알림을 조건에 맞는 사람에게 보낸다.
// - 아침(08:30) 시간대엔 여행 알림(기획서 K)이 있으면 그걸 먼저 보낸다.
// - 앱(로그인 사용자, {test:true}): 내 기기로 테스트 알림 1개 (하루 5번까지).
// 원칙: 하루 최대 1개(테스트 제외), 22~08시 미발송, 잠금화면에 건강 단어 0개(문구는 아래 고정 목록만),
//       앱을 오래 안 열면 빈도를 줄이고 30일이 넘으면 멈춘다, 가입 동의 5개가 없는 계정은 보내지 않는다.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CONTACT = "https://simchorok.github.io/period-tracker/";
const CONSENT_VERSION = "2026-12";
const CONSENT_KINDS = ["terms", "privacy", "sensitive", "overseas", "age14"];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const res = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// ── 문구: 제목은 늘 '달의 기록'. 생리·증상·기분·메모·예보 내용은 절대 넣지 않는다 ──
const TITLE = "달의 기록";
const MESSAGES: Record<string, string[]> = {
  evening: [
    "오늘 하루는 어땠어요? 🌙 30초면 남길 수 있어요",
    "오늘의 나를 한 줄만 남겨 둘까요",
    "하루 끝, 달에게 오늘 얘기해 줄래요?",
  ],
  morning: [
    "오늘의 예보가 도착했어요 ☀️",
    "오늘 내 달은 어떤지 볼까요",
  ],
  test: ["알림이 잘 도착했어요 🌙"],
  // 여행 알림(기획서 K): 일정 이름·생리·약 단어 없이 문만 두드린다. 내용은 앱을 연 뒤 홈 카드에서.
  trip_consult: ["다가오는 일정이 있어요. 미리 챙겨 볼까요? ✈️"],
  trip_pack: ["여행 준비, 미리 챙겨 볼까요? ✈️"],
};

// ── 한국 시간 ──
const KST_MS = 9 * 3600 * 1000;
function kstNow() {
  const d = new Date(Date.now() + KST_MS);
  return {
    date: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    dayIndex: Math.floor((Date.now() + KST_MS) / 86400000),
  };
}
function kstMidnightUtc(dateStr: string) {
  return new Date(Date.parse(dateStr + "T00:00:00Z") - KST_MS);
}
const addDaysStr = (ds: string, n: number) =>
  new Date(Date.parse(ds + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const WINDOW = 30; // 시간이 되면 30분 안에 한 번 (cron이 조금 늦어도 놓치지 않게)
const MORNING = toMin("08:30");

type Sub = { id: number; user_id: string; endpoint: string; p256dh: string; auth: string; fail_count: number };

async function loadKeys(db: ReturnType<typeof createClient>) {
  const { data, error } = await db.rpc("get_push_secrets");
  if (error || !data?.[0]?.vapid_keys) throw new Error("push secrets missing");
  const row = data[0];
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(row.vapid_keys), { extractable: false });
  return { vapidKeys, cronSecret: row.cron_secret as string | null };
}

// 한 사람에게 보내기: 기록 1줄 → 기기마다 전송 → 결과 반영
async function sendToUser(
  db: ReturnType<typeof createClient>,
  vapidKeys: CryptoKeyPair,
  userId: string,
  subs: Sub[],
  kind: string,
  dayIndex: number,
  msgKey?: string,
) {
  const { data: logRow, error: logErr } = await db.from("push_log")
    .insert({ user_id: userId, kind }).select("id").single();
  if (logErr || !logRow) { console.error("[send-push] log insert", logErr?.message); return false; }
  const list = MESSAGES[msgKey ?? kind] ?? MESSAGES.test;
  const body = list[dayIndex % list.length];
  const payload = JSON.stringify({ title: TITLE, body, kind, pid: logRow.id, url: `./?from=push&kind=${kind}&pid=${logRow.id}` });

  let anyOk = false;
  for (const s of subs) {
    try {
      // 메시지마다 새 암호화 키를 쓰도록 서버 객체를 매번 만든다
      const appServer = await webpush.ApplicationServer.new({ contactInformation: CONTACT, vapidKeys });
      await appServer.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
        .pushTextMessage(payload, { ttl: 4 * 3600, urgency: webpush.Urgency.Normal });
      anyOk = true;
      await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString(), fail_count: 0 }).eq("id", s.id);
    } catch (e) {
      const status = e instanceof webpush.PushMessageError ? e.response.status : 0;
      console.warn("[send-push] 전송 실패", status);
      if (status === 404 || status === 410 || s.fail_count + 1 >= 5) {
        await db.from("push_subscriptions").delete().eq("id", s.id); // 만료된 구독 정리
      } else {
        await db.from("push_subscriptions").update({ fail_count: s.fail_count + 1 }).eq("id", s.id);
      }
    }
  }
  await db.from("push_log").update({ ok: anyOk }).eq("id", logRow.id);
  return anyOk;
}

async function runCron(db: ReturnType<typeof createClient>, vapidKeys: CryptoKeyPair) {
  const now = kstNow();
  const midnight = kstMidnightUtc(now.date);
  const inMorning = now.minutes >= MORNING && now.minutes < MORNING + WINDOW;

  const { data: prefs } = await db.from("notification_prefs")
    .select("user_id, evening_on, evening_time, morning_on").eq("enabled", true);
  // 지금 시간대에 해당하는 사람과 종류 고르기
  const cand = new Map<string, string>();
  for (const p of prefs ?? []) {
    const ev = toMin(p.evening_time);
    if (p.evening_on && now.minutes >= ev && now.minutes < ev + WINDOW) cand.set(p.user_id, "evening");
    else if (p.morning_on && inMorning) cand.set(p.user_id, "morning");
  }
  // 여행 알림(아침 시간대만): 겹치면 출발 6주 전 상담 안내, 모든 챙길 일정은 1주 전 준비물. 아침·저녁 알림보다 우선.
  const tripDue = new Map<string, { id: number; notified: string[]; what: "consult" | "pack" }>();
  if (inMorning && (prefs?.length ?? 0) > 0) {
    const enabledIds = (prefs ?? []).map((p: { user_id: string }) => p.user_id);
    const { data: trips } = await db.from("trip_events")
      .select("id, user_id, start_date, overlap, notified")
      .eq("status", "kept").in("user_id", enabledIds)
      .gt("start_date", now.date).lte("start_date", addDaysStr(now.date, 42))
      .order("start_date", { ascending: true });
    for (const t of trips ?? []) {
      if (tripDue.has(t.user_id)) continue;
      const notified: string[] = t.notified ?? [];
      const overlaps = t.overlap === "yes" || t.overlap === "maybe";
      let what: "consult" | "pack" | null = null;
      if (overlaps && !notified.includes("consult")) what = "consult";
      else if (!notified.includes("pack") && t.start_date <= addDaysStr(now.date, 7)) what = "pack";
      if (what) tripDue.set(t.user_id, { id: t.id, notified, what });
    }
    for (const uid of tripDue.keys()) cand.set(uid, "trip");
  }

  if (cand.size === 0) return { checked: prefs?.length ?? 0, sent: 0 };
  const ids = [...cand.keys()];

  const [subsQ, consentQ, logQ, profQ, dailyQ] = await Promise.all([
    db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth, fail_count").in("user_id", ids),
    db.from("user_consents").select("user_id, kind").eq("version", CONSENT_VERSION).in("user_id", ids),
    db.from("push_log").select("user_id, sent_at").neq("kind", "test").in("user_id", ids)
      .gte("sent_at", new Date(Date.now() - 8 * 86400000).toISOString()),
    db.from("user_profiles").select("id, last_seen_at").in("id", ids),
    db.from("daily_logs").select("user_id").eq("log_date", now.date).in("user_id", ids),
  ]);

  const subsBy = new Map<string, Sub[]>();
  for (const s of (subsQ.data ?? []) as Sub[]) subsBy.set(s.user_id, [...(subsBy.get(s.user_id) ?? []), s]);
  const consentBy = new Map<string, Set<string>>();
  for (const c of consentQ.data ?? []) {
    if (!consentBy.has(c.user_id)) consentBy.set(c.user_id, new Set());
    consentBy.get(c.user_id)!.add(c.kind);
  }
  const lastPush = new Map<string, number>();
  for (const l of logQ.data ?? []) {
    const t = Date.parse(l.sent_at);
    if (t > (lastPush.get(l.user_id) ?? 0)) lastPush.set(l.user_id, t);
  }
  const seenBy = new Map<string, number>();
  for (const p of profQ.data ?? []) if (p.last_seen_at) seenBy.set(p.id, Date.parse(p.last_seen_at));
  const loggedToday = new Set((dailyQ.data ?? []).map((d: { user_id: string }) => d.user_id));

  let sent = 0;
  for (const [uid, kind] of cand) {
    const subs = subsBy.get(uid);
    if (!subs?.length) continue;
    if (CONSENT_KINDS.some((k) => !consentBy.get(uid)?.has(k))) continue;
    const last = lastPush.get(uid) ?? 0;
    if (last >= midnight.getTime()) continue; // 하루 최대 1개
    const seen = seenBy.get(uid) ?? 0;
    const seen0 = seenBy.get(uid) ?? 0;
    if (kind === "trip") {
      // 여행 알림은 날짜가 중요해서 빈도 줄이기는 적용하지 않는다(30일 넘게 안 연 사람만 멈춤)
      if (!seen0 || (Date.now() - seen0) / 86400000 >= 30) continue;
      const due = tripDue.get(uid)!;
      if (await sendToUser(db, vapidKeys, uid, subs, "trip", now.dayIndex, `trip_${due.what}`)) {
        sent++;
        await db.from("trip_events").update({ notified: [...due.notified, due.what] }).eq("id", due.id).eq("user_id", uid);
      }
      continue;
    }
    if (kind === "evening" && loggedToday.has(uid)) continue; // 오늘 이미 기록함
    if (kind === "morning" && seen >= midnight.getTime()) continue; // 오늘 이미 앱을 열었음
    // 오래 안 열면 줄이기: 7일+ → 3일에 한 번(주 2회꼴), 14일+ → 7일에 한 번, 30일+ → 멈춤
    const daysAway = seen ? (Date.now() - seen) / 86400000 : 999;
    if (daysAway >= 30) continue;
    if (daysAway >= 14 && Date.now() - last < 7 * 86400000) continue;
    if (daysAway >= 7 && Date.now() - last < 3 * 86400000) continue;
    if (await sendToUser(db, vapidKeys, uid, subs, kind, now.dayIndex)) sent++;
  }
  return { checked: prefs?.length ?? 0, candidates: cand.size, sent };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return res({ error: "method not allowed" }, 405);
  try {
    const db = createClient(supabaseUrl, supabaseServiceKey);
    const { vapidKeys, cronSecret } = await loadKeys(db);

    // 1) 예약 발송
    const cronHeader = req.headers.get("x-cron-secret");
    if (cronHeader) {
      if (!cronSecret || cronHeader !== cronSecret) return res({ error: "unauthorized" }, 401);
      return res(await runCron(db, vapidKeys));
    }

    // 2) 테스트 알림: 로그인한 본인 기기로만
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: authData } = await db.auth.getUser(token);
    const uid = authData?.user?.id;
    if (!uid) return res({ error: "unauthorized" }, 401);
    const body = await req.json().catch(() => ({}));
    if (body?.test !== true) return res({ error: "bad request" }, 400);

    const now = kstNow();
    const { count } = await db.from("push_log").select("id", { count: "exact", head: true })
      .eq("user_id", uid).eq("kind", "test").gte("sent_at", kstMidnightUtc(now.date).toISOString());
    if ((count ?? 0) >= 5) return res({ error: "test limit" }, 429);
    const { data: subs } = await db.from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth, fail_count").eq("user_id", uid);
    if (!subs?.length) return res({ error: "no subscription" }, 404);
    const ok = await sendToUser(db, vapidKeys, uid, subs as Sub[], "test", now.dayIndex);
    return res({ ok });
  } catch (e) {
    console.error("[send-push] 오류", e instanceof Error ? e.message : e);
    return res({ error: "server error" }, 500);
  }
});
