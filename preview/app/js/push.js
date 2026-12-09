/* 달의 기록 — 웹 푸시 알림 (기획서 I, 프리뷰)
   - 알림 허용은 첫 기록 저장 직후 앱 카드로 먼저 묻고, [좋아요]를 누른 순간에만 브라우저 허용 창을 띄운다.
   - 아이폰은 홈 화면에 추가한 앱에서만 알림이 되므로, 사파리 탭이면 추가 방법을 안내한다.
   - 카카오톡 등 앱 안 브라우저는 알림이 안 되므로 사파리·크롬으로 열도록 안내한다.
   - 알림 문구는 서버 고정 목록이고, 제목은 늘 '달의 기록'(잠금화면에 건강 정보 0). */

const PUSH_VAPID_PUBLIC = 'BCv_UZKJpsBgjEToS_5MB6po0lqXrthNd8Xp7XfR_l11kNnUuF3JsViXqJPRHkuuhuYXZrMB4okOTvxqEWkAH7U';
const PUSH_TIMES = ['20:30', '21:00', '22:00'];

let _pushReg = null;
let _pushPrefs = null;   // { enabled, evening_on, evening_time, morning_on }
let _pushSeenAt = 0;
let _askTime = '21:00';

/* ── 환경 ── */
function pushEnv() {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const inApp = /KAKAOTALK|Instagram|FBAN|FBAV|NAVER\(|; wv\)|Line\//i.test(ua);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return { ios, android, standalone, inApp, supported, platform: ios ? 'ios' : android ? 'android' : /Mobi/i.test(ua) ? 'other' : 'desktop' };
}
function pushPermission() {
  return ('Notification' in window) ? Notification.permission : 'unsupported';
}

/* ── 날짜·상태 저장 (기기 안) ── */
function _pushKey(name) { return `push_${name}_${currentUser ? currentUser.id : 'anon'}`; }
function _pushState(name) {
  try { return JSON.parse(localStorage.getItem(_pushKey(name)) || '{}'); } catch (_) { return {}; }
}
function _pushSetState(name, v) { localStorage.setItem(_pushKey(name), JSON.stringify(v)); }
function _addDays(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
function _canShow(name, maxCount) {
  const s = _pushState(name);
  if ((s.count || 0) >= maxCount) return false;
  if (s.next && s.next > new Date().toISOString().slice(0, 10)) return false;
  return true;
}
function _snooze(name, days) {
  const s = _pushState(name);
  _pushSetState(name, { count: (s.count || 0) + 1, next: _addDays(days) });
}

/* ── 시작: 로그인·동의 뒤 한 번 ── */
async function pushInit() {
  if (!currentUser) return;
  const env = pushEnv();
  try {
    if (env.supported) {
      _pushReg = await navigator.serviceWorker.register('sw.js', { scope: './' });
    }
  } catch (e) { console.warn('[push] 서비스워커 등록 실패:', e && e.message); }

  _handlePushOpen();
  _touchSeen(true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') _touchSeen(false); });

  await _loadPrefs();
  // 허용돼 있으면 구독을 서버와 맞춘다(기기·키가 바뀌었을 수 있음)
  if (env.supported && pushPermission() === 'granted' && _pushPrefs && _pushPrefs.enabled) {
    _subscribeAndSave().catch(() => {});
  }
  pushRenderRow();
}

// 알림을 눌러 들어왔으면 '열어 봄' 기록 + 저녁 알림이면 기록 시트 열기
function _handlePushOpen() {
  const q = new URLSearchParams(location.search);
  if (q.get('from') !== 'push') return;
  const pid = Number(q.get('pid'));
  const kind = q.get('kind');
  if (pid) {
    sb.from('push_log').update({ opened_at: new Date().toISOString() }).eq('id', pid).is('opened_at', null)
      .then(() => {}, () => {});
  }
  try { history.replaceState(null, '', location.pathname); } catch (_) {}
  if (kind === 'evening' && typeof openRecordSheet === 'function') setTimeout(() => openRecordSheet(), 600);
}

// 아침 알림은 '오늘 앱을 안 연 사람'에게만 가므로, 앱을 다시 볼 때도 마지막 접속 시각을 맞춘다(1시간에 한 번)
function _touchSeen(force) {
  if (!currentUser) return;
  const now = Date.now();
  if (!force && now - _pushSeenAt < 3600 * 1000) return;
  _pushSeenAt = now;
  if (force) return; // 첫 진입은 auth.js가 이미 기록함
  sb.from('user_profiles').upsert({ id: currentUser.id, last_seen_at: new Date().toISOString() }, { onConflict: 'id' })
    .then(() => {}, () => {});
}

async function _loadPrefs() {
  if (!currentUser) return null;
  const { data } = await sb.from('notification_prefs')
    .select('enabled, evening_on, evening_time, morning_on').eq('user_id', currentUser.id).maybeSingle();
  _pushPrefs = data || null;
  return _pushPrefs;
}
async function _savePrefs(patch) {
  if (!currentUser) return false;
  const next = Object.assign({ enabled: true, evening_on: true, evening_time: '21:00', morning_on: true }, _pushPrefs || {}, patch);
  const { error } = await sb.from('notification_prefs').upsert({
    user_id: currentUser.id, enabled: next.enabled, evening_on: next.evening_on,
    evening_time: next.evening_time, morning_on: next.morning_on, updated_at: new Date().toISOString()
  }, { onConflict: 'user_id' });
  if (error) { console.warn('[push] 설정 저장 실패:', error.message); return false; }
  _pushPrefs = next;
  pushRenderRow();
  return true;
}

function _b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function _sameKey(sub) {
  try {
    const k = sub.options && sub.options.applicationServerKey;
    if (!k) return true;
    const a = new Uint8Array(k), b = _b64ToBytes(PUSH_VAPID_PUBLIC);
    return a.length === b.length && a.every((x, i) => x === b[i]);
  } catch (_) { return true; }
}

async function _subscribeAndSave() {
  if (!_pushReg) _pushReg = await navigator.serviceWorker.register('sw.js', { scope: './' });
  const reg = await navigator.serviceWorker.ready.then(() => _pushReg);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !_sameKey(sub)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: _b64ToBytes(PUSH_VAPID_PUBLIC) });
  }
  const j = sub.toJSON();
  const { error } = await sb.rpc('save_push_subscription', {
    p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_platform: pushEnv().platform
  });
  if (error) throw new Error(error.message);
  return true;
}

// 로그아웃할 때 이 기기 구독을 지운다(다른 사람이 이 폰으로 알림을 받지 않게)
async function pushOnSignOut() {
  try {
    if (!_pushReg) return;
    const sub = await _pushReg.pushManager.getSubscription();
    if (sub) await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  } catch (_) {}
}

/* ── 기록 저장 직후: 한 번에 시트 하나만 ── */
function pushAfterSave() {
  if (!currentUser) return;
  const env = pushEnv();
  if (pushPermission() === 'granted' && _pushPrefs) return; // 이미 켬
  if (env.inApp) {
    if (_canShow('inapp', 2)) { _snooze('inapp', 7); pushOpenSheet('inapp'); }
    return;
  }
  if (env.ios && !env.standalone) {
    if (_canShow('install', 2)) { _snooze('install', 7); pushOpenSheet('install'); }
    return;
  }
  if (!env.supported || pushPermission() === 'denied') return;
  if (_canShow('ask', 2)) pushOpenSheet('ask');
}

/* ── 시트 ── */
function _sheetEl() {
  let el = document.getElementById('push-sheet');
  if (!el) {
    el = document.createElement('div');
    el.id = 'push-sheet';
    el.className = 'sheet-backdrop';
    el.addEventListener('click', (e) => { if (e.target === el) pushCloseSheet(); });
    (document.querySelector('.app-shell') || document.getElementById('app-main') || document.body).appendChild(el);
  }
  return el;
}
function pushCloseSheet() {
  const el = document.getElementById('push-sheet');
  if (el) el.classList.remove('open');
}
function _chips(selected, onPick) {
  return `<div class="push-times">${PUSH_TIMES.map((t) =>
    `<button class="log-tag${t === selected ? ' selected' : ''}" onclick="${onPick}('${t}')">${t}</button>`).join('')}</div>`;
}

function pushOpenSheet(kind) {
  const el = _sheetEl();
  const grip = '<div class="sheet-grip"></div>';
  let html = '';
  if (kind === 'ask') {
    _askTime = (_pushPrefs && _pushPrefs.evening_time) || '21:00';
    html = `${grip}
      <div class="push-moon" aria-hidden="true">🌙</div>
      <div class="sheet-title">매일 저녁 기록 알림 받을까요?</div>
      <div class="sheet-sub">오늘 기록을 이미 남긴 날엔 보내지 않아요.<br>잠금화면엔 '달의 기록'과 짧은 인사만 보여요.</div>
      <div class="push-label">알림 시간</div>
      <div id="push-ask-times">${_chips(_askTime, '_pushPickAskTime')}</div>
      <div class="push-actions">
        <button class="btn solid" onclick="pushAcceptAsk()">좋아요</button>
        <button class="sheet-cancel" onclick="pushLaterAsk()">나중에</button>
      </div>`;
  } else if (kind === 'install') {
    html = `${grip}
      <div class="sheet-title">홈 화면에 추가하면 알림을 받을 수 있어요</div>
      <div class="sheet-sub">아이폰은 홈 화면에 추가한 앱에서만 알림이 와요.<br>앱처럼 한 번에 열리기도 해요.</div>
      <ol class="push-steps">
        <li><span class="push-step-n">1</span><span>사파리 아래쪽 <b>공유 버튼</b>
          <svg class="push-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 00-1 1v8a1 1 0 001 1h14a1 1 0 001-1v-8a1 1 0 00-1-1h-1"/></svg>을 눌러요</span></li>
        <li><span class="push-step-n">2</span><span>목록에서 <b>홈 화면에 추가</b>를 골라요</span></li>
        <li><span class="push-step-n">3</span><span>오른쪽 위 <b>추가</b>를 누르고, 홈 화면의 달 아이콘으로 열어요</span></li>
      </ol>
      <button class="sheet-cancel" onclick="pushCloseSheet()">확인했어요</button>`;
  } else if (kind === 'inapp') {
    html = `${grip}
      <div class="sheet-title">사파리나 크롬에서 열어 주세요</div>
      <div class="sheet-sub">카카오톡 같은 앱 안에서는 알림을 받을 수 없어요.<br>주소를 복사해 사파리(아이폰)나 크롬(안드로이드)에 붙여 넣어 주세요.</div>
      <div class="push-actions">
        <button class="btn solid" onclick="pushCopyUrl()">주소 복사하기</button>
        <button class="sheet-cancel" onclick="pushCloseSheet()">닫기</button>
      </div>`;
  }
  el.innerHTML = `<div class="sheet push-sheet">${html}</div>`;
  el.classList.add('open');
}

function _pushPickAskTime(t) {
  _askTime = t;
  const box = document.getElementById('push-ask-times');
  if (box) box.innerHTML = _chips(_askTime, '_pushPickAskTime');
}

function pushLaterAsk() {
  _snooze('ask', 14);
  pushCloseSheet();
}

// [좋아요] — 아이폰은 버튼을 누른 그 순간에만 허용 창을 띄울 수 있어서 맨 먼저 부른다
async function pushAcceptAsk(fromSettings) {
  let perm;
  try { perm = await Notification.requestPermission(); } catch (_) { perm = pushPermission(); }
  if (!fromSettings) _pushSetState('ask', { count: 99 });
  if (perm !== 'granted') {
    pushCloseSheet();
    showToast(perm === 'denied' ? '알림이 꺼져 있어요. 마이페이지 > 알림 설정에서 켜는 법을 볼 수 있어요' : '나중에 마이페이지에서 켤 수 있어요');
    if (fromSettings) pushOpenSettings();
    return;
  }
  try {
    await _subscribeAndSave();
    await _savePrefs({ enabled: true, evening_on: true, evening_time: fromSettings ? ((_pushPrefs && _pushPrefs.evening_time) || '21:00') : _askTime, morning_on: true });
    showToast(`매일 ${(_pushPrefs && _pushPrefs.evening_time) || _askTime}에 달이 안부를 물을게요 🌙`);
  } catch (e) {
    console.warn('[push] 구독 실패:', e && e.message);
    showToast('알림을 켜지 못했어요. 잠시 뒤 다시 시도해 주세요');
  }
  if (fromSettings) pushOpenSettings(); else pushCloseSheet();
}

async function pushCopyUrl() {
  const url = location.origin + location.pathname;
  try { await navigator.clipboard.writeText(url); showToast('주소를 복사했어요'); }
  catch (_) { showToast(url); }
}

/* ── 마이페이지: 알림 설정 ── */
function pushRenderRow() {
  const sub = document.getElementById('push-row-sub');
  if (!sub) return;
  const env = pushEnv();
  const p = _pushPrefs;
  if (pushPermission() === 'granted' && p && p.enabled) {
    sub.textContent = p.evening_on ? `켜짐 · 저녁 ${p.evening_time}` : '켜짐';
  } else if (env.ios && !env.standalone) {
    sub.textContent = '홈 화면 추가 필요';
  } else {
    sub.textContent = '꺼짐';
  }
}

function _switch(on, onclick, label, sub) {
  return `<button class="push-switch-row" onclick="${onclick}" aria-pressed="${on}">
    <span class="sheet-row-body"><span class="sheet-row-title">${label}</span>${sub ? `<span class="sheet-row-sub">${sub}</span>` : ''}</span>
    <span class="push-switch${on ? ' on' : ''}" aria-hidden="true"><span></span></span>
  </button>`;
}

async function pushOpenSettings() {
  const el = _sheetEl();
  const env = pushEnv();
  const perm = pushPermission();
  if (currentUser && !_pushPrefs) await _loadPrefs().catch(() => {});
  const p = _pushPrefs;
  const grip = '<div class="sheet-grip"></div>';
  let body = '';

  if (env.inApp) {
    body = `<div class="sheet-sub">카카오톡 같은 앱 안에서는 알림을 받을 수 없어요.<br>사파리나 크롬에서 열어 주세요.</div>
      <div class="push-actions"><button class="btn solid" onclick="pushCopyUrl()">주소 복사하기</button></div>`;
  } else if (env.ios && !env.standalone) {
    body = `<div class="sheet-sub">아이폰은 홈 화면에 추가한 앱에서만 알림을 받을 수 있어요.</div>
      <div class="push-actions"><button class="btn solid" onclick="pushOpenSheet('install')">추가하는 방법 보기</button></div>`;
  } else if (!env.supported) {
    body = `<div class="sheet-sub">이 브라우저는 알림을 지원하지 않아요.<br>아이폰은 iOS 16.4 이상, 안드로이드는 크롬에서 받을 수 있어요.</div>`;
  } else if (perm === 'denied') {
    body = `<div class="sheet-sub">휴대폰에서 이 앱의 알림이 막혀 있어요.</div>
      <div class="push-help">${env.ios
        ? '아이폰 <b>설정 → 알림 → 달의 기록</b>에서 알림 허용을 켜 주세요.'
        : '크롬 주소창 왼쪽 <b>자물쇠(또는 ⓘ) → 권한 → 알림</b>을 허용으로 바꿔 주세요.'}</div>`;
  } else if (perm !== 'granted' || !p) {
    body = `<div class="sheet-sub">매일 저녁 기록 알림과 아침 예보 알림을 받을 수 있어요.<br>하루에 알림은 최대 1개예요.</div>
      <div class="push-actions"><button class="btn solid" onclick="pushAcceptAsk(true)">알림 켜기</button></div>`;
  } else {
    body = `<div class="sheet-sub">하루에 알림은 최대 1개, 밤 10시 이후엔 보내지 않아요.</div>
      <div class="push-list">
        ${_switch(p.enabled, `pushToggle('enabled')`, '알림 받기')}
        ${p.enabled ? `
          ${_switch(p.evening_on, `pushToggle('evening_on')`, '저녁 기록 알림', '오늘 기록을 남긴 날엔 보내지 않아요')}
          ${p.evening_on ? `<div class="push-time-row">${_chips(p.evening_time, 'pushSetTime')}</div>` : ''}
          ${_switch(p.morning_on, `pushToggle('morning_on')`, '아침 예보 알림', '오전 8:30, 아직 앱을 안 연 날만')}
        ` : ''}
      </div>
      <button class="push-test" onclick="pushSendTest()">테스트 알림 보내기</button>`;
  }

  el.innerHTML = `<div class="sheet push-sheet">${grip}
    <div class="sheet-title">알림 설정</div>
    ${body}
    <button class="sheet-cancel" onclick="pushCloseSheet()">닫기</button>
  </div>`;
  el.classList.add('open');
}

async function pushToggle(field) {
  if (!_pushPrefs) return;
  const ok = await _savePrefs({ [field]: !_pushPrefs[field] });
  if (!ok) showToast('저장하지 못했어요. 잠시 뒤 다시 눌러 주세요');
  pushOpenSettings();
}
async function pushSetTime(t) {
  const ok = await _savePrefs({ evening_time: t });
  if (!ok) showToast('저장하지 못했어요. 잠시 뒤 다시 눌러 주세요');
  pushOpenSettings();
}

async function pushSendTest() {
  try {
    await _subscribeAndSave();
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}`, apikey: SUPABASE_KEY },
      body: JSON.stringify({ test: true })
    });
    if (r.status === 429) showToast('테스트는 하루 5번까지 보낼 수 있어요');
    else if (!r.ok) showToast('테스트 알림을 보내지 못했어요');
    else showToast('테스트 알림을 보냈어요. 잠시 뒤 도착해요');
  } catch (_) {
    showToast('테스트 알림을 보내지 못했어요');
  }
}
