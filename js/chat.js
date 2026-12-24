/* 달과 이야기 (작업 기획서 G)
   · 오늘 대화는 이 기기에만 저장한다 (localStorage, 날짜가 바뀌면 지움). 서버는 대화 원문을 저장하지 않는다.
   · 보낼 때마다 최근 대화를 같이 보내고, 서버(chat 함수)는 대답 + 오늘 쓴 비율(used)을 돌려준다.
   · 상단 막대는 숫자 없이 used 비율로만 차오른다. 80%부터 진해지고, 100%면 꽉 찬 모양 + 입력창 대신 마무리 카드
   · 이어 보내기·끼어들기·답장 (작업 기획서 O): 달이 쓰는 중에도 보낼 수 있고, 마지막으로 보낸 뒤 1.5초 지나면 묶어서 보낸다.
     쓰는 중에 새 말이 오면 그 대답은 버리고(_chat.gen) 새 말까지 넣어 다시 요청. 기억은 화면에 남은 대답 것만 'keep'으로 저장.
     말풍선을 길게 누르거나(폰) 옆으로 밀거나, 마우스를 올려 '답장'을 누르면 그 말을 인용해 보낸다.
   · 달이 먼저 묻기 (작업 기획서 [18]): 오늘의 질문은 오늘 대화의 첫 달 말풍선(ask: true)으로 들어온다.
     그 질문에 이어 보낸 첫 말 묶음은 서버가 그날 기록에 한 번 남긴다(answer_saved). 하단 대화 탭 빨간 점은
     달이 먼저 물었는데 아직 대화 탭을 안 열었을 때만 (chat_ask_unread:<uid> = 날짜). */
const CHAT_BATCH_MS = 1500;
const CHAT_MAX = 2000;
const CHAT_COUNT_FROM = 1800;
const CHAT_PERSONA_Q = [
  { k: 'tone', q: '달이 어떻게 말하면 편해요?', opts: [['반말', '반말'], ['존댓말', '존댓말']], def: '존댓말' },
  { k: 'length', q: '대답은 얼마나 길면 좋아요?', opts: [['짧게', '짧게'], ['보통', '보통'], ['자세히', '자세히']], def: '보통' },
  { k: 'style', q: '힘들 때 뭐가 더 필요해요?', opts: [['들어주기', '그냥 들어주기'], ['해결책', '해결책 같이 찾기']], def: '들어주기' },
  { k: 'recall', q: '지난 기록 얘기는?', opts: [['먼저', '먼저 꺼내줘도 돼요'], ['물을때', '내가 물을 때만']], def: '물을때' },
];
let _chat = { uid: null, day: null, msgs: [], used: 0, persona: null, personaSet: null, sending: false, loaded: false, setupOpen: false, pick: {}, gen: 0, timer: null, replyTo: null, failed: false, askWait: false };
const _chatId = () => Math.random().toString(36).slice(2, 10);
const _CHAT_ID_RE = /^[a-z0-9]{1,10}$/;

function _chatKey(uid, day) { return `chat:${uid}:${day}`; }
function _chatSave() {
  try { localStorage.setItem(_chatKey(_chat.uid, _chat.day), JSON.stringify({ msgs: _chat.msgs, used: _chat.used })); } catch (_) {}
}
function _chatLoadLocal(uid, day) {
  try {
    Object.keys(localStorage).filter(k => k.startsWith(`chat:${uid}:`) && k !== _chatKey(uid, day)).forEach(k => localStorage.removeItem(k));
    const s = JSON.parse(localStorage.getItem(_chatKey(uid, day)) || 'null');
    if (s && Array.isArray(s.msgs)) {
      // 번호는 영문 소문자·숫자만 (onclick·data-id에 들어가므로)
      s.msgs.forEach(m => { if (!_CHAT_ID_RE.test(String(m.id || ''))) m.id = _chatId(); if (m.reply_to && !_CHAT_ID_RE.test(String(m.reply_to))) delete m.reply_to; });
      return s;
    }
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
    if (s && s.nochat) return ''; // 관계일 기록에서 나온 안내는 대화 AI에 넘기지 않는다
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

// 하단 대화 탭 빨간 점: 달이 오늘 먼저 질문을 올렸는데 아직 대화 탭을 안 열었을 때만
function _chatUid() { return (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null; }
function _chatUnreadKey(uid) { return `chat_ask_unread:${uid}`; }
function chatNewDot() {
  const d = document.getElementById('chat-new-dot');
  if (!d) return;
  const uid = _chatUid();
  let on = false;
  try { on = !!uid && localStorage.getItem(_chatUnreadKey(uid)) === getTodayStr(); } catch (_) {}
  d.hidden = !on;
}
document.addEventListener('DOMContentLoaded', chatNewDot);
function _chatTabOpen() { const t = document.getElementById('tab-chat'); return !!(t && t.classList.contains('active')); }

// 오늘의 질문이 도착하면 오늘 대화의 첫 달 말풍선으로 넣는다 (questions.js가 부름).
// 아직 답하지 않은 질문이 있으면 새 질문으로 바꾸고, 이미 답했으면 그날은 더 넣지 않는다.
function chatAskArrived(date, q) {
  const uid = _chatUid();
  const text = String(q || '').trim();
  if (!uid || !text || date !== getTodayStr()) return;
  const live = _chat.uid === uid && _chat.day === date;
  const st = live ? { msgs: _chat.msgs, used: _chat.used } : _chatLoadLocal(uid, date);
  const i = st.msgs.findIndex(m => m.ask);
  let changed = false;
  if (i < 0) { st.msgs.push({ id: _chatId(), role: 'assistant', content: text, ask: true }); changed = true; }
  else if (st.msgs[i].content !== text && !st.msgs.slice(i + 1).some(m => m.role === 'user')) { st.msgs[i].content = text; changed = true; }
  if (!changed) return;
  try { localStorage.setItem(_chatKey(uid, date), JSON.stringify({ msgs: st.msgs, used: st.used || 0 })); } catch (_) {}
  if (_chatTabOpen()) { if (live) _chatPaint(); else renderChat(); }
  else { try { localStorage.setItem(_chatUnreadKey(uid), date); } catch (_) {} chatNewDot(); }
}
// 띠를 눌렀는데 질문이 아직 만들어지는 중이면 달이 쓰는 모양을 보여 줌
function chatAskWaiting(on) { _chat.askWait = !!on; if (_chatTabOpen()) _chatPaint(); }

function renderChat() {
  const uid0 = _chatUid();
  try { if (uid0) localStorage.removeItem(_chatUnreadKey(uid0)); localStorage.removeItem('chat_seen'); } catch (_) {}
  chatNewDot();
  const uid = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
  if (!uid) return;
  const day = getTodayStr();
  if (_chat.uid !== uid || _chat.day !== day) {
    const s = _chatLoadLocal(uid, day);
    _chat = { ..._chat, uid, day, msgs: s.msgs, used: s.used || 0, loaded: false, persona: _chat.uid === uid ? _chat.persona : null, personaSet: _chat.uid === uid ? _chat.personaSet : null };
    // 지난번에 답을 못 받은 말이 남아 있으면 '다시 보내기'를 보여 줌
    const lm = s.msgs[s.msgs.length - 1];
    _chat.failed = !!(lm && lm.role === 'user'); _chat.replyTo = null;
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
    if (ok) { _chat.loaded = false; renderChat(); if (typeof questionAfterConsent === 'function') questionAfterConsent(); }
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
  const hint = document.getElementById('chat-ask-hint');
  if (showSetup) { _chatPaintSetup(); input.hidden = true; done.hidden = true; if (hint) hint.hidden = true; return; }

  // 대화
  const esc = escapeHtml;
  const items = _chatItems();
  const byId = Object.fromEntries(items.map(m => [m.id, m]));
  const quote = (m) => {
    const t = m.reply_to && byId[m.reply_to];
    if (!t) return '';
    return `<button type="button" class="ch-q" onclick="chatJump('${t.id}')"><i></i>${esc(_chatExcerpt(t.content))}</button>`;
  };
  const replyBtn = (m) => `<button type="button" class="ch-rb" onclick="chatReply('${m.id}')" aria-label="이 말에 답장"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 7L5 12l5 5M5 12h9a5 5 0 015 5v1"/></svg></button>`;
  const last = _chat.msgs[_chat.msgs.length - 1];
  wrap.innerHTML = '<div class="ch-day">오늘</div>' + items.map(m => {
    const body = esc(m.content).replace(/\n/g, '<br>');
    if (m.role === 'user') return `<div class="ch-row ch-row-me" data-id="${m.id}">${quote(m)}<div class="ch-line">${replyBtn(m)}<div class="ch-m ch-me">${body}</div></div></div>`;
    const memo = (m.saved || []).map(s => `<div class="ch-mem"><i></i>기억해 둘게요 · ${esc(s)}</div>`).join('')
      + (m.learned || []).map(s => `<div class="ch-mem ch-learn"><i></i>알게 됐어요 · ${esc(s)}</div>`).join('');
    const kick = m.ask ? '<div class="ch-ask-k">오늘 기록을 보고 달이 먼저 물어봐요</div>' : '';
    return `${kick}<div class="ch-row ch-row-ai" data-id="${m.id}">${quote(m)}<div class="ch-ai"><span class="ch-av" aria-hidden="true"></span><div class="ch-m">${body}</div>${replyBtn(m)}</div></div>${memo}`;
  }).join('')
    + (_chat.failed && last && last.role === 'user' ? '<button type="button" class="ch-fail" onclick="chatRetry()">보내지 못했어요 · 다시 보내기</button>' : '')
    + (_chat.sending || _chat.timer || _chat.askWait ? '<div class="ch-ai"><span class="ch-av" aria-hidden="true"></span><div class="ch-m ch-typing" aria-label="달이 쓰는 중"><i></i><i></i><i></i></div></div>' : '');
  _chatBindRows(wrap);
  wrap.scrollTop = wrap.scrollHeight;
  _chatPaintReply();

  input.hidden = full;
  done.hidden = !full;
  // 달의 질문에 아직 답하지 않았으면 첫 답이 기록에 남는다는 안내
  if (hint) { const ai = _chat.msgs.findIndex(m => m.ask); hint.hidden = full || ai < 0 || _chat.msgs.slice(ai + 1).some(m => m.role === 'user'); }
  _chatSyncInput();
}
// 화면에 그릴 말: 달이 먼저 물은 질문으로 시작하면 인사는 빼고, 아니면 인사부터
function _chatItems() {
  return _chat.msgs[0] && _chat.msgs[0].ask ? [..._chat.msgs] : [{ id: 'hi', role: 'assistant', content: _chatGreeting() }, ..._chat.msgs];
}

function _chatPaintSetup() {
  const box = document.getElementById('chat-setup-qs');
  const cur = { ...(_chat.persona || {}), ..._chat.pick };
  box.innerHTML = CHAT_PERSONA_Q.map(q => `<div class="ch-sq"><h3>${q.q}</h3><div class="ch-chips">${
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
  btn.disabled = !ta.value.trim() || n > CHAT_MAX || _chat.used >= 1;
  ta.style.height = 'auto';
  ta.style.height = Math.min(140, ta.scrollHeight) + 'px';
}
function chatInput() { _chatSyncInput(); }
function chatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer:fine)').matches) { e.preventDefault(); chatSend(); }
}

function chatSend() {
  const ta = document.getElementById('chat-input');
  const text = (ta.value || '').trim();
  if (!text || text.length > CHAT_MAX || _chat.used >= 1) return;
  _chatNotice('');
  const m = { id: _chatId(), role: 'user', content: text };
  if (_chat.replyTo && _chat.msgs.concat([{ id: 'hi' }]).some(x => x.id === _chat.replyTo)) m.reply_to = _chat.replyTo;
  _chat.msgs.push(m);
  _chat.replyTo = null; _chat.failed = false;
  ta.value = '';
  // 쓰는 중이던 대답은 버리고, 1.5초 더 기다렸다가 새 말까지 묶어서 다시 보냄
  if (_chat.sending) _chat.gen++;
  clearTimeout(_chat.timer);
  _chat.timer = setTimeout(_chatFlush, CHAT_BATCH_MS);
  _chatSave(); _chatPaint();
  ta.focus();
}
function chatRetry() { _chat.failed = false; clearTimeout(_chat.timer); _chat.timer = null; _chatFlush(); }

async function _chatFlush() {
  _chat.timer = null;
  const last = _chat.msgs[_chat.msgs.length - 1];
  if (!last || last.role !== 'user' || _chat.used >= 1) { _chatPaint(); return; }
  const gen = ++_chat.gen;
  _chat.sending = true; _chatPaint();
  try {
    const history = _chat.msgs.slice(-20).map(m => ({ id: m.id, role: m.role, content: m.content, ...(m.reply_to ? { reply_to: m.reply_to } : {}) }));
    const d = await _chatCall({ action: 'send', messages: history, forecast: _chatForecast(), defer: true });
    if (gen !== _chat.gen) return; // 그사이 새 말이 와서 버린 대답
    if (typeof d.used === 'number') _chat.used = d.used;
    const replies = Array.isArray(d.replies) && d.replies.length ? d.replies : [{ text: String(d.reply || '') }];
    const ids = new Set(_chat.msgs.map(m => m.id));
    let lastAi = null;
    for (const r of replies.slice(0, 2)) {
      lastAi = { id: _chatId(), role: 'assistant', content: String(r.text || '') };
      if (r.reply_to && ids.has(r.reply_to)) lastAi.reply_to = r.reply_to;
      _chat.msgs.push(lastAi);
    }
    // '기억해 둘게요'(목표 포함)·'알게 됐어요'는 마지막 말풍선 아래에 한 번만
    if (lastAi) {
      lastAi.saved = Array.isArray(d.saved) ? d.saved.slice(0, 3).map(String) : [];
      lastAi.learned = Array.isArray(d.learned) ? d.learned.slice(0, 1).map(String) : [];
    }
    if (d.answer_saved && typeof questionAnswered === 'function') questionAnswered();
    if (d.persona_changed) _chatCall({ action: 'status' }).then(s => { _chat.persona = s.persona || _chat.persona; }).catch(() => {});
    // 화면에 확정된 대답의 기억만 저장
    if (d.keep && Array.isArray(d.keep.items) && lastAi) {
      const target = lastAi;
      _chatCall({ action: 'keep', items: d.keep.items, sig: d.keep.sig }).then(k => {
        if (k && Array.isArray(k.saved) && k.saved.length) { target.saved = [...(target.saved || []), ...k.saved.slice(0, 2)].slice(0, 4); _chatSave(); _chatPaint(); }
      }).catch(() => {});
    }
  } catch (e) {
    if (gen !== _chat.gen) return;
    if (e.info && typeof e.info.used === 'number') _chat.used = e.info.used;
    if (e.status === 429) _chat.used = 1;
    else if (e.info && e.info.code === 'consent') _chatNeedConsent();
    else { _chat.failed = true; _chatNotice(e.message); }
  } finally {
    if (gen === _chat.gen) { _chat.sending = false; _chatSave(); _chatPaint(); }
  }
}

// ── 답장 ──
function _chatExcerpt(t) { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > 30 ? s.slice(0, 30) + '…' : s; }
function chatReply(id) {
  _chat.replyTo = id;
  _chatPaintReply();
  const ta = document.getElementById('chat-input');
  if (ta) ta.focus();
}
function chatReplyCancel() { _chat.replyTo = null; _chatPaintReply(); }
function _chatPaintReply() {
  const el = document.getElementById('chat-reply');
  if (!el) return;
  const items = _chatItems();
  const t = _chat.replyTo && items.find(m => m.id === _chat.replyTo);
  el.hidden = !t || _chat.used >= 1;
  if (!t) return;
  document.getElementById('chat-reply-who').textContent = t.role === 'user' ? '내 말에 답장' : '달에게 답장';
  document.getElementById('chat-reply-ex').textContent = _chatExcerpt(t.content);
}
function chatJump(id) {
  const row = document.querySelector(`#chat-list .ch-row[data-id="${id}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.classList.add('ch-flash'); setTimeout(() => row.classList.remove('ch-flash'), 1200);
}
// 폰: 길게 누르면 '답장' 버튼이 보이고, 옆으로 살짝 밀면 바로 답장
function _chatBindRows(wrap) {
  wrap.querySelectorAll('.ch-row').forEach(row => {
    const id = row.dataset.id;
    const bubble = row.querySelector('.ch-m');
    if (!bubble) return;
    let t = null, x0 = 0, y0 = 0, moved = false;
    bubble.addEventListener('touchstart', e => {
      const p = e.touches[0]; x0 = p.clientX; y0 = p.clientY; moved = false;
      t = setTimeout(() => { wrap.querySelectorAll('.ch-row.show-rb').forEach(r => r.classList.remove('show-rb')); row.classList.add('show-rb'); }, 450);
    }, { passive: true });
    bubble.addEventListener('touchmove', e => {
      const p = e.touches[0], dx = p.clientX - x0, dy = p.clientY - y0;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) { clearTimeout(t); }
      if (!moved && Math.abs(dx) > 60 && Math.abs(dy) < 30) { moved = true; chatReply(id); }
    }, { passive: true });
    bubble.addEventListener('touchend', () => clearTimeout(t));
    bubble.addEventListener('contextmenu', e => { if (window.matchMedia('(pointer:coarse)').matches) e.preventDefault(); });
  });
}

// ── 마이 탭: 지금 내 목표 (작업 기획서 P) — 보고, 끄고, 메모 고치고, 칩으로 더하기 ──
const GOAL_CHIPS = ['다이어트', '임신 준비', '운동·체력', '잠 개선', '마음 돌보기', '직접 적기'];
const GOAL_MAX = 2, GOAL_NOTE_MAX = 200, GOAL_TITLE_MAX = 30;
let _myGoals = [], _myGoalEdit = null; // _myGoalEdit: { goal, isNew }
async function myGoalLoad() {
  const box = document.getElementById('my-goal');
  if (!box || typeof currentUser === 'undefined' || !currentUser) return;
  try {
    const d = await sb.functions.invoke('chat', { body: { user_id: currentUser.id, action: 'status' } });
    if (d.error) throw d.error;
    _myGoalEdit = null;
    _myGoalPaint(Array.isArray(d.data && d.data.goals) ? d.data.goals : []);
  } catch (_) { box.hidden = true; }
}
function _goalName(g) { return g.goal === '직접 적기' ? (g.title || '내 목표') : g.goal; }
function _myGoalEditor(goal, cur) {
  const esc = escapeHtml, custom = goal === '직접 적기';
  return `<div class="goal-edit">
    ${custom ? `<input class="goal-title" type="text" maxlength="${GOAL_TITLE_MAX}" placeholder="예: 몸도 마음도 건강하게 살기" value="${esc((cur && cur.title) || '')}">` : ''}
    <textarea class="goal-note" maxlength="${GOAL_NOTE_MAX}" rows="3" placeholder="${custom ? '자세히 적어 두면 달이 참고해요 (선택)' : '예: 2달 안에 55kg, 저녁은 가볍게'}">${esc((cur && cur.note) || '')}</textarea>
    <div class="goal-edit-f"><span class="goal-cnt">${((cur && cur.note) || '').length}/${GOAL_NOTE_MAX}</span><span class="goal-msg"></span>
      <button type="button" class="goal-cancel">취소</button><button type="button" class="goal-save">저장</button></div>
  </div>`;
}
function _myGoalPaint(goals) {
  if (typeof homeGoalRemember === 'function') homeGoalRemember(goals);
  const box = document.getElementById('my-goal');
  const list = document.getElementById('my-goal-list');
  if (!box || !list) return;
  _myGoals = goals;
  box.hidden = false;
  const esc = escapeHtml, ed = _myGoalEdit;
  let html = goals.map((g, i) => (ed && !ed.isNew && ed.goal === g.goal)
    ? `<div class="goal-row"><div><b>${esc(_goalName(g))}</b></div></div>${_myGoalEditor(g.goal, g)}`
    : `<div class="goal-row"><button type="button" class="goal-open" data-i="${i}"><b>${esc(_goalName(g))}</b><span>${g.note ? esc(g.note) : '메모 더하기'}</span></button><button type="button" class="goal-off" data-i="${i}">끄기</button></div>`).join('');
  if (!goals.length && !(ed && ed.isNew)) html += '<p class="goal-empty">달과 이야기하다가 "다이어트 중이야"처럼 말하면 달이 알아듣고 남겨 둬요. 아래에서 직접 골라도 돼요.</p>';
  if (ed && ed.isNew) html += `<div class="goal-row"><div><b>${esc(ed.goal === '직접 적기' ? '새 목표' : ed.goal)}</b></div></div>${_myGoalEditor(ed.goal, null)}`;
  else if (goals.length < GOAL_MAX) {
    const have = new Set(goals.map(g => g.goal));
    html += `<div class="goal-chips">${GOAL_CHIPS.filter(c => !have.has(c)).map(c => `<button type="button" class="goal-chip" data-g="${esc(c)}">+ ${esc(c)}</button>`).join('')}</div>`;
  } else html += `<p class="goal-empty">목표는 ${GOAL_MAX}개까지 둘 수 있어요. 바꾸려면 하나를 꺼 주세요.</p>`;
  list.innerHTML = html;
  list.querySelectorAll('.goal-off').forEach(b => b.addEventListener('click', () => myGoalOff(goals[Number(b.dataset.i)].goal)));
  list.querySelectorAll('.goal-open').forEach(b => b.addEventListener('click', () => { _myGoalEdit = { goal: goals[Number(b.dataset.i)].goal, isNew: false }; _myGoalPaint(_myGoals); }));
  list.querySelectorAll('.goal-chip').forEach(b => b.addEventListener('click', () => { _myGoalEdit = { goal: b.dataset.g, isNew: true }; _myGoalPaint(_myGoals); }));
  const edit = list.querySelector('.goal-edit');
  if (edit) {
    const note = edit.querySelector('.goal-note'), cnt = edit.querySelector('.goal-cnt');
    note.addEventListener('input', () => { cnt.textContent = `${note.value.length}/${GOAL_NOTE_MAX}`; });
    edit.querySelector('.goal-cancel').addEventListener('click', () => { _myGoalEdit = null; _myGoalPaint(_myGoals); });
    edit.querySelector('.goal-save').addEventListener('click', () => myGoalSave(edit));
    (edit.querySelector('.goal-title') || note).focus();
  }
}
async function myGoalSave(edit) {
  const ed = _myGoalEdit; if (!ed) return;
  const msg = edit.querySelector('.goal-msg'), btn = edit.querySelector('.goal-save');
  const t = edit.querySelector('.goal-title');
  const title = t ? t.value.trim() : '';
  if (t && !title) { msg.textContent = '목표 이름을 적어 주세요'; return; }
  btn.disabled = true; msg.textContent = '';
  try {
    const d = await sb.functions.invoke('chat', { body: { user_id: currentUser.id, action: 'goal_set', goal: ed.goal, title, note: edit.querySelector('.goal-note').value.slice(0, GOAL_NOTE_MAX) } });
    if (d.error) throw d.error;
    _myGoalEdit = null;
    _myGoalPaint(Array.isArray(d.data && d.data.goals) ? d.data.goals : []);
  } catch (_) { btn.disabled = false; msg.textContent = '저장하지 못했어요'; }
}
async function myGoalOff(goal) {
  try {
    const d = await sb.functions.invoke('chat', { body: { user_id: currentUser.id, action: 'goal_off', goal } });
    if (d.error) throw d.error;
    _myGoalEdit = null;
    _myGoalPaint(Array.isArray(d.data && d.data.goals) ? d.data.goals : []);
  } catch (_) {}
}
