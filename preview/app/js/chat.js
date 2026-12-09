/* 달과 이야기 (작업 기획서 G)
   · 오늘 대화는 이 기기에만 저장한다 (localStorage, 날짜가 바뀌면 지움). 서버는 대화 원문을 저장하지 않는다.
   · 보낼 때마다 최근 대화를 같이 보내고, 서버(chat 함수)는 대답 + 오늘 쓴 비율(used)을 돌려준다.
   · 상단 막대는 숫자 없이 used 비율로만 차오른다. 80%부터 진해지고, 100%면 꽉 찬 모양 + 입력창 대신 마무리 카드 */
const CHAT_MAX = 2000;
const CHAT_COUNT_FROM = 1800;
const CHAT_PERSONA_Q = [
  { k: 'tone', q: '달이 어떻게 말하면 편해요?', opts: [['반말', '반말'], ['존댓말', '존댓말']], def: '존댓말' },
  { k: 'length', q: '대답은 얼마나 길면 좋아요?', opts: [['짧게', '짧게'], ['보통', '보통'], ['자세히', '자세히']], def: '보통' },
  { k: 'style', q: '힘들 때 뭐가 더 필요해요?', opts: [['들어주기', '그냥 들어주기'], ['해결책', '해결책 같이 찾기']], def: '들어주기' },
  { k: 'recall', q: '지난 기록 얘기는?', opts: [['먼저', '먼저 꺼내줘도 돼요'], ['물을때', '내가 물을 때만']], def: '물을때' },
];
let _chat = { uid: null, day: null, msgs: [], used: 0, persona: null, personaSet: null, sending: false, loaded: false, setupOpen: false, pick: {} };

function _chatKey(uid, day) { return `chat:${uid}:${day}`; }
function _chatSave() {
  try { localStorage.setItem(_chatKey(_chat.uid, _chat.day), JSON.stringify({ msgs: _chat.msgs, used: _chat.used })); } catch (_) {}
}
function _chatLoadLocal(uid, day) {
  try {
    Object.keys(localStorage).filter(k => k.startsWith(`chat:${uid}:`) && k !== _chatKey(uid, day)).forEach(k => localStorage.removeItem(k));
    const s = JSON.parse(localStorage.getItem(_chatKey(uid, day)) || 'null');
    if (s && Array.isArray(s.msgs)) return s;
  } catch (_) {}
  return { msgs: [], used: 0 };
}
function _chatTone() { return (_chat.persona && _chat.persona.tone) || '존댓말'; }
function _chatGreeting() {
  return _chatTone() === '반말' ? '안녕, 오늘 하루는 어땠어? 편하게 들려줘.' : '안녕하세요. 오늘 하루는 어땠어요? 편하게 들려주세요.';
}
function _chatForecast() {
  try {
    const s = JSON.parse(localStorage.getItem(`forecast:${_chat.uid}:${_chat.day}`) || 'null');
    if (s && Array.isArray(s.lines)) return s.lines.join(' ').slice(0, 300);
  } catch (_) {}
  return '';
}

async function _chatCall(body) {
  const { data, error } = await sb.functions.invoke('chat', { body: { user_id: _chat.uid, ...body } });
  if (error) {
    let info = {};
    try { info = await error.context.json(); } catch (_) {}
    const e = new Error(info.error || '연결이 원활하지 않아요. 잠시 뒤 다시 보내 주세요.');
    e.status = error.context && error.context.status; e.info = info;
    throw e;
  }
  return data;
}

// 하단 대화 탭의 '새로 생김' 점: 이 기기에서 한 번 들어가 보면 사라짐
function chatNewDot() {
  const d = document.getElementById('chat-new-dot');
  if (!d) return;
  let seen = false;
  try { seen = localStorage.getItem('chat_seen') === '1'; } catch (_) {}
  d.hidden = seen;
}
document.addEventListener('DOMContentLoaded', chatNewDot);

function renderChat() {
  try { localStorage.setItem('chat_seen', '1'); } catch (_) {}
  chatNewDot();
  const uid = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
  if (!uid) return;
  const day = getTodayStr();
  if (_chat.uid !== uid || _chat.day !== day) {
    const s = _chatLoadLocal(uid, day);
    _chat = { ..._chat, uid, day, msgs: s.msgs, used: s.used || 0, loaded: false, persona: _chat.uid === uid ? _chat.persona : null, personaSet: _chat.uid === uid ? _chat.personaSet : null };
  }
  _chatPaint();
  if (!_chat.loaded) {
    _chat.loaded = true;
    _chatCall({ action: 'status' }).then(d => {
      _chat.used = Number(d.used) || 0; _chat.persona = d.persona || {}; _chat.personaSet = !!d.persona_set;
      if (!_chat.personaSet) _chat.setupOpen = true;
      _chatSave(); _chatPaint();
    }).catch(e => {
      _chat.loaded = false;
      if (e.info && e.info.code === 'consent') _chatNeedConsent();
    });
  }
}

// 필수 동의 5개 중 하나라도 없으면 동의 화면을 다시 띄움. 모두 동의하면 대화 상태를 다시 불러옴
function _chatNeedConsent() {
  if (typeof currentUser === 'undefined' || !currentUser || typeof _openConsent !== 'function') {
    _chatNotice('개인정보 처리 동의 후 이야기할 수 있어요.');
    return;
  }
  _openConsent(currentUser).then(ok => {
    if (ok) { _chat.loaded = false; renderChat(); }
  });
}

function _chatNotice(t) {
  const el = document.getElementById('chat-notice');
  if (!el) return;
  el.textContent = t || '';
  el.hidden = !t;
}

function _chatPaint() {
  const wrap = document.getElementById('chat-list');
  const meter = document.getElementById('chat-meter');
  const setup = document.getElementById('chat-setup');
  const input = document.getElementById('chat-input-wrap');
  const done = document.getElementById('chat-done');
  if (!wrap || !meter) return;

  // 막대
  const pct = Math.round(Math.min(1, _chat.used) * 100);
  const full = _chat.used >= 1;
  meter.classList.toggle('warn', !full && pct >= 80);
  meter.classList.toggle('full', full);
  document.getElementById('chat-fill').style.width = `${Math.max(full ? 100 : pct, pct > 0 ? 3 : 0)}%`;
  document.getElementById('chat-meter-r').textContent = full ? '오늘은 여기까지' : pct >= 80 ? '거의 찼어요' : '';
  meter.setAttribute('aria-valuenow', String(pct));

  // 첫 설정
  const showSetup = _chat.setupOpen;
  setup.hidden = !showSetup;
  wrap.hidden = showSetup;
  if (showSetup) { _chatPaintSetup(); input.hidden = true; done.hidden = true; return; }

  // 대화
  const esc = escapeHtml;
  const items = [{ role: 'assistant', content: _chatGreeting() }, ..._chat.msgs];
  wrap.innerHTML = '<div class="ch-day">오늘</div>' + items.map(m => {
    if (m.role === 'user') return `<div class="ch-m ch-me">${esc(m.content).replace(/\n/g, '<br>')}</div>`;
    const memo = (m.saved || []).map(s => `<div class="ch-mem"><i></i>기억해 둘게요 · ${esc(s)}</div>`).join('');
    return `<div class="ch-ai"><span class="ch-av" aria-hidden="true"></span><div class="ch-m">${esc(m.content).replace(/\n/g, '<br>')}</div></div>${memo}`;
  }).join('') + (_chat.sending ? '<div class="ch-ai"><span class="ch-av" aria-hidden="true"></span><div class="ch-m ch-typing" aria-label="달이 쓰는 중"><i></i><i></i><i></i></div></div>' : '');
  wrap.scrollTop = wrap.scrollHeight;

  input.hidden = full;
  done.hidden = !full;
  _chatSyncInput();
}

function _chatPaintSetup() {
  const box = document.getElementById('chat-setup-qs');
  const cur = { ...(_chat.persona || {}), ..._chat.pick };
  box.innerHTML = CHAT_PERSONA_Q.map(q => `<div class="ch-q"><h3>${q.q}</h3><div class="ch-chips">${
    q.opts.map(([v, label]) => `<button type="button" class="ch-chip${(cur[q.k] || q.def) === v ? ' on' : ''}" onclick="chatPick('${q.k}','${v}')" aria-pressed="${(cur[q.k] || q.def) === v}">${label}</button>`).join('')
  }</div></div>`).join('');
  const forget = document.getElementById('chat-forget');
  if (forget) forget.hidden = !_chat.personaSet;
  const skip = document.getElementById('chat-skip');
  if (skip) skip.textContent = _chat.personaSet ? '닫기' : '건너뛰기';
}

function chatPick(k, v) { _chat.pick[k] = v; _chatPaintSetup(); }
function chatOpenSetup() { _chat.setupOpen = true; _chat.pick = {}; _chatPaint(); }
async function chatSaveSetup(skip) {
  const p = {};
  CHAT_PERSONA_Q.forEach(q => { p[q.k] = (_chat.pick[q.k] || (_chat.persona || {})[q.k] || q.def); });
  _chat.setupOpen = false;
  if (skip && _chat.personaSet) { _chatPaint(); return; }
  _chat.persona = p; _chat.personaSet = true; _chat.pick = {};
  _chatPaint();
  try { const d = await _chatCall({ action: 'persona', persona: p }); if (d && d.persona) _chat.persona = d.persona; }
  catch (e) { _chatNotice(e.message); }
}
async function chatForgetToday() {
  _chat.msgs = []; _chatSave(); _chat.setupOpen = false; _chatPaint();
  try { await _chatCall({ action: 'forget' }); _chatNotice('오늘 대화와 오늘 대화에서 담은 기억을 지웠어요.'); setTimeout(() => _chatNotice(''), 3000); }
  catch (e) { _chatNotice(e.message); }
}

function _chatSyncInput() {
  const ta = document.getElementById('chat-input');
  const cnt = document.getElementById('chat-count');
  const btn = document.getElementById('chat-send');
  if (!ta) return;
  const n = ta.value.length;
  cnt.hidden = n < CHAT_COUNT_FROM;
  cnt.textContent = `${n.toLocaleString()} / ${CHAT_MAX.toLocaleString()}`;
  cnt.classList.toggle('over', n > CHAT_MAX);
  btn.disabled = _chat.sending || !ta.value.trim() || n > CHAT_MAX;
  ta.style.height = 'auto';
  ta.style.height = Math.min(140, ta.scrollHeight) + 'px';
}
function chatInput() { _chatSyncInput(); }
function chatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer:fine)').matches) { e.preventDefault(); chatSend(); }
}

async function chatSend() {
  const ta = document.getElementById('chat-input');
  const text = (ta.value || '').trim();
  if (!text || text.length > CHAT_MAX || _chat.sending || _chat.used >= 1) return;
  _chatNotice('');
  _chat.msgs.push({ role: 'user', content: text });
  ta.value = '';
  _chat.sending = true; _chatSave(); _chatPaint();
  try {
    const history = _chat.msgs.slice(-20).map(m => ({ role: m.role, content: m.content }));
    const d = await _chatCall({ action: 'send', messages: history, forecast: _chatForecast() });
    _chat.msgs.push({ role: 'assistant', content: String(d.reply || ''), saved: Array.isArray(d.saved) ? d.saved.slice(0, 2) : [] });
    if (typeof d.used === 'number') _chat.used = d.used;
    if (d.persona_changed) _chatCall({ action: 'status' }).then(s => { _chat.persona = s.persona || _chat.persona; }).catch(() => {});
  } catch (e) {
    if (e.info && typeof e.info.used === 'number') _chat.used = e.info.used;
    if (e.status === 429) _chat.used = 1;
    else {
      // 보내지 못한 말은 입력창으로 되돌림
      const last = _chat.msgs[_chat.msgs.length - 1];
      if (last && last.role === 'user' && last.content === text) { _chat.msgs.pop(); ta.value = text; }
      if (e.info && e.info.code === 'consent') _chatNeedConsent();
      else _chatNotice(e.message);
    }
  } finally {
    _chat.sending = false; _chatSave(); _chatPaint();
  }
}
