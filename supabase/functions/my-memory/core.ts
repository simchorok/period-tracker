// '내 기억' 화면에 보여 줄 모양으로 바꾸기 (AI 없음)
export type Row = {
  id: string; kind: string; key: string; summary: string; facts: any; evidence: any;
  status: string; source: string; hidden_by_user: boolean; updated_at: string;
};
export type Item = {
  id: string; group: string; text: string; care: string | null; from: "기록" | "메모" | "리포트" | "대화";
  count: number; dates: string[]; hidden: boolean; past: boolean; can_hide: boolean; can_delete: boolean;
};

// 목표(마이페이지)·말투(대화 설정)·대화 결은 따로 관리하므로 여기서는 다루지 않는다
export const KINDS = ["flow", "pattern", "cause", "care_result", "stmt", "signal", "said"];
const GROUP: Record<string, string> = {
  flow: "나의 흐름", pattern: "나의 흐름", cause: "이유", care_result: "해 본 돌봄", stmt: "나에 대해", signal: "몸 신호", said: "달이 한 말",
};
const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);

// 주기 평균은 예정일 계산의 바탕이라 숨길 수 없다
export const canHide = (r: { kind: string }) => KINDS.includes(r.kind) && r.kind !== "flow";
// 기록에서 나온 기억은 지워도 다시 생길 수 있어, 대화에서 생긴 것만 지운다
export const canDelete = (r: { kind: string; source: string }) => canHide(r) && r.source === "chat";

export function toItem(r: Row): Item {
  const ev = r.evidence ?? {};
  const raw = Array.isArray(ev.dates) ? ev.dates : r.kind === "said" && ev.period_start ? [ev.period_start] : [];
  const dates = [...new Set((raw as unknown[]).filter(isDate))].sort() as string[];
  const from = r.source === "chat" ? "대화" : r.kind === "said" ? "리포트" : r.kind === "flow" || r.kind === "pattern" ? "기록" : "메모";
  return {
    id: r.id, group: GROUP[r.kind], text: r.summary, care: r.kind === "said" && r.facts?.care ? String(r.facts.care) : null, from,
    count: r.kind === "pattern" ? Number(r.facts?.days) || dates.length : dates.length,
    dates: dates.slice(-12), hidden: r.hidden_by_user, past: r.status !== "active", can_hide: canHide(r), can_delete: canDelete(r),
  };
}

export function toList(rows: Row[]): Item[] {
  const last = (r: Row) => toItem(r).dates.slice(-1)[0] ?? "";
  return rows.filter((r) => KINDS.includes(r.kind) && String(r.summary ?? "").trim())
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || last(b).localeCompare(last(a)) || (a.key < b.key ? -1 : 1))
    .map(toItem);
}
