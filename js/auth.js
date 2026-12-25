/* 달의 기록 — 인증: 카카오 로그인, 로그아웃, 스플래시 전환, 프로필(닉네임), 탈퇴 */

let currentUser = null;

// 나머지 스크립트(records.js·ui.js·trips.js 등)가 모두 실행된 시점.
// 이 파일은 defer라 항상 DOMContentLoaded 전에 실행되므로 여기서 걸어 두면 놓치지 않는다
const _scriptsReady = document.readyState === 'complete'
  ? Promise.resolve()
  : new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));

/* ── 스플래시: 세션 로드와 병행하고, 최소 노출 시간 뒤 자연스럽게 걷힌다 ── */
const SPLASH_MIN_MS = 1700;
const _splashT0 = Date.now();
let _splashHidden = false;

function _actuallyHideSplash() {
  if (_splashHidden) return;
  _splashHidden = true;
  const sp = document.getElementById('splash');
  if (!sp) return;
  sp.classList.add('gone');
  setTimeout(() => { sp.style.display = 'none'; }, 1100);
}

function hideSplash(force) {
  if (_splashHidden) return;
  const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - _splashT0));
  if (force || wait === 0) _actuallyHideSplash();
  else setTimeout(_actuallyHideSplash, wait);
}

function skipSplash() { _actuallyHideSplash(); }

/* ── 인증 ── */
async function signInWithKakao() {
  if (SB_OFFLINE) { location.reload(); return; }
  try {
    await sb.auth.signInWithOAuth({
      provider: 'kakao',
      options: {
        redirectTo: APP_BASE_PATH,
        scopes: 'profile_nickname profile_image'
      }
    });
  } catch (e) {
    showToast('연결이 잠시 불안정해요. 다시 시도해 주세요.');
  }
}

async function signOut() {
  if (typeof pushOnSignOut === 'function') await pushOnSignOut();
  if (typeof tripsOnSignOut === 'function') tripsOnSignOut();
  if (typeof questionCacheClear === 'function') questionCacheClear();
  _authGen++;
  // 서버에 닿지 못해 로그아웃이 실패해도 이 기기의 로그인 정보는 반드시 지운다
  let failed = false;
  try { const r = await sb.auth.signOut(); failed = !!(r && r.error); } catch (_) { failed = true; }
  if (failed) { try { await sb.auth.signOut({ scope: 'local' }); } catch (_) {} }
  currentUser = null;
  clearHealthCache(true);
  _hideLoadError();
  showLoginScreen();
}

/* ── 이 기기에 저장해 둔 건강 기록 캐시 ──
   생리·상태 기록 캐시는 이름에 회원 구분이 없어, 누구 것인지 CACHE_OWNER_KEY에 적어 둔다.
   로그아웃하면 대화·예보까지 지우고, 다른 회원이 들어오면 화면을 보여 주기 전에 기록 캐시를 지운다. (원본은 서버에 있음) */
const CACHE_OWNER_KEY = 'cache_owner';
let _authGen = 0; // 로그아웃할 때마다 올라간다. 기다리던 앱 진입이 로그아웃 뒤에 이어지지 않게 한다

function clearHealthCache(all) {
  try {
    ['period_records_v2', 'period_logs_v1', CACHE_OWNER_KEY].forEach(k => localStorage.removeItem(k));
    if (all) Object.keys(localStorage).filter(k => k.startsWith('chat:') || k.startsWith('forecast:')).forEach(k => localStorage.removeItem(k));
  } catch (_) {}
  userNickname = '';
  if (all && typeof _chat !== 'undefined') { clearTimeout(_chat.timer); _chat.gen++; Object.assign(_chat, { uid: null, day: null, msgs: [], used: 0, persona: null, personaSet: null, sending: false, loaded: false, timer: null, replyTo: null, failed: false }); }
  if (typeof updateStatus === 'function') Promise.resolve(updateStatus()).catch(() => {});
}

function claimHealthCache(uid) {
  let owner = null;
  try { owner = localStorage.getItem(CACHE_OWNER_KEY); } catch (_) {}
  if (owner === uid) return;
  clearHealthCache(false);
  try { localStorage.setItem(CACHE_OWNER_KEY, uid); } catch (_) {}
}

function showLoginScreen() {
  if (typeof memoryOnAuth === 'function') memoryOnAuth(null);
  hideSplash();
  const app = document.getElementById('app-main');
  if (app) app.classList.remove('show');
  const login = document.getElementById('login-screen');
  if (!login) return;
  login.classList.add('show');
  if (typeof SB_OFFLINE !== 'undefined' && SB_OFFLINE) {
    const sub = login.querySelector('.login-sub');
    if (sub) sub.textContent = '연결이 잠시 불안정해요. 버튼을 누르면 다시 시도해요.';
  }
}

let _loadedUserId = null;

/* 만료된 토큰으로 데이터를 읽으면 게이트웨이가 401을 돌려준다.
   데이터를 불러오기 전에 세션이 유효한지 확인하고, 만료됐으면 새로 고친다. */
async function ensureFreshSession() {
  try {
    const { data } = await sb.auth.getSession();
    const s = data?.session;
    if (!s) return;
    const expMs = (s.expires_at || 0) * 1000;
    if (expMs && expMs < Date.now() + 60000) {
      const r = await sb.auth.refreshSession();
      if (r.error) console.warn('[auth] 세션 갱신 실패:', r.error.message);
    }
  } catch (e) {
    console.warn('[auth] 세션 확인 실패:', e);
  }
}

async function showApp(user) {
  if (!user) return;

  const isSameUser = currentUser && currentUser.id === user.id;
  const gen = _authGen;
  if (typeof memoryOnAuth === 'function') memoryOnAuth(user.id);
  if (!isSameUser) { currentUser = null; claimHealthCache(user.id); }

  hideSplash();
  const login = document.getElementById('login-screen');
  if (login) { login.classList.remove('show'); login.style.display = ''; }
  document.getElementById('app-main').classList.add('show');

  if (isSameUser) return;

  // 가입 동의를 받기 전에는 currentUser를 두지 않는다 → 기록 불러오기·AI 호출이 시작되지 않음
  const agreed = await ensureConsent(user);
  if (!agreed) return;
  // 로그인·동의 확인이 나머지 스크립트보다 먼저 끝나면 온보딩·닉네임·여행·알림이 빠지므로 기다린다
  await _scriptsReady;
  if (gen !== _authGen) return; // 기다리는 사이 로그아웃함
  if (currentUser && currentUser.id === user.id) return; // 로그인 신호가 연달아 와서 이미 들어옴
  currentUser = user;
  if (typeof maybeShowOnboarding === 'function') maybeShowOnboarding();

  try {
    await ensureFreshSession();

    // 마지막 접속일 업데이트
    sb.from('user_profiles')
      .upsert({ id: user.id, last_seen_at: new Date().toISOString() }, { onConflict: 'id' })
      .then(() => {}).catch(() => {});

    // 데이터 로드 (캐시로 먼저 그리고, DB 응답 뒤 다시 맞춘다)
    // 기록 파일(records.js)이 못 오거나 서버가 답하지 않으면 전에는 빈 홈('기록을 시작해보세요')만 보였다 → 한도를 두고 실패하면 안내
    await _loadDataSafely();
    await loadNickname();
    if (typeof renderNavAvatar === 'function') renderNavAvatar();
    if (document.getElementById('tab-mypage').classList.contains('active')) renderMypage();
    if (typeof pushInit === 'function') pushInit().catch((e) => console.warn('[push] 초기화 실패:', e && e.message));
    if (typeof tripsInit === 'function') tripsInit().catch((e) => console.warn('[trips] 초기화 실패:', e && e.message));
  } catch (e) {
    console.warn('[auth] 데이터 로드 실패:', e && e.message);
    try { updateStatus(); } catch (_) {}
    _showLoadError();
  }
}

/* ── 기록 불러오기: 기다림 한도 + 실패 안내 ── */
const DATA_LOAD_MS = 15000; // 기록을 서버에서 받아오는 최대 시간

async function _loadDataSafely() {
  if (typeof loadAllData !== 'function') throw new Error('기록 파일을 불러오지 못함');
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('기록 불러오기 시간 초과')), DATA_LOAD_MS);
  });
  try { await Promise.race([loadAllData(), timeout]); }
  finally { clearTimeout(timer); }
  _hideLoadError();
}

// 다른 화면 파일이 없어도 뜨도록 이 파일 안에서 직접 만든다(토스트는 ui.js에 있어 못 쓸 수 있음)
function _showLoadError() {
  let el = document.getElementById('load-error');
  if (!el) {
    el = document.createElement('div');
    el.id = 'load-error';
    el.setAttribute('role', 'alert');
    el.style.cssText = 'position:fixed;left:16px;right:16px;top:calc(env(safe-area-inset-top,0px) + 16px);z-index:9999;'
      + 'display:flex;align-items:center;gap:12px;padding:14px 16px;border-radius:18px;'
      + 'background:#2A2540;color:#fff;font-size:14px;line-height:1.4;box-shadow:0 8px 24px rgba(0,0,0,.18)';
    const msg = document.createElement('span');
    msg.style.flex = '1';
    msg.textContent = '기록을 불러오지 못했어요. 기록은 안전하게 남아 있어요.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '다시 시도';
    btn.style.cssText = 'flex:none;border:0;border-radius:999px;padding:8px 14px;background:#fff;color:#2A2540;font-size:14px;font-weight:600';
    btn.addEventListener('click', _retryLoad);
    el.append(msg, btn);
    document.body.appendChild(el);
  }
  el.hidden = false;
}

function _hideLoadError() {
  const el = document.getElementById('load-error');
  if (el) el.hidden = true;
}

async function _retryLoad() {
  // 기록 파일 자체가 없으면 새로고침 말고는 방법이 없다
  if (typeof loadAllData !== 'function') { location.reload(); return; }
  _hideLoadError();
  try {
    await ensureFreshSession();
    await _loadDataSafely();
    if (document.getElementById('tab-mypage')?.classList.contains('active') && typeof renderMypage === 'function') renderMypage();
  } catch (e) {
    console.warn('[auth] 다시 불러오기 실패:', e && e.message);
    _showLoadError();
  }
}

/* ── 인증 상태 감지 ── */
try {
  sb.auth.onAuthStateChange((event, session) => {
    if (session?.user) {
      showApp(session.user).catch((e) => console.warn('[auth] 앱 진입 실패:', e && e.message));
    } else if (event === 'INITIAL_SESSION' || event === 'SIGNED_OUT') {
      showLoginScreen();
    }
  });
} catch (e) {
  console.warn('[auth] 인증 상태 구독 실패:', e && e.message);
  showLoginScreen();
}

/* ── 카카오 콜백 보완 ──
   브라우저 캐시·bfcache 등으로 클라이언트가 콜백 해시를 소비하지 못한 경우,
   해시의 토큰으로 세션을 직접 복원한다. (정상 처리된 경우에는 아무 것도 하지 않음) */
async function recoverSessionFromUrlHash() {
  const hash = location.hash || '';
  if (!hash.includes('access_token=')) return false;
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');
  if (!access_token || !refresh_token) return false;
  try {
    const { data, error } = await sb.auth.setSession({ access_token, refresh_token });
    if (error || !data?.session) return false;
    history.replaceState(null, '', location.pathname + location.search);
    showApp(data.session.user);
    return true;
  } catch (e) {
    return false;
  }
}

(async () => {
  try {
    const { data } = await sb.auth.getSession();
    if (!data?.session) await recoverSessionFromUrlHash();
  } catch (e) {
    console.warn('[auth] 세션 확인 실패:', e && e.message);
    showLoginScreen();
  }
})();

/* ── 마이페이지: 닉네임 ── */
let userNickname = '';

async function loadNickname() {
  if (!currentUser) return;
  const { data } = await sb.from('user_profiles').select('nickname').eq('id', currentUser.id).maybeSingle();
  if (data?.nickname) {
    userNickname = data.nickname;
    updateNicknameUI();
  }
}

function updateNicknameUI() {
  const el = document.getElementById('mypage-nickname');
  if (el) el.textContent = userNickname || '닉네임 설정';
  const email = document.getElementById('mypage-email');
  if (email && !email.textContent) email.textContent = currentUser?.email || '';
  if (typeof renderNavAvatar === 'function') renderNavAvatar();
}

function toggleNicknameEdit() {
  const row = document.getElementById('nickname-input-row');
  const input = document.getElementById('nickname-input');
  if (!row || !input) return;
  const isShow = row.classList.toggle('show');
  if (isShow) {
    input.value = userNickname || '';
    input.focus();
  }
}

async function saveNickname() {
  const val = document.getElementById('nickname-input').value.trim();
  if (!val) return alert('닉네임을 입력해주세요');
  if (!currentUser) return;
  await sb.from('user_profiles').upsert({ id: currentUser.id, nickname: val });
  userNickname = val;
  updateNicknameUI();
  document.getElementById('nickname-input-row').classList.remove('show');
}

async function deleteAccount() {
  if (!confirm('정말 탈퇴하시겠어요? 모든 기록과 계정 정보가 삭제되고 복구할 수 없어요.')) return;
  // 서버에서 로그인 계정까지 지워 모든 테이블이 함께 삭제되게 한다
  try {
    await ensureFreshSession();
    const { data, error } = await sb.functions.invoke('delete-account', { body: { confirm: 'delete-my-account' } });
    if (error || !data?.ok) throw new Error(error?.message || 'delete failed');
  } catch (e) {
    console.warn('[auth] 탈퇴 실패:', e && e.message);
    showToast('탈퇴를 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    return;
  }
  try { await sb.auth.signOut({ scope: 'local' }); } catch (_) {}
  currentUser = null;
  _consentUserId = null;
  localStorage.clear();
  const c = document.getElementById('consent');
  if (c) c.hidden = true;
  showLoginScreen();
  showToast('탈퇴가 끝났어요. 그동안 고마웠어요.');
}

/* ── 가입 동의 (기획서 H) ──
   필수 5개(약관·개인정보·민감정보·국외 이전·만 14세)를 현재 버전으로 모두 받아야 앱을 쓸 수 있다.
   약관이 바뀌면 CONSENT_VERSION만 올리면 모두에게 다시 묻는다. */
const CONSENT_VERSION = '2026-12';
const CONSENT_KINDS = ['terms', 'privacy', 'sensitive', 'overseas', 'age14'];
let _consentUserId = null;
let _consentResolve = null;

function _consentCacheKey(uid) { return 'consent_' + uid; }

async function ensureConsent(user) {
  // 앱에 들어올 때마다 서버 기록으로 확인: 현재 버전의 필수 5개 중 하나라도 없으면 동의 화면
  try {
    const { data, error } = await sb.from('user_consents').select('kind')
      .eq('user_id', user.id).eq('version', CONSENT_VERSION);
    if (!error) {
      const have = new Set((data || []).map(r => r.kind));
      const ok = CONSENT_KINDS.every(k => have.has(k));
      try {
        if (ok) localStorage.setItem(_consentCacheKey(user.id), CONSENT_VERSION);
        else localStorage.removeItem(_consentCacheKey(user.id));
      } catch (_) {}
      return ok ? true : _openConsent(user);
    }
    console.warn('[consent] 확인 실패:', error.message);
  } catch (e) {
    console.warn('[consent] 확인 실패:', e && e.message);
  }
  // 서버 확인이 안 될 때만(오프라인 등) 이 기기에서 전에 모두 동의한 기록을 믿는다. AI는 서버가 따로 막는다.
  try { if (localStorage.getItem(_consentCacheKey(user.id)) === CONSENT_VERSION) return true; } catch (_) {}
  return _openConsent(user);
}

function _openConsent(user) {
  const el = document.getElementById('consent');
  if (!el) return Promise.resolve(true);
  _consentUserId = user.id;
  // 가입한 지 10분이 넘은 계정 = 기존 회원 → 안내 문구와 탈퇴 버튼
  const isExisting = user.created_at && (Date.now() - new Date(user.created_at).getTime() > 10 * 60 * 1000);
  const sub = document.getElementById('consent-sub');
  if (sub) sub.textContent = isExisting
    ? '달의 기록에 이용약관과 개인정보 처리방침이 생겼어요. 남긴 기록은 그대로예요. 계속 쓰시려면 확인해 주세요.'
    : '몸과 마음의 기록은 소중한 정보라, 어떻게 다루는지 먼저 알려 드릴게요.';
  const leave = document.getElementById('cs-leave');
  if (leave) leave.hidden = !isExisting;
  el.querySelectorAll('input[type=checkbox]').forEach(i => { i.checked = false; });
  consentSync();
  el.hidden = false;
  return new Promise(resolve => { _consentResolve = resolve; });
}

function consentToggleAll(on) {
  document.querySelectorAll('#consent [data-consent]').forEach(i => { i.checked = on; });
  consentSync();
}

function consentSync() {
  const boxes = [...document.querySelectorAll('#consent [data-consent]')];
  const all = boxes.every(i => i.checked);
  const allEl = document.getElementById('cs-all');
  if (allEl) allEl.checked = all;
  const go = document.getElementById('cs-go');
  if (go) go.disabled = !all;
}

async function consentSubmit() {
  const uid = _consentUserId;
  if (!uid) return;
  const go = document.getElementById('cs-go');
  if (go) { go.disabled = true; go.textContent = '저장하는 중…'; }
  const rows = CONSENT_KINDS.map(kind => ({ user_id: uid, kind, version: CONSENT_VERSION }));
  const { error } = await sb.from('user_consents').upsert(rows, { onConflict: 'user_id,kind,version', ignoreDuplicates: true });
  if (go) go.textContent = '동의하고 시작하기';
  if (error) {
    console.warn('[consent] 저장 실패:', error.message);
    showToast('저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    consentSync();
    return;
  }
  try { localStorage.setItem(_consentCacheKey(uid), CONSENT_VERSION); } catch (_) {}
  document.getElementById('consent').hidden = true;
  const r = _consentResolve; _consentResolve = null;
  if (r) r(true);
}

async function consentDecline() {
  document.getElementById('consent').hidden = true;
  const r = _consentResolve; _consentResolve = null;
  _consentUserId = null;
  if (r) r(false);
  await signOut();
}
