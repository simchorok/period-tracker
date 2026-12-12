/* 달의 기록 — 여행 일정 미리 알림 (기획서 K)
   - 달력 탭 '✈ 여행 +'에서 여행을 직접 등록하면 달력에 ✈로 표시한다.
   - 아이폰 캘린더 연결(단축어)은 2026-12-12 사용자 결정으로 뺐다 → 스토어 앱 때 캘린더 직접 읽기로.
     (예전에 가져온 후보가 남아 있으면 "이 일정 챙길까요?"로 묻는 코드는 그대로 둔다)
   - 챙길 일정이 생리 예정일과 겹치면 출발 6주 전부터 상담 안내, 모든 일정은 1주 전부터 준비물 안내.
   - 의료 문구는 아래 고정 문구만 쓴다(약 이름·용량·복용법은 말하지 않음). */

let _trips = [];          // trip_events 행
let tripDaySet = new Set(); // 달력 ✈️ 표시용 날짜

const TRIP_CONSULT_LEAD = 42; // 출발 6주 전부터 상담 안내
const TRIP_PACK_LEAD = 7;     // 출발 1주 전부터 준비물
const TRIP_CONSULT_MARGIN = 10; // 상담 마감 = 예정일 - 10일 (미루는 약은 보통 예정일 최소 7일 전 시작 + 여유 3일)

/* ── 겹침 계산: 앱의 예측(평균 주기)을 그대로 쓴다 ── */
function tripOverlap(trip, records) {
  if (!records || !records.length) return { overlap: 'unknown', periodStart: null, consultBy: null };
  const s = [...records].sort((a, b) => (a.start > b.start ? 1 : -1));
  const last = s[s.length - 1];
  const cycle = calcAvgCycle(records);
  const near0 = addDays(trip.start_date, -2), near1 = addDays(trip.end_date, 2);
  for (let i = 1; i <= 40; i++) {
    const ns = addDays(last.start, cycle * i);
    const ne = addDays(ns, DEFAULT_DURATION - 1);
    if (ns > near1) break;
    if (ne < near0) continue;
    const hit = ns <= trip.end_date && ne >= trip.start_date;
    return { overlap: hit ? 'yes' : 'maybe', periodStart: ns, consultBy: addDays(ns, -TRIP_CONSULT_MARGIN) };
  }
  return { overlap: 'no', periodStart: null, consultBy: null };
}

function _daysBetween(a, b) { // b - a (일)
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
function _md(ds) { const [, m, d] = ds.split('-'); return `${Number(m)}월 ${Number(d)}일`; }
function _range(t) { return t.start_date === t.end_date ? _md(t.start_date) : `${_md(t.start_date)} ~ ${_md(t.end_date)}`; }
function _hideKey(id, stage) { return `trip_hide_${currentUser ? currentUser.id : 'anon'}_${id}_${stage}`; }

/* ── 불러오기 ── */
async function tripsInit() {
  if (!currentUser) return;
  try {
    const { data, error } = await sb.from('trip_events')
      .select('id, source, title, start_date, end_date, status, overlap, consult_by')
      .gte('end_date', getTodayStr()).neq('status', 'dismissed')
      .order('start_date', { ascending: true }).limit(50);
    if (error) throw error;
    _trips = data || [];
  } catch (e) {
    console.warn('[trips] 불러오기 실패:', e && e.message);
    return;
  }
  await _syncOverlaps();
  tripsRender();
}

// 챙길 일정의 겹침·상담 마감일을 서버에 맞춰 둔다(아침 알림이 이 값을 쓴다)
async function _syncOverlaps() {
  const records = loadRecords();
  for (const t of _trips) {
    if (t.status !== 'kept') continue;
    const o = tripOverlap(t, records);
    if (o.overlap !== t.overlap || (o.consultBy || null) !== (t.consult_by || null)) {
      const { error } = await sb.rpc('update_trip_event', { p_id: t.id, p_status: null, p_overlap: o.overlap, p_consult_by: o.consultBy });
      if (!error) { t.overlap = o.overlap; t.consult_by = o.consultBy; }
    }
  }
}

async function tripAnswer(id, status) {
  const t = _trips.find((x) => x.id === id);
  if (!t) return;
  const o = tripOverlap(t, loadRecords());
  const { error } = await sb.rpc('update_trip_event', {
    p_id: id, p_status: status,
    p_overlap: status === 'kept' ? o.overlap : null,
    p_consult_by: status === 'kept' ? o.consultBy : null,
  });
  if (error) { showToast('잠시 뒤 다시 시도해 주세요'); return; }
  if (status === 'dismissed') {
    _trips = _trips.filter((x) => x.id !== id);
  } else {
    t.status = 'kept'; t.overlap = o.overlap; t.consult_by = o.consultBy;
    showToast('챙길게요 ✈️ 달력에 표시했어요');
  }
  tripsRender();
}

function tripHideStage(id, stage) {
  localStorage.setItem(_hideKey(id, stage), '1');
  tripsRender();
}

/* ── 홈 카드 + 달력 표시 ── */
function tripsRender() {
  // 달력 ✈️
  tripDaySet = new Set();
  for (const t of _trips) {
    if (t.status !== 'kept') continue;
    for (let d = t.start_date, n = 0; d <= t.end_date && n < 60; d = addDays(d, 1), n++) tripDaySet.add(d);
  }
  if (document.getElementById('tab-calendar')?.classList.contains('active') && typeof renderCalendar === 'function') renderCalendar();

  // 홈: 여행은 따로 카드 없이 오늘의 예보 안 한 줄(작업 기획서 Q). 누르면 여행 시트
  const line = document.getElementById('trip-line');
  if (!line) return;
  _tripItems = _tripActiveItems();
  if (!_tripItems.length) { line.innerHTML = ''; if (typeof insightSync === 'function') insightSync(); return; }
  const it = _tripItems[0];
  const more = _tripItems.length > 1 ? ` 외 ${_tripItems.length - 1}건` : '';
  line.innerHTML = `<button type="button" class="ins-trip" onclick="tripOpenDetail(0)">
      <span class="ins-trip-ic" aria-hidden="true">${TRIP_PLANE}</span>
      <span class="ins-trip-tx"><span class="ins-trip-t">${it.lineT}${more}</span><span class="ins-trip-s">${it.lineS}</span></span>
      <svg class="ins-trip-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
    </button>`;
  if (typeof insightSync === 'function') insightSync();
}

const TRIP_PLANE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 13.5L3 11l1.5-1.5 8 1 4-4c.8-.8 2.2-.8 3 0s.8 2.2 0 3l-4 4 1 8L15 23l-2.5-7.5-3 3V21L8 22.5l-1-3.5-3.5-1L5 16.5h2l3-3z"/></svg>';
const TRIP_TELL = [
  '담배를 피우는지 (특히 35세 이상)',
  '혈전·뇌졸중·심장질환을 앓았거나 가족 중에 있는지',
  '편두통, 고혈압, 간 질환이 있는지',
  '지금 먹는 약 (항생제·뇌전증약·세인트존스워트 등은 영향을 줄 수 있어요)',
  '수유 중이거나 최근·곧 수술이 있는지',
  '장거리 비행이 있는지',
  '이미 피임약을 먹고 있다면 그 약으로 조절할 수 있는지',
];
let _tripItems = [];

// 지금 알려 줄 여행: 캘린더에서 찾은 일정(확인 대기) · 상담(겹칠 때, 출발 6주 전부터) · 준비물(출발 1주 전부터)
function _tripActiveItems() {
  const today = getTodayStr();
  const out = [];
  for (const t of _trips) {
    const title = escapeHtml(t.title || '여행');
    if (t.status === 'pending') {
      out.push({ t, pending: true, lineT: `${title} · ${_md(t.start_date)}부터`, lineS: '캘린더에서 찾은 일정이에요. 챙길까요?' });
      continue;
    }
    if (t.status !== 'kept' || t.start_date <= today) continue;
    const left = _daysBetween(today, t.start_date);
    const overlaps = t.overlap === 'yes' || t.overlap === 'maybe';
    const consult = overlaps && left <= TRIP_CONSULT_LEAD && !localStorage.getItem(_hideKey(t.id, 'consult'));
    const pack = left <= TRIP_PACK_LEAD && !localStorage.getItem(_hideKey(t.id, 'pack'));
    if (!consult && !pack) continue;
    const head = t.overlap === 'yes' ? '생리 예정일과 겹쳐요' : '생리 예정일과 겹칠 수 있어요';
    out.push({ t, consult, pack, overlaps, left, head,
      lineT: `${title} · ${_md(t.start_date)}부터`,
      lineS: consult ? head : `출발 ${left}일 전 · 챙길 것을 확인해요` });
  }
  return out.slice(0, 3);
}

// 여행 시트: 한 여행씩, 여러 개면 다음 여행으로 넘김
function tripOpenDetail(i) {
  const it = _tripItems[i];
  if (!it) { tripCloseSheet(); return; }
  const t = it.t;
  const el = _tripSheetEl();
  const today = getTodayStr();
  const title = escapeHtml(t.title || '여행');
  const dots = _tripItems.length > 1 ? `<div class="ts-dots">${_tripItems.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>` : '';
  const head = `<div class="ts-head"><span class="ts-ic" aria-hidden="true">${TRIP_PLANE}</span>
      <div><div class="ts-t">${title}</div><div class="ts-d">${_range(t)}${it.left ? ` · 출발 ${it.left}일 전` : ''}</div></div></div>`;
  let body = '', btns = '';
  if (it.pending) {
    body = `<p class="ts-p" style="margin-top:16px">이 일정 챙길까요? 생리 예정일과 겹치는지 보고 미리 알려 드릴게요.</p>`;
    btns = `<button class="ts-ghost" onclick="tripAnswer(${t.id}, 'dismissed');tripNext(${i})">아니요</button><button class="ts-solid" onclick="tripAnswer(${t.id}, 'kept');tripNext(${i})">챙길게요</button>`;
  } else {
    const uncertain = loadRecords().length < 4;
    if (it.overlaps) body += `<span class="ts-badge"><i></i>${it.head}</span>`;
    if (it.consult) {
      const by = t.consult_by && t.consult_by >= today;
      body += `<div class="ts-sec"><div class="ts-k">미루고 싶다면</div>
        <div class="ts-h">${by ? `${_md(t.consult_by)}까지 약사·의사와 상담해 보세요` : '상담할 시간이 짧아요'}</div>
        <p class="ts-p">${by ? '생리를 미루는 약은 보통 예정일 며칠 전부터 먹어야 해서, 미리 물어보는 게 좋아요.' : '미루고 싶다면 가까운 약국·병원에 먼저 물어보세요.'}${uncertain ? '<br><span class="trip-note">기록이 적어서 예측이 아직 흔들려요.</span>' : ''}</p>
        <details class="ts-more"><summary>상담할 때 꼭 말할 것 ${TRIP_TELL.length}가지</summary><ul>${TRIP_TELL.map(x => `<li>${x}</li>`).join('')}</ul></details>
      </div>`;
    }
    if (it.pack) {
      const items = it.overlaps
        ? ['생리용품 넉넉히', '평소 먹는 진통제', '여분 속옷·위생용품', '상비약 (소화제·밴드)', '충전기·보조배터리']
        : ['여분 속옷·위생용품', '상비약 (소화제·밴드·진통제)', '생리용품 조금 (혹시 모르니까)', '충전기·보조배터리'];
      body += `<div class="ts-sec"><div class="ts-k">챙길 것</div><ul class="ts-list">${items.map(x => `<li><i></i>${x}</li>`).join('')}</ul></div>`;
    }
    if (it.consult) body += `<p class="ts-disc">달의 기록은 의료 조언을 하지 않아요. 약은 반드시 약사·의사와 상담한 뒤 결정하세요.</p>`;
    const stage = it.pack ? 'pack' : 'consult';
    const done = it.pack ? '다 챙겼어요' : '확인했어요';
    btns = `<button class="ts-ghost" onclick="tripNext(${i})">닫기</button><button class="ts-solid" onclick="tripDone(${i}, '${stage}')">${done}</button>`;
  }
  el.innerHTML = `<div class="sheet ts-sheet"><div class="sheet-grip"></div>${head}${body}<div class="ts-btns">${btns}</div>${dots}</div>`;
  el.classList.add('open');
}
function tripNext(i) {
  if (i + 1 < _tripItems.length) tripOpenDetail(i + 1); else tripCloseSheet();
}
// 확인했어요/다 챙겼어요: 그 단계를 숨김. 준비물 단계에서 누르면 상담 안내도 함께 끝낸 것으로 본다
function tripDone(i, stage) {
  const it = _tripItems[i];
  if (!it) return;
  if (stage === 'pack' && it.consult) localStorage.setItem(_hideKey(it.t.id, 'consult'), '1');
  const rest = _tripItems.length - i - 1;
  tripHideStage(it.t.id, stage);
  if (rest > 0) tripOpenDetail(_tripItems.length - rest); else tripCloseSheet();
}

/* ── 앱에서 직접 여행 일정 등록 ── */
function _tripSheetEl() {
  let el = document.getElementById('trip-sheet');
  if (!el) {
    el = document.createElement('div');
    el.id = 'trip-sheet';
    el.className = 'sheet-backdrop';
    el.addEventListener('click', (e) => { if (e.target === el) tripCloseSheet(); });
    (document.querySelector('.app-shell') || document.getElementById('app-main') || document.body).appendChild(el);
  }
  return el;
}
function tripCloseSheet() {
  const el = document.getElementById('trip-sheet');
  if (el) el.classList.remove('open');
}

function tripOpenSheet() {
  if (!currentUser) return;
  const el = _tripSheetEl();
  const today = getTodayStr();
  const kept = _trips.filter((t) => t.status === 'kept' && t.end_date >= today);
  const list = kept.length
    ? `<div class="trip-mine">${kept.map((t) => `
        <div class="trip-row">
          <span class="trip-row-tx"><span class="trip-row-t">✈ ${escapeHtml(t.title || '여행')}</span>
            <span class="trip-row-s">${_range(t)} · ${t.source === 'app' ? '직접 등록' : '아이폰 캘린더'}</span></span>
          ${t.source === 'app' ? `<button class="trip-row-del" onclick="tripDelete(${t.id})" aria-label="삭제">삭제</button>` : ''}
        </div>`).join('')}</div>`
    : '';
  el.innerHTML = `<div class="sheet push-sheet"><div class="sheet-grip"></div>
    <div class="sheet-title">여행 일정</div>
    <div class="sheet-sub">생리 예정일과 겹치면 미리 알려 드려요.</div>
    ${list}
    <div class="field"><label for="trip-title">이름 <span class="field-hint">선택</span></label>
      <input type="text" id="trip-title" class="trip-input" maxlength="40" placeholder="여행"></div>
    <div class="field"><label for="trip-start">출발일</label><input type="date" id="trip-start" min="${today}"></div>
    <div class="field"><label for="trip-end">돌아오는 날</label><input type="date" id="trip-end" min="${today}"></div>
    <div class="push-actions"><button class="btn solid" onclick="tripAdd()">추가하기</button></div>
    <button class="sheet-cancel" onclick="tripCloseSheet()">닫기</button>
  </div>`;
  el.classList.add('open');
  const s = document.getElementById('trip-start'), e = document.getElementById('trip-end');
  s.addEventListener('change', () => { if (!e.value || e.value < s.value) e.value = s.value; e.min = s.value; });
}

async function tripAdd() {
  const title = (document.getElementById('trip-title').value || '').trim();
  const start = document.getElementById('trip-start').value;
  const end = document.getElementById('trip-end').value || start;
  if (!start) { showToast('출발일을 골라 주세요'); return; }
  if (end < start) { showToast('돌아오는 날이 출발일보다 빨라요'); return; }
  const { data: id, error } = await sb.rpc('add_trip_event', { p_title: title || null, p_start: start, p_end: end });
  if (error || !id) { showToast('저장하지 못했어요. 잠시 뒤 다시 시도해 주세요'); return; }
  const t = { id, source: 'app', title: title || '여행', start_date: start, end_date: end, status: 'kept', overlap: 'unknown', consult_by: null };
  const o = tripOverlap(t, loadRecords());
  const { error: e2 } = await sb.rpc('update_trip_event', { p_id: id, p_status: null, p_overlap: o.overlap, p_consult_by: o.consultBy });
  if (!e2) { t.overlap = o.overlap; t.consult_by = o.consultBy; }
  _trips.push(t);
  _trips.sort((a, b) => (a.start_date > b.start_date ? 1 : -1));
  tripsRender();
  tripCloseSheet();
  showToast(o.overlap === 'yes' || o.overlap === 'maybe' ? '추가했어요. 생리 예정일과 겹칠 수 있어서 홈에 안내를 띄웠어요' : '추가했어요 ✈ 출발 1주 전에 챙길 것을 알려 드릴게요');
}

async function tripDelete(id) {
  if (!confirm('이 여행 일정을 지울까요?')) return;
  const { error } = await sb.rpc('delete_trip_event', { p_id: id });
  if (error) { showToast('잠시 뒤 다시 시도해 주세요'); return; }
  _trips = _trips.filter((x) => x.id !== id);
  tripsRender();
  tripOpenSheet();
}

function tripsOnSignOut() { _trips = []; _tripItems = []; tripDaySet = new Set(); const l = document.getElementById('trip-line'); if (l) l.innerHTML = ''; }

// 기록이 바뀌면(생리 시작일 저장 등) 예측이 달라지므로 겹침을 다시 계산한다
let _tripSyncTimer = null;
function tripsOnRecordsChanged() {
  if (!currentUser || !_trips.length) return;
  clearTimeout(_tripSyncTimer);
  _tripSyncTimer = setTimeout(() => { _syncOverlaps().then(tripsRender).catch(() => {}); }, 800);
}
