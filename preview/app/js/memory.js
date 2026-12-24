// ── 마이 > 내 기억 (기억 기획서 3-1): 달이 기억하는 것을 보고, 숨기고, 되돌리고, 지우기 ──
// 기억은 기기에 저장하지 않고, 화면을 닫으면 비운다. 읽기·바꾸기는 모두 my-memory 함수가 한다
let _mem = { uid: null, items: [], view: 'main', filter: 'all', busy: false, seq: 0, back: null };

function _memEl(id) { return document.getElementById(id); }
async function _memCall(body) {
  // 다른 탭에서 계정이 바뀌었으면 화면을 연 회원의 기억이 아니므로 보내지 않는다
  const { data } = await sb.auth.getSession();
  if (!data || !data.session || data.session.user.id !== _mem.uid) throw new Error('다른 계정');
  const d = await sb.functions.invoke('my-memory', { body });
  if (d.error) throw d.error;
  return { items: Array.isArray(d.data && d.data.items) ? d.data.items : [], gone: !!(d.data && d.data.gone) };
}
async function openMemory() {
  if (typeof currentUser === 'undefined' || !currentUser) return;
  const el = _memEl('memory-screen'); if (!el) return;
  const seq = _mem.seq + 1;
  _mem = { items: [], view: 'main', filter: 'all', busy: false, seq, back: document.activeElement, uid: currentUser.id };
  el.hidden = false; el.scrollTop = 0;
  _memTitle();
  _memEl('mem-body').innerHTML = '<p class="mem-lead" role="status">불러오는 중이에요…</p>';
  el.focus({ preventScroll: true });
  try {
    const { items } = await _memCall({ action: 'list' });
    if (_mem.seq !== seq || el.hidden) return;
    _mem.items = items; _memPaint();
  } catch (_) {
    if (_mem.seq !== seq || el.hidden) return;
    _memEl('mem-body').innerHTML = '<div class="mem-empty"><h3>기억을 불러오지 못했어요</h3><p>연결을 확인하고 다시 눌러 주세요.</p><button type="button" class="mem-go">다시 불러오기</button></div>';
    _memEl('mem-body').querySelector('.mem-go').addEventListener('click', openMemory);
  }
}
function closeMemory() {
  const back = _mem.back;
  _memCloseSheet();
  _memEl('memory-screen').hidden = true;
  _memEl('mem-body').innerHTML = '';
  _mem = { items: [], view: 'main', filter: 'all', busy: false, seq: _mem.seq + 1, back: null, uid: null };
  if (back && back.focus) back.focus({ preventScroll: true });
}
// 로그아웃하거나 다른 회원으로 바뀌면 열려 있던 화면을 비우고 닫는다 (auth.js에서 부름)
function memoryOnAuth(uid) {
  if (_mem.uid && _mem.uid !== uid) closeMemory();
}
// 숨기거나 되돌리거나 지운 뒤: 이미 받아 둔 오늘 예보는 대화에 넘기지 않고, 공유 재료는 지워 다음 공유 때 새로 받는다
function _memForecastOff(uid) {
  try {
    Object.keys(localStorage).filter(k => k.startsWith(`share-mat:${uid}:`)).forEach(k => localStorage.removeItem(k));
    Object.keys(localStorage).filter(k => k.startsWith(`forecast:${uid}:`)).forEach(k => {
      const s = JSON.parse(localStorage.getItem(k) || 'null');
      if (s) localStorage.setItem(k, JSON.stringify({ ...s, nochat: true }));
    });
  } catch (_) {}
}
function memoryBack() {
  if (_mem.view === 'hidden') { _mem.view = 'main'; _memPaint(); _memEl('memory-screen').scrollTop = 0; } else closeMemory();
}
function _memTitle() { _memEl('mem-title').textContent = _mem.view === 'hidden' ? '숨긴 기억' : '내 기억'; }

function _memDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${y !== new Date().getFullYear() ? `${y}년 ` : ''}${m}월 ${d}일`;
}
function _memMeta(it) {
  const last = it.dates[it.dates.length - 1], out = [`${it.from}에서`];
  if (it.count > 1 && (it.from === '대화' || it.from === '메모')) out.push(`${it.count}번`);
  if (last) out.push(it.from === '리포트' ? `${_memDay(last)} 시작한 사이클` : it.count > 1 ? `마지막 ${_memDay(last)}` : _memDay(last));
  return out.join(' · ');
}
const _MEM_CHEV = '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
function _memRow(it) {
  return `<button type="button" class="mem-row" data-id="${escapeHtml(it.id)}"><span class="mem-tx"><b>${escapeHtml(it.text)}</b><span>${escapeHtml(_memMeta(it))}</span></span>${_MEM_CHEV}</button>`;
}
function _memGroups(items) {
  const g = new Map();
  items.forEach(it => { if (!g.has(it.group)) g.set(it.group, []); g.get(it.group).push(it); });
  return [...g].map(([name, xs]) => `<h2 class="mem-g">${escapeHtml(name)}</h2><div class="mem-card">${xs.map(_memRow).join('')}</div>`).join('');
}
function _memPaint() {
  const body = _memEl('mem-body'), hidden = _mem.items.filter(i => i.hidden), shown = _mem.items.filter(i => !i.hidden);
  if (_mem.view === 'hidden' && !hidden.length) _mem.view = 'main';
  _memTitle();
  if (_mem.view === 'hidden') {
    body.innerHTML = `<p class="mem-lead">달이 참고하지 않는 기억이에요. 누르면 다시 쓰게 할 수 있어요.</p>${_memGroups(hidden)}`;
  } else {
    const live = shown.filter(i => !i.past), past = shown.filter(i => i.past);
    const chat = live.filter(i => i.from === '대화'), rec = live.filter(i => i.from !== '대화');
    if (_mem.filter === 'chat' && !chat.length || _mem.filter === 'rec' && !rec.length) _mem.filter = 'all';
    const list = _mem.filter === 'chat' ? chat : _mem.filter === 'rec' ? rec : live;
    const chip = (k, t, n) => `<button type="button" class="mem-chip${_mem.filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${_mem.filter === k}">${t} ${n}</button>`;
    let html = '';
    if (!live.length) {
      html = `<div class="mem-empty"><div class="mem-orb"></div><h3>${hidden.length ? '지금 쓰는 기억이 없어요' : '아직 기억한 게 없어요'}</h3><p>기록이 쌓이거나 달과 이야기하면<br>알게 된 것을 여기에 모아 둘게요.</p><button type="button" class="mem-go">오늘 기록하기</button></div>`;
    } else {
      html = '<p class="mem-lead">달이 예보, 질문, 대화, 리포트에서 참고하는 기억이에요. 틀렸거나 쓰지 않았으면 하는 건 숨겨 주세요.</p>';
      if (chat.length && rec.length) html += `<div class="mem-chips">${chip('all', '전체', live.length)}${chip('rec', '기록에서', rec.length)}${chip('chat', '대화에서', chat.length)}</div>`;
      html += _memGroups(list);
    }
    if (past.length && _mem.filter === 'all') html += `<h2 class="mem-g">예전 기억 · 지금은 쓰지 않아요</h2><div class="mem-card">${past.map(_memRow).join('')}</div>`;
    if (hidden.length) html += `<div class="mem-card mem-hid"><button type="button" class="mem-row" data-hidden="1"><span class="mem-tx"><b>숨긴 기억</b><span>${hidden.length}개 · 다시 쓰게 할 수 있어요</span></span>${_MEM_CHEV}</button></div>`;
    html += '<p class="mem-foot">목표는 마이페이지에서, 달의 말투는 대화 설정에서 바꿀 수 있어요.</p>';
    if (_mem.items.some(i => i.can_delete)) html += '<button type="button" class="mem-del">대화에서 생긴 기억 모두 지우기</button>';
    body.innerHTML = html;
  }
  body.querySelectorAll('.mem-row[data-id]').forEach(b => b.addEventListener('click', () => _memOpen(b.dataset.id)));
  body.querySelectorAll('.mem-chip').forEach(b => b.addEventListener('click', () => { _mem.filter = b.dataset.f; _memPaint(); }));
  const on = (sel, fn) => { const x = body.querySelector(sel); if (x) x.addEventListener('click', fn); };
  on('[data-hidden]', () => { _mem.view = 'hidden'; _memPaint(); _memEl('memory-screen').scrollTop = 0; });
  on('.mem-go', () => { closeMemory(); switchTab('home'); openRecordSheet(); });
  on('.mem-del', _memAskAll);
}

// ── 아래에서 올라오는 창 ──
function _memSheet(html) {
  const s = _memEl('mem-sheet');
  s.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="mem-sheet-t" tabindex="-1"><div class="sheet-grip"></div>${html}<p class="mem-msg" role="alert"></p><button type="button" class="mem-close">닫기</button></div>`;
  s.classList.add('open');
  s.querySelector('.mem-close').addEventListener('click', _memCloseSheet);
  s.querySelector('.sheet').focus({ preventScroll: true });
  return s;
}
function _memCloseSheet() {
  const s = _memEl('mem-sheet'); s.classList.remove('open'); s.innerHTML = '';
  const el = _memEl('memory-screen'); if (!el.hidden) el.focus({ preventScroll: true });
}
function _memBtn(cls, title, sub) { return `<button type="button" class="mem-b ${cls}"><b>${title}</b><span>${sub}</span></button>`; }
function _memOpen(id) {
  const it = _mem.items.find(x => x.id === id); if (!it) return;
  const src = { 기록: '상태 기록', 메모: '메모와 질문 답', 리포트: '사이클 리포트', 대화: '달과 이야기' }[it.from] || '';
  const recent = it.dates.slice(-4).map(_memDay).join(', ');
  const when = it.from === '리포트' && it.dates[0] ? `${_memDay(it.dates[0])} 시작한 사이클`
    : it.from === '기록' ? (it.dates.length ? `기록 ${it.count}일 · 마지막 ${_memDay(it.dates[it.dates.length - 1])}` : '')
    : recent + (it.count > 4 ? ` 등 ${it.count}번` : '');
  const line = (k, v) => v ? `<p><i>${k}</i><span>${escapeHtml(v)}</span></p>` : '';
  let act = '';
  if (it.can_hide) act += it.hidden
    ? _memBtn('mem-show', '다시 쓰기', '달이 이 기억을 다시 참고해요.')
    : _memBtn('mem-hide', '숨기기', '다음부터 참고하지 않아요. 적어 둔 기록과 메모는 그대로 남아 리포트와 대화에 쓰일 수 있어요.');
  if (it.can_delete) act += _memBtn('mem-rm red', '지우기', '되돌릴 수 없어요. 기록에 남은 답이나 다음 대화에서 다시 기억할 수 있어요.');
  else act += `<p class="mem-foot">${!it.can_hide ? '예정일을 계산하는 바탕이라 숨길 수 없어요. 생리 기록을 고치면 함께 바뀌어요.'
    : it.from === '리포트' ? '리포트에서 나온 기억이라 숨기기만 할 수 있어요.'
    : `${it.from === '메모' ? '메모와 답' : '기록'}에서 나온 기억이라 숨기기만 할 수 있어요. 바탕이 된 기록을 지우면 기억도 함께 사라져요.`}</p>`;
  const s = _memSheet(`<h3 id="mem-sheet-t">${escapeHtml(it.text)}</h3><div class="mem-dl">${line('어디서', src)}${line('언제', when)}${line('제안', it.care)}</div>${act}`);
  const on = (sel, fn) => { const x = s.querySelector(sel); if (x) x.addEventListener('click', fn); };
  on('.mem-hide', () => _memDo({ action: 'hide', id }, '숨겼어요. 다음 예보와 대화부터 쓰지 않아요'));
  on('.mem-show', () => _memDo({ action: 'show', id }, '다시 쓸게요'));
  on('.mem-rm', () => _memAsk(`이 기억을 지울까요?`, it.text, '지우기', { action: 'delete', id }));
}
function _memAskAll() {
  const xs = _mem.items.filter(i => i.can_delete), h = xs.filter(i => i.hidden).length;
  _memAsk('대화에서 생긴 기억을 모두 지울까요?', `${xs.length}개${h ? `(숨긴 기억 ${h}개 포함)` : ''}가 사라져요. 기록과 메모, 목표와 말투는 그대로예요.`, '모두 지우기', { action: 'delete_chat' });
}
function _memAsk(title, text, label, body) {
  const s = _memSheet(`<h3 id="mem-sheet-t">${title}</h3><p class="mem-ask">${escapeHtml(text)}</p>${_memBtn('mem-yes red', label, '되돌릴 수 없어요.')}`);
  s.querySelector('.mem-yes').addEventListener('click', () => _memDo(body, '지웠어요'));
}
async function _memDo(body, done) {
  if (_mem.busy) return;
  const seq = _mem.seq, uid = _mem.uid, s = _memEl('mem-sheet');
  _mem.busy = true;
  s.querySelectorAll('.mem-b').forEach(b => { b.disabled = true; });
  try {
    const { items, gone } = await _memCall(body);
    _memForecastOff(uid);
    if (_mem.seq !== seq) return;
    _mem.items = items; _mem.busy = false;
    _memCloseSheet(); _memPaint(); showToast(gone ? '이미 없는 기억이에요' : done);
  } catch (_) {
    if (_mem.seq !== seq) return;
    _mem.busy = false;
    s.querySelectorAll('.mem-b').forEach(b => { b.disabled = false; });
    const m = s.querySelector('.mem-msg'); if (m) m.textContent = '바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.';
  }
}
document.addEventListener('keydown', e => {
  const el = _memEl('memory-screen');
  if (e.key !== 'Escape' || !el || el.hidden) return;
  if (_memEl('mem-sheet').classList.contains('open')) _memCloseSheet(); else memoryBack();
});
