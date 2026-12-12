/* 달의 기록 — 외부 캘린더 일정 가져와 미리 알림 (기획서 K, 1단계: 아이폰 단축어)
   - 단축어가 매일 캘린더 일정을 서버(calendar-ingest)로 보내면, 서버가 여행 같은 일정만 후보로 저장한다.
   - 앱은 후보를 "이 일정 챙길까요?"로 묻고, [챙길게요]만 달력에 ✈️로 표시한다.
   - 챙길 일정이 생리 예정일과 겹치면 출발 6주 전부터 상담 안내, 모든 일정은 1주 전부터 준비물 안내.
   - 의료 문구는 아래 고정 문구만 쓴다(약 이름·용량·복용법은 말하지 않음). */

// 운영자가 만든 단축어의 iCloud 공유 링크. 비어 있으면 '준비 중'으로 보인다.
const TRIP_SHORTCUT_URL = '';

let _trips = [];          // trip_events 행
let tripDaySet = new Set(); // 달력 ✈️ 표시용 날짜
let _calLink = null;      // { connected, created_at, last_sync_at }
let _calNewCode = '';     // 방금 만든 연결 코드(시트에서 한 번만 보여 줌)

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
  calRenderRow();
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

  const box = document.getElementById('trip-cards');
  if (!box) return;
  const today = getTodayStr();
  const records = loadRecords();
  const uncertain = records.length < 4;
  const cards = [];

  for (const t of _trips) {
    const title = escapeHtml(t.title || '여행');
    if (t.status === 'pending') {
      if (cards.length >= 3) continue;
      cards.push(`<div class="h-insight trip-card">
        <div class="h-ins-k">✈️ 캘린더에서 찾은 일정</div>
        <div class="trip-t">${title}</div>
        <div class="trip-d">${_range(t)}</div>
        <p class="trip-p">이 일정 챙길까요? 생리 예정일과 겹치는지 보고 미리 알려 드릴게요.</p>
        <div class="trip-actions">
          <button class="btn solid" onclick="tripAnswer(${t.id}, 'kept')">챙길게요</button>
          <button class="sheet-cancel" onclick="tripAnswer(${t.id}, 'dismissed')">아니요</button>
        </div>
      </div>`);
      continue;
    }
    if (t.status !== 'kept' || t.start_date <= today) continue;
    const left = _daysBetween(today, t.start_date);
    const overlaps = t.overlap === 'yes' || t.overlap === 'maybe';

    // 상담 안내: 겹칠 때, 출발 6주 전부터
    if (overlaps && left <= TRIP_CONSULT_LEAD && !localStorage.getItem(_hideKey(t.id, 'consult'))) {
      const head = t.overlap === 'yes' ? '생리 예정일과 겹쳐요' : '생리 예정일과 겹칠 수 있어요';
      const by = t.consult_by && t.consult_by >= today
        ? `미루고 싶다면 <b>${_md(t.consult_by)}까지</b> 약사·의사와 상담해 보세요.`
        : '상담할 시간이 짧아요. 미루고 싶다면 가까운 약국·병원에 먼저 물어보세요.';
      cards.push(`<div class="h-insight trip-card">
        <div class="h-ins-k">✈️ ${title} · ${_range(t)}</div>
        <div class="trip-t">${head}</div>
        <p class="trip-p">${by}${uncertain ? '<br><span class="trip-note">기록이 적어서 예측이 아직 흔들려요.</span>' : ''}</p>
        <details class="trip-more"><summary>상담할 때 꼭 말하세요</summary>
          <ul>
            <li>담배를 피우는지 (특히 35세 이상)</li>
            <li>혈전·뇌졸중·심장질환을 앓았거나 가족 중에 있는지</li>
            <li>편두통, 고혈압, 간 질환이 있는지</li>
            <li>지금 먹는 약 (항생제·뇌전증약·세인트존스워트 등은 영향을 줄 수 있어요)</li>
            <li>수유 중이거나 최근·곧 수술이 있는지</li>
            <li>장거리 비행이 있는지</li>
            <li>이미 피임약을 먹고 있다면 그 약으로 조절할 수 있는지</li>
          </ul>
        </details>
        <p class="trip-disc">달의 기록은 의료 조언을 하지 않아요. 약은 반드시 약사·의사와 상담한 뒤 결정하세요.</p>
        <div class="trip-actions"><button class="sheet-cancel" onclick="tripHideStage(${t.id}, 'consult')">확인했어요</button></div>
      </div>`);
    }

    // 준비물: 모든 챙길 일정, 출발 1주 전부터
    if (left <= TRIP_PACK_LEAD && !localStorage.getItem(_hideKey(t.id, 'pack'))) {
      const items = overlaps
        ? ['생리용품 넉넉히', '평소 먹는 진통제', '여분 속옷·위생용품', '상비약 (소화제·밴드)', '충전기·보조배터리']
        : ['여분 속옷·위생용품', '상비약 (소화제·밴드·진통제)', '생리용품 조금 (혹시 모르니까)', '충전기·보조배터리'];
      cards.push(`<div class="h-insight trip-card">
        <div class="h-ins-k">✈️ ${title} · 출발 ${left}일 전</div>
        <div class="trip-t">챙길 것</div>
        <ul class="trip-list">${items.map((i) => `<li>${i}</li>`).join('')}</ul>
        <div class="trip-actions"><button class="sheet-cancel" onclick="tripHideStage(${t.id}, 'pack')">다 챙겼어요</button></div>
      </div>`);
    }
  }
  box.innerHTML = cards.join('');
  box.hidden = cards.length === 0;
}

/* ── 마이페이지: 아이폰 캘린더 연결 ── */
async function _loadCalLink() {
  const { data, error } = await sb.rpc('get_calendar_link');
  if (error) throw error;
  _calLink = (data && data[0]) || { connected: false };
}

function _fmtTime(iso) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function _calStale() {
  const l = _calLink;
  if (!l || !l.connected) return false;
  const base = l.last_sync_at || l.created_at;
  return base && Date.now() - Date.parse(base) > 7 * 86400000;
}

async function calRenderRow() {
  const sub = document.getElementById('calendar-row-sub');
  if (!sub || !currentUser) return;
  if (!_calLink) { try { await _loadCalLink(); } catch (_) { return; } }
  sub.textContent = !_calLink.connected ? '꺼짐' : _calStale() ? '확인 필요' : '연결됨';
}

function _calSheetEl() {
  let el = document.getElementById('cal-sheet');
  if (!el) {
    el = document.createElement('div');
    el.id = 'cal-sheet';
    el.className = 'sheet-backdrop';
    el.addEventListener('click', (e) => { if (e.target === el) calCloseSheet(); });
    (document.querySelector('.app-shell') || document.getElementById('app-main') || document.body).appendChild(el);
  }
  return el;
}
function calCloseSheet() {
  _calNewCode = '';
  const el = document.getElementById('cal-sheet');
  if (el) el.classList.remove('open');
}

function _shortcutSteps() {
  const get = TRIP_SHORTCUT_URL
    ? `<a class="btn solid" href="${TRIP_SHORTCUT_URL}" target="_blank" rel="noopener">단축어 받기</a>`
    : '<div class="push-help">단축어 링크를 준비 중이에요.</div>';
  return `<ol class="push-steps">
      <li><span class="push-step-n">1</span><span>아래 <b>단축어 받기</b>를 눌러 단축어를 추가하고, 물어보면 <b>연결 코드</b>를 붙여 넣어요</span></li>
      <li><span class="push-step-n">2</span><span>단축어 앱 <b>자동화 → 새로운 자동화 → 특정 시간</b>에서 매일 오전 9시, <b>즉시 실행</b>을 골라요</span></li>
      <li><span class="push-step-n">3</span><span>실행할 단축어로 <b>달의 기록 일정 보내기</b>를 골라요</span></li>
    </ol>
    <div class="push-actions">${get}</div>`;
}

async function calOpenSheet() {
  const el = _calSheetEl();
  try { await _loadCalLink(); } catch (_) { showToast('잠시 뒤 다시 시도해 주세요'); return; }
  const l = _calLink;
  const grip = '<div class="sheet-grip"></div>';
  let body = '';
  if (_calNewCode) {
    body = `<div class="sheet-sub">이 코드는 지금 한 번만 보여요. 단축어에 붙여 넣어 주세요.<br>잃어버리면 다시 만들면 돼요.</div>
      <div class="cal-code">${escapeHtml(_calNewCode)}</div>
      <div class="push-actions"><button class="btn solid" onclick="calCopyCode()">코드 복사하기</button></div>
      ${_shortcutSteps()}`;
  } else if (!l.connected) {
    body = `<div class="sheet-sub">아이폰 캘린더의 여행 일정을 하루 한 번 가져와서,<br>출발 전에 미리 알려 드려요.</div>
      <div class="push-help">여행이 아닌 일정은 저장하지 않아요. 우리 앱은 캘린더에 아무것도 쓰지 않아요.<br>아이폰 '단축어' 앱으로 연결해요.</div>
      <div class="push-actions"><button class="btn solid" onclick="calCreateCode()">연결 코드 만들기</button></div>`;
  } else {
    const st = l.last_sync_at ? `마지막으로 받은 시간: ${_fmtTime(l.last_sync_at)}` : '아직 단축어가 일정을 보내지 않았어요.';
    body = `<div class="sheet-sub">연결됨 · ${st}</div>
      ${_calStale() ? '<div class="push-help">일주일 넘게 일정이 오지 않았어요. 단축어 앱의 자동화가 켜져 있는지 확인해 주세요.</div>' : ''}
      ${_shortcutSteps()}
      <div class="push-actions">
        <button class="btn-line" onclick="calCreateCode()">연결 코드 다시 만들기</button>
        <button class="btn-line danger" onclick="calDisconnect()">연결 끊기</button>
      </div>`;
  }
  el.innerHTML = `<div class="sheet push-sheet">${grip}
    <div class="sheet-title">아이폰 캘린더 연결</div>
    ${body}
    <button class="sheet-cancel" onclick="calCloseSheet()">닫기</button>
  </div>`;
  el.classList.add('open');
}

async function calCreateCode() {
  if (_calLink && _calLink.connected && !confirm('새 코드를 만들면 지금 단축어의 코드는 더 이상 쓸 수 없어요. 만들까요?')) return;
  const { data, error } = await sb.rpc('create_calendar_link');
  if (error || !data) { showToast('코드를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요'); return; }
  _calNewCode = data;
  await calOpenSheet();
  calRenderRow();
}

async function calCopyCode() {
  try { await navigator.clipboard.writeText(_calNewCode); showToast('코드를 복사했어요'); }
  catch (_) { showToast('코드를 길게 눌러 복사해 주세요'); }
}

async function calDisconnect() {
  if (!confirm('연결을 끊으면 가져온 일정과 예약된 알림이 모두 지워져요. 끊을까요?')) return;
  const { error } = await sb.rpc('delete_calendar_link');
  if (error) { showToast('잠시 뒤 다시 시도해 주세요'); return; }
  _calLink = { connected: false };
  _trips = [];
  tripsRender();
  calRenderRow();
  calCloseSheet();
  showToast('연결을 끊었어요. 단축어 앱의 자동화도 지워 주세요');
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

function tripsOnSignOut() { _trips = []; tripDaySet = new Set(); _calLink = null; }

// 기록이 바뀌면(생리 시작일 저장 등) 예측이 달라지므로 겹침을 다시 계산한다
let _tripSyncTimer = null;
function tripsOnRecordsChanged() {
  if (!currentUser || !_trips.length) return;
  clearTimeout(_tripSyncTimer);
  _tripSyncTimer = setTimeout(() => { _syncOverlaps().then(tripsRender).catch(() => {}); }, 800);
}
