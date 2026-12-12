/* 달의 기록 — 오늘 상태 공유(v2 스냅샷): 링크 생성·공유 시트·클립보드
   공유 링크는 기존 라이브 공유 뷰(https://simchorok.github.io/period-tracker/?share=...)를 그대로 가리킨다. */

const KAKAO_SDK_SRC = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js';
const SHARE_VERSION = 2;
const SHARE_DEFAULT_CYCLE = 28;

// 절대 공유하지 않는 태그 (프라이버시 필터)
const SHARE_HIDDEN_TAGS = ['성관계', '피임', '냉이 많아요'];

// 페이즈 키 · 표시 이름 · 계절 기본 문장 (계절·호르몬으로 단정하지 않기 — 기획서 L)
const SHARE_PHASES = {
  winter: {
    key: 'menstrual', seasonKey: 'winter', season: '겨울', name: '생리기', emoji: '❄️',
    moonLabel: '초승달',
    insightTitle: '몸이 쉬어가는 때',
    insight: '생리 중인 며칠이에요. 평소보다 쉬어 갈 틈이 더 필요할 수 있어요.',
    insightShort: '지금은 생리 중인 며칠이에요.',
  },
  spring: {
    key: 'follicular', seasonKey: 'spring', season: '봄', name: '여포기', emoji: '🌱',
    moonLabel: '상현달',
    insightTitle: '기운이 차오르는 때',
    insight: '생리가 끝나고 몸이 다시 기운을 찾아가는 때예요.',
    insightShort: '지금은 기운이 다시 차오르는 때예요.',
  },
  summer: {
    key: 'ovulation', seasonKey: 'summer', season: '여름', name: '배란기', emoji: '☀️',
    moonLabel: '보름달',
    insightTitle: '주기의 한가운데',
    insight: '주기의 한가운데예요. 기운이 밝은 날이 많을 수 있어요.',
    insightShort: '지금은 주기의 한가운데예요.',
  },
  autumn: {
    key: 'luteal', seasonKey: 'autumn', season: '가을', name: '황체기', emoji: '🍂',
    moonLabel: '하현달',
    insightTitle: '다음 생리를 앞둔 때',
    insight: '다음 생리를 앞둔 때예요. 몸과 마음이 평소보다 쉽게 지칠 수 있어요.',
    insightShort: '지금은 다음 생리를 앞둔 때예요.',
  },
};

function sharePhaseMeta(phaseKey) {
  return Object.values(SHARE_PHASES).find(p => p.key === phaseKey) || null;
}

function shareSnapshotMeta(snap) {
  if (!snap) return null;
  return sharePhaseMeta(snap.phaseKey)
    || SHARE_PHASES[snap.seasonKey]
    || Object.values(SHARE_PHASES).find(p => String(snap.seasonName || '').includes(p.name))
    || null;
}

// 공유 카드(받는 사람 화면)와 같은 표기를 쓰기 위한 태그 이모지
const SHARE_TAG_EMOJI = {
  '행복해요': '😊', '평온해요': '😌', '자신감 넘쳐요': '💪', '집중이 잘 돼요': '🎯',
  '예민해요': '😤', '감정이 오락가락해요': '🎢', '불안해요': '😰', '무기력해요': '😔',
  '슬퍼요': '😢', '갑자기 눈물이 나요': '😢', '우울해요': '🌧️',
  '생리통': '🩸', '복통': '🫃', '두통': '🤕', '소화가 안 돼요': '😣', '소화가 안돼요': '😣',
  '허리통증': '🔥', '유방통': '💢', '두드러기/여드름': '😖', '메스꺼움': '🤢',
  '기력이 없어요': '😮‍💨', '온 몸이 쑤셔요': '😩', '식욕이 늘었어요': '🍽️',
  '입맛이 없어요': '🙁', '냉이 많아요': '💧', '어지러워요': '💫', '푹 잤어요': '😴',
  '피곤해요': '🥱', '활력 넘쳐요': '⚡', '보통이에요': '🌤', '좀 처져요': '🌧',
  '완전 방전': '🪫', '술 마심': '🍷', '운동함': '🏃',
};

function shareTagEmoji(tag) {
  return SHARE_TAG_EMOJI[tag] || '💗';
}

const SHARE_CARE_GROUPS = [
  { key: 'warmth', tags: ['생리통', '복통', '허리통증', '온 몸이 쑤셔요'],
    emoji: '🔥', title: '따뜻하게',
    text: '핫팩이나 따뜻한 차로 몸을 따뜻하게 해주면 훨씬 편해져요.' },
  { key: 'calm', tags: ['두통', '어지러워요'],
    emoji: '💧', title: '조용한 휴식',
    text: '불을 조금 낮추고 물을 자주 마시면서 조용히 쉬게 해주세요.' },
  { key: 'food', tags: ['소화가 안돼요', '소화가 안 돼요', '메스꺼움', '입맛이 없어요'],
    emoji: '🍲', title: '속 편한 메뉴',
    text: '자극적이지 않은 따뜻한 죽이나 수프 같은 메뉴가 좋아요.' },
  { key: 'buffer', tags: ['예민해요', '감정이 오락가락해요', '불안해요'],
    emoji: '🫶', title: '한 템포 천천히',
    text: '조금 예민할 수 있는 날이에요. 서두르지 않고 천천히 이야기해주면 좋아요.' },
  { key: 'comfort', tags: ['우울해요', '슬퍼요', '갑자기 눈물이 나요'],
    emoji: '🌙', title: '말 없이 곁에',
    text: '이유 없이 가라앉는 날이에요. 말없이 곁에 있어주는 것만으로도 큰 힘이 돼요.' },
  { key: 'rest', tags: ['완전 방전', '기력이 없어요', '좀 처져요', '피곤해요'],
    emoji: '🛌', title: '푹 쉬기',
    text: '오늘은 아무것도 안 해도 괜찮아요. 푹 쉴 수 있게 해주세요.' },
  { key: 'body', tags: ['유방통', '두드러기/여드름'],
    emoji: '🌿', title: '몸 배려',
    text: '카페인과 자극을 줄이고 편하게 해주세요.' },
  { key: 'snack', tags: ['식욕이 늘었어요'],
    emoji: '🍫', title: '간식 한 조각',
    text: '달콤한 간식이나 좋아하는 음식 한 조각이 도움이 돼요.' },
  { key: 'energy', tags: ['행복해요', '평온해요', '자신감 넘쳐요', '집중이 잘 돼요', '활력 넘쳐요'],
    emoji: '🌞', title: '가벼운 산책',
    text: '기분 좋은 에너지가 넘치는 날이에요. 같이 산책하거나 가벼운 약속을 잡아보세요.' },
];

// 통증·피로·기분 저하 신호가 있으면 '가벼운 산책'은 함께 띄우지 않는다
const SHARE_REST_KEYS = ['warmth', 'calm', 'food', 'buffer', 'comfort', 'rest'];

const SHARE_PHASE_CARE = {
  menstrual:  { emoji: '🍵', title: '따뜻하게', text: '따뜻한 차와 무리 없는 하루가 잘 맞아요.' },
  follicular: { emoji: '🌱', title: '가볍게 함께', text: '가볍게 산책하거나 함께 움직여봐도 좋아요.' },
  ovulation:  { emoji: '☀️', title: '즐거운 계획', text: '같이 즐거운 계획을 세워봐도 좋아요.' },
  luteal:     { emoji: '🍂', title: '조금 더 다정하게', text: '평소보다 쉽게 지칠 수 있어요. 조금 더 다정하게 대해주세요.' },
};

const SHARE_SOURCE_LABEL = {
  today: '오늘의 상태',
  pattern: '보통 이 시기에는 이런 편이에요',
  none: '아직 남긴 상태가 없어요',
};

// ── 태그 정리 ──
function sanitizeShareTags(list) {
  const seen = new Set();
  const out = [];
  (list || []).forEach(tag => {
    if (!tag || typeof tag !== 'string') return;
    if (SHARE_HIDDEN_TAGS.includes(tag)) return;
    if (seen.has(tag)) return;
    seen.add(tag);
    out.push(tag);
  });
  return out;
}

// ── 태그 추출: 오늘 기록 → 과거 반복 패턴 → 없음 ──
function pickShareTags(records, logs, today, phaseCls, cycleDay, cycle) {
  const todayLog = logs[today] || {};
  const todayTags = sanitizeShareTags([
    ...(todayLog.mood || []),
    ...(todayLog.symptom || []),
    ...(todayLog.energy || []),
  ]).slice(0, 5);
  if (todayTags.length) return { tags: todayTags, tagSource: 'today' };

  const counts = {};
  const order = [];
  const sorted = [...(records || [])].sort((a, b) => a.start > b.start ? 1 : -1);
  sorted.forEach(r => {
    for (let d = 1; d <= cycle; d++) {
      const ds = addDays(r.start, d - 1);
      if (ds >= today) continue;
      const samePhase = getCyclePhase(d, cycle, (r.end ? dateDiff(r.end, r.start) + 1 : undefined)) === phaseCls;
      const nearDay = Math.abs(d - cycleDay) <= 2;
      if (!samePhase && !nearDay) continue;
      const log = logs[ds];
      if (!log) continue;
      sanitizeShareTags([
        ...(log.mood || []),
        ...(log.symptom || []),
        ...(log.energy || []),
      ]).forEach(tag => {
        if (!(tag in counts)) order.push(tag);
        counts[tag] = (counts[tag] || 0) + 1;
      });
    }
  });

  const repeated = order
    .filter(tag => counts[tag] >= 2)
    .sort((a, b) => counts[b] - counts[a])
    .slice(0, 4);
  if (repeated.length) return { tags: repeated, tagSource: 'pattern' };

  return { tags: [], tagSource: 'none' };
}

// ── 케어 힌트: 우선순위 그룹 최대 2개 ──
function pickCareHints(tags, phaseKey) {
  const set = new Set(tags || []);
  let matched = SHARE_CARE_GROUPS.filter(g => g.tags.some(t => set.has(t)));

  if (matched.some(g => SHARE_REST_KEYS.includes(g.key))) {
    matched = matched.filter(g => g.key !== 'energy');
  }

  const hints = matched
    .slice(0, 2)
    .map(g => ({ emoji: g.emoji, title: g.title, text: g.text }));
  if (hints.length) return hints;

  const fallback = SHARE_PHASE_CARE[sharePhaseMeta(phaseKey) ? phaseKey : 'follicular']
    || SHARE_PHASE_CARE.follicular;
  return [{ emoji: fallback.emoji, title: fallback.title, text: fallback.text }];
}

// ── 스냅샷 생성 (앱이 계산하는 기본 재료) ──
function buildShareSnapshot() {
  const records = loadRecords();
  if (!records.length) return null;

  const logs = loadLogs();
  const today = getTodayStr();
  const sorted = [...records].sort((a, b) => a.start > b.start ? 1 : -1);
  const last = sorted[sorted.length - 1];
  // 홈과 같은 계절 계산 (서버 기준)
  const info = seasonInfoAt(records, today);
  const cycle = info ? info.len : serverCycleLen(records);
  const cycleDay = Math.max(1, Math.min(dateDiff(today, last.start) + 1, cycle));
  const phaseCls = info ? info.key : getCyclePhase(cycleDay, cycle);
  const phase = SHARE_PHASES[phaseCls];

  // 오늘 남긴 태그만 공유. 지난 패턴은 서버(회원 메모리, 원래 있는 증상 제외)가 준 것만 씀
  const picked = pickShareTags(records, logs, today, phaseCls, cycleDay, cycle);
  const tags = picked.tagSource === 'today' ? picked.tags : [];
  const tagSource = tags.length ? 'today' : 'none';
  const nickname = (typeof userNickname === 'string' && userNickname.trim()) ? userNickname.trim() : '사용자';

  return {
    v: 4,
    nickname,
    date: today,
    cycleDay,
    cycleLength: cycle,
    phaseKey: phase.key,
    seasonKey: phase.seasonKey,
    phaseName: phase.name,
    seasonName: `${phase.season} · ${phase.name}`,
    seasonEmoji: phase.emoji,
    insightTitle: phase.insightTitle,
    insight: phase.insight,
    insightShort: phase.insightShort,
    tags: tags.slice(0, 5),
    tagSource,
    // 아래는 서버(share-note)가 채우는 재료
    line: '',
    often: [],
    soon: false,
    care: [],
    note: '',
  };
}

// ── URL 안전 인코딩 (UTF-8 → Base64URL) ──
function shareB64UrlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// v4: [4, 닉네임, 일차, 주기, 계절, 태그[], 태그출처, 날짜, 예보한줄, 이시기패턴[], 생리다가옴(0/1), 돌봄[[제목,문장]], 한마디, 돌봄칸끔(0/1)]
function buildShareUrl(snap) {
  const compact = [
    4,
    snap.nickname || '사용자',
    Number(snap.cycleDay) || 1,
    Number(snap.cycleLength) || SHARE_DEFAULT_CYCLE,
    snap.seasonKey || 'summer',
    Array.isArray(snap.tags) ? snap.tags.slice(0, 5) : [],
    snap.tagSource || 'none',
    snap.date || '',
    snap.line || '',
    Array.isArray(snap.often) ? snap.often.slice(0, 3) : [],
    snap.soon ? 1 : 0,
    (snap.care || []).slice(0, 2).map(c => [c.title || '', c.text || '']),
    snap.note || '',
    snap.noCare ? 1 : 0,
  ];
  return `${SHARE_BASE_PATH}?s=${shareB64UrlEncode(JSON.stringify(compact))}`;
}

// ── 공유 문구 (카카오·공유 시트 설명) ──
function buildShareMessage(snap) {
  const meta = shareSnapshotMeta(snap);
  const emoji = snap.seasonEmoji || (meta ? meta.emoji : '');
  const seasonName = snap.seasonName || (meta ? `${meta.season} · ${meta.name}` : '오늘');
  const name = snap.nickname || '사용자';
  const head = `${emoji} ${name}님의 오늘은 ${seasonName} ${Number(snap.cycleDay) || 1}일째예요.`;
  const lines = [head];
  if (snap.note) lines.push(snap.note);
  lines.push(snap.line || snap.insightShort || (meta ? meta.insightShort : ''));
  if (snap.tags && snap.tags.length) lines.push(`오늘의 상태 · ${snap.tags.map(t => `${shareTagEmoji(t)} ${t}`).join(' · ')}`);
  const topCare = (snap.care && snap.care[0]) || shareCareFor(snap)[0];
  if (topCare && !snap.noCare) lines.push(`${topCare.title ? topCare.title + ' — ' : ''}${topCare.text}`);
  return lines.filter(Boolean).join('\n\n');
}

// 받는 화면 '챙겨 주기': 서버가 만든 돌봄(이 사람에게 맞춘 것) 먼저, 모자라면 오늘 태그·이 시기 패턴에 맞는 기본 조언
function shareCareFor(snap) {
  const own = (snap.care || []).filter(c => c && c.text).slice(0, 2);
  if (own.length >= 2) return own;
  const base = pickCareHints([...(snap.tags || []), ...(snap.often || [])], snap.phaseKey);
  const seen = new Set(own.map(c => c.title));
  return [...own, ...base.filter(c => !seen.has(c.title))].slice(0, 2);
}

// ── 클립보드 복사 ──
async function copyShareLink(url) {
  const settled = (promise, ms) => Promise.race([
    promise.then(() => true).catch(() => false),
    new Promise(resolve => setTimeout(() => resolve(false), ms)),
  ]);
  try {
    if (navigator.clipboard && window.isSecureContext) {
      if (await settled(navigator.clipboard.writeText(url), 1500)) return true;
    }
  } catch (e) { /* 아래 fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

// ── 카카오 SDK (키가 설정된 경우에만 동적 로드) ──
let shareKakaoSdkPromise = null;
function loadKakaoSdk() {
  if (window.Kakao && typeof window.Kakao.init === 'function') return Promise.resolve(window.Kakao);
  if (shareKakaoSdkPromise) return shareKakaoSdkPromise;
  shareKakaoSdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = KAKAO_SDK_SRC;
    script.async = true;
    script.onload = () => resolve(window.Kakao);
    script.onerror = () => reject(new Error('kakao sdk load failed'));
    document.head.appendChild(script);
  });
  return shareKakaoSdkPromise;
}

async function shareViaKakao(snap, url) {
  const Kakao = await loadKakaoSdk();
  if (!Kakao || typeof Kakao.init !== 'function') throw new Error('kakao sdk unavailable');
  if (!Kakao.isInitialized()) Kakao.init(KAKAO_JS_KEY);
  if (!Kakao.Share || typeof Kakao.Share.sendDefault !== 'function') throw new Error('kakao share unavailable');
  Kakao.Share.sendDefault({
    objectType: 'feed',
    content: {
      title: `${snap.nickname}님의 오늘 · ${snap.seasonName}`,
      description: buildShareMessage(snap),
      imageUrl: SHARE_IMAGE_URL,
      link: { mobileWebUrl: url, webUrl: url },
    },
    buttons: [{ title: '상태 보기', link: { mobileWebUrl: url, webUrl: url } }],
  });
}

/* ══════════ 보내기 전 미리보기 시트 (기획서 L 3-5) ══════════ */
const SHARE_DAILY_LIMIT = 3;
const SHARE_NOTE_MAX = 60;
const SHARE_NOTE_CHIPS = ['오늘은 혼자 쉬고 싶어요', '따뜻한 거 먹고 싶어요', '말 걸어 주면 좋아요', '오늘 너무 피곤해요'];
const SHARE_PARTS = [
  { key: 'note', label: '한 마디' },
  { key: 'line', label: '오늘의 예보' },
  { key: 'tags', label: '오늘의 상태' },
  { key: 'often', label: '이 시기 패턴' },
  { key: 'care', label: '챙겨 주기' },
];
const _share = { snap: null, mat: null, noteRaw: '', notePolished: '', useRaw: false, off: {}, busy: false };

const _shareUid = () => (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : 'guest';
const _shareCountKey = () => `share-count:${_shareUid()}:${getTodayStr()}`;
function _shareCount() { return Number(localStorage.getItem(_shareCountKey()) || 0) || 0; }
function _shareCountUp() { try { localStorage.setItem(_shareCountKey(), String(_shareCount() + 1)); } catch (e) {} }
function _shareLoadOff() { try { return JSON.parse(localStorage.getItem('share-off') || '{}') || {}; } catch (e) { return {}; } }
function _shareSaveOff() { try { localStorage.setItem('share-off', JSON.stringify(_share.off)); } catch (e) {} }
// 하루 재료(예보 한 줄·패턴·돌봄)는 그날 한 번 받아 기기에 둔다 → 다시 열 때 AI를 또 부르지 않음
const _shareMatKey = () => `share-mat:${_shareUid()}:${getTodayStr()}`;

function _shareSheetEl() {
  let el = document.getElementById('share-sheet');
  if (!el) {
    el = document.createElement('div');
    el.id = 'share-sheet';
    el.className = 'sheet-backdrop';
    el.addEventListener('click', (e) => { if (e.target === el) closeShareSheet(); });
    (document.querySelector('.app-shell') || document.getElementById('app-main') || document.body).appendChild(el);
  }
  return el;
}
function closeShareSheet() {
  const el = document.getElementById('share-sheet');
  if (el) el.classList.remove('open');
}

function _shareLimitSheet() {
  const el = _shareSheetEl();
  el.innerHTML = `<div class="sheet share-sheet">
    <div class="sheet-grip"></div>
    <div class="sheet-title">오늘은 더 공유할 수 없어요</div>
    <div class="sheet-sub">공유는 하루 최대 ${SHARE_DAILY_LIMIT}번까지 할 수 있어요.<br>내일 다시 보내 주세요.</div>
    <button class="sheet-cancel shs-ok" onclick="closeShareSheet()">확인</button>
  </div>`;
  el.classList.add('open');
}

// 서버 재료 받기 (실패해도 앱 기본 재료로 공유는 됨)
async function _shareFetch(note) {
  const today = getTodayStr();
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(_shareMatKey()) || 'null'); } catch (e) {}
  if (cached && !note) return cached;
  if (typeof sb === 'undefined' || !sb || !sb.functions) return cached;
  try {
    const { data, error } = await sb.functions.invoke('share-note', { body: { date: today, note: note || '', want_care: !cached && !note } });
    if (error || !data) return cached;
    const mat = {
      line: typeof data.line === 'string' ? data.line : '',
      often: Array.isArray(data.often) ? data.often.filter(t => typeof t === 'string') : [],
      soon: !!data.soon,
      care: cached ? cached.care : (Array.isArray(data.care) ? data.care : []),
      limited: !!data.limited,
    };
    try { localStorage.setItem(_shareMatKey(), JSON.stringify({ ...mat, limited: false })); } catch (e) {}
    return { ...mat, note: data.polished ? String(data.note || '') : '', notePolished: !!data.polished };
  } catch (e) {
    return cached;
  }
}

function _shareApplyMat(snap, mat) {
  if (!mat) return snap;
  const out = { ...snap, line: mat.line || '', often: (mat.often || []).slice(0, 3), soon: !!mat.soon,
    care: (mat.care || []).filter(c => c && c.text).slice(0, 2).map(c => ({ title: String(c.title || ''), text: String(c.text || '') })) };
  return out;
}

// 실제로 보낼 스냅샷 (끈 칸은 비움)
function _shareFinal() {
  const s = { ..._share.snap };
  const note = _share.useRaw ? _share.noteRaw : (_share.notePolished || _share.noteRaw);
  s.note = _share.off.note ? '' : (note || '').trim().slice(0, 90);
  if (_share.off.line) s.line = '';
  if (_share.off.tags) { s.tags = []; s.tagSource = 'none'; }
  if (_share.off.often) { s.often = []; s.soon = false; }
  if (_share.off.care) { s.care = []; s.noCare = true; }
  return s;
}

function _shareRenderSheet() {
  const el = _shareSheetEl();
  const s = _share.snap;
  const fin = _shareFinal();
  const has = { note: !!(_share.noteRaw || '').trim(), line: !!s.line, tags: !!(s.tags && s.tags.length), often: !!((s.often && s.often.length) || s.soon), care: true };
  const toggles = SHARE_PARTS.filter(p => has[p.key]).map(p =>
    `<button class="log-tag${_share.off[p.key] ? '' : ' selected'}" onclick="_shareToggle('${p.key}')">${p.label}</button>`).join('');
  const polishedRow = _share.notePolished && _share.noteRaw.trim()
    ? `<div class="shs-polish">
        <button class="shs-mini${_share.useRaw ? '' : ' on'}" onclick="_shareUseRaw(false)">다듬은 문장</button>
        <button class="shs-mini${_share.useRaw ? ' on' : ''}" onclick="_shareUseRaw(true)">내가 쓴 그대로</button>
      </div>` : '';
  el.innerHTML = `<div class="sheet share-sheet">
    <div class="sheet-grip"></div>
    <div class="sheet-title">오늘 상태 공유</div>
    <div class="sheet-sub">받는 사람에게는 아래 화면 그대로 보여요</div>
    <div class="shs-label">지금 내 상태를 한 마디로 남겨요 <span class="shs-count" id="shs-count">${(_share.noteRaw || '').length}/${SHARE_NOTE_MAX}</span></div>
    <div class="shs-note-row">
      <input class="shs-note" id="shs-note" maxlength="${SHARE_NOTE_MAX}" placeholder="예: 오늘 너무 피곤해요" value="${escapeHtml(_share.noteRaw)}" oninput="_shareNoteInput(this.value)">
      <button class="shs-polish-btn" id="shs-polish-btn" onclick="_sharePolish()" ${_share.noteRaw.trim() && !_share.busy ? '' : 'disabled'}>${_share.busy ? '다듬는 중…' : '다듬기'}</button>
    </div>
    <div class="shs-chips">${SHARE_NOTE_CHIPS.map(c => `<button class="shs-chip" onclick="_shareChip(this.textContent)">${escapeHtml(c)}</button>`).join('')}</div>
    ${polishedRow}
    ${toggles ? `<div class="shs-label">받는 사람에게 보여 줄 칸</div><div class="shs-toggles">${toggles}</div>` : ''}
    <div class="shs-preview share-view sv-preview" data-season="${escapeHtml(fin.seasonKey && SHARE_SEASON_LABEL[fin.seasonKey] ? fin.seasonKey : 'none')}">${renderShareHtml(fin, { preview: true })}</div>
    <div class="shs-actions">
      <button class="sheet-cancel shs-close" onclick="closeShareSheet()">닫기</button>
      <button class="btn-save shs-send" onclick="_shareSend()">보내기</button>
    </div>
    <div class="shs-left">오늘 ${Math.max(0, SHARE_DAILY_LIMIT - _shareCount())}번 더 보낼 수 있어요</div>
  </div>`;
  el.classList.add('open');
}

function _shareRefreshPreview() {
  const box = document.querySelector('#share-sheet .shs-preview');
  if (!box) return _shareRenderSheet();
  box.innerHTML = renderShareHtml(_shareFinal(), { preview: true });
}
function _shareToggle(k) { _share.off[k] = !_share.off[k]; _shareSaveOff(); _shareRenderSheet(); }
function _shareUseRaw(v) { _share.useRaw = !!v; _shareRenderSheet(); }
function _shareNoteInput(v) {
  const before = !!_share.noteRaw.trim();
  _share.noteRaw = String(v || '').slice(0, SHARE_NOTE_MAX);
  _share.notePolished = '';  // 고치면 다듬은 문장은 버림 (다시 다듬기 가능)
  _share.useRaw = false;
  const c = document.getElementById('shs-count'); if (c) c.textContent = `${_share.noteRaw.length}/${SHARE_NOTE_MAX}`;
  const b = document.getElementById('shs-polish-btn'); if (b) b.disabled = !_share.noteRaw.trim() || _share.busy;
  if (before !== !!_share.noteRaw.trim()) {
    // 한 마디 칸이 생기거나 없어질 때만 시트를 다시 그림 (입력 중 포커스 유지)
    const pos = document.getElementById('shs-note')?.selectionStart;
    _shareRenderSheet();
    const inp = document.getElementById('shs-note'); if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (e) {} }
  } else _shareRefreshPreview();
}
function _shareChip(t) { _shareNoteInput(t); const inp = document.getElementById('shs-note'); if (inp) inp.value = _share.noteRaw; }

async function _sharePolish() {
  const note = _share.noteRaw.trim();
  if (!note || _share.busy) return;
  _share.busy = true; _shareRenderSheet();
  const mat = await _shareFetch(note);
  _share.busy = false;
  if (mat && mat.limited) showToast('오늘 다듬기를 모두 써서, 쓴 그대로 보낼게요');
  else if (!mat || !mat.notePolished) showToast('지금은 다듬지 못해서, 쓴 그대로 보낼게요');
  _share.notePolished = mat && mat.notePolished ? mat.note : '';
  if (mat) _share.snap = _shareApplyMat(_share.snap, mat);
  _shareRenderSheet();
}

async function _shareSend() {
  if (_shareCount() >= SHARE_DAILY_LIMIT) { _shareLimitSheet(); return; }
  const snap = _shareFinal();
  const url = buildShareUrl(snap);
  window.__lastShareUrl = url;
  const title = `${snap.nickname}님의 오늘 상태 · 달의 기록`;
  const text = buildShareMessage(snap);
  _shareCountUp();
  closeShareSheet();

  if (typeof KAKAO_JS_KEY === 'string' && KAKAO_JS_KEY.trim()) {
    try { await shareViaKakao(snap, url); return; }
    catch (e) { console.warn('[share] kakao 공유 실패, 기본 공유로 전환:', e); }
  }
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return; }
    catch (e) { /* 취소·실패 → 링크 복사 */ }
  }
  const copied = await copyShareLink(url);
  showToast(copied ? '공유 링크를 복사했어요' : '링크를 복사하지 못했어요. 주소창의 주소를 복사해 주세요.');
}

// ── 공유 버튼 ──
async function shareTodayStatus() {
  if (_shareCount() >= SHARE_DAILY_LIMIT) { _shareLimitSheet(); return; }
  const snap = buildShareSnapshot();
  if (!snap) {
    showToast('생리 기록을 먼저 남기면 오늘 상태를 공유할 수 있어요');
    return;
  }
  if (typeof KAKAO_JS_KEY === 'string' && KAKAO_JS_KEY.trim()) loadKakaoSdk().catch(() => {});
  Object.assign(_share, { snap, noteRaw: '', notePolished: '', useRaw: false, busy: false, off: _shareLoadOff() });
  _shareRenderSheet();
  const mat = await _shareFetch('');
  if (mat && _share.snap === snap) { _share.snap = _shareApplyMat(snap, mat); _shareRenderSheet(); }
}

/* ── 공유 받은 화면 (?s=) — 로그인 없이 보이는 전용 뷰 ── */
const SHARE_SEASON_LABEL = { winter: '겨울', spring: '봄', summer: '여름', autumn: '가을' };

function shareB64UrlDecode(code) {
  let s = String(code || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function shareCycleBounds(cycleLength) {
  const cycle = Math.min(60, Math.max(10, Math.round(Number(cycleLength) || SHARE_DEFAULT_CYCLE)));
  return { cycle };
}

// 링크에서 온 글자: 문자열만, 제어 문자 제거, 길이 제한
function shareStr(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function parseShareParam() {
  const sp = new URLSearchParams(location.search);
  const raw = sp.get('s') || sp.get('share');
  if (!raw || raw.length > 8000) return null;
  try {
    let data = JSON.parse(shareB64UrlDecode(raw));
    if (Array.isArray(data) && data.length >= 5 && (data[0] === 3 || data[0] === 4)) {
      const seasonKey = SHARE_PHASES[data[4]] ? data[4] : 'summer';
      const meta = SHARE_PHASES[seasonKey];
      const tags = Array.isArray(data[5]) ? data[5] : [];
      const v4 = data[0] === 4;
      data = {
        v: data[0],
        nickname: shareStr(data[1], 20) || '사용자',
        cycleDay: Number(data[2]) || 1,
        cycleLength: Number(data[3]) || SHARE_DEFAULT_CYCLE,
        seasonKey,
        seasonName: `${meta.season} · ${meta.name}`,
        tags,
        tagSource: typeof data[6] === 'string' ? data[6] : (tags.length ? 'today' : 'none'),
        date: v4 && /^\d{4}-\d{2}-\d{2}$/.test(String(data[7] || '')) ? data[7] : '',
        line: v4 ? shareStr(data[8], 80) : '',
        often: v4 && Array.isArray(data[9]) ? data[9].map(t => shareStr(t, 20)).filter(Boolean) : [],
        soon: v4 ? data[10] === 1 : false,
        care: v4 && Array.isArray(data[11]) ? data[11].filter(Array.isArray).map(c => ({ title: shareStr(c[0], 16), text: shareStr(c[1], 60) })).filter(c => c.text) : [],
        note: v4 ? shareStr(data[12], 90) : '',
        noCare: v4 && data[13] === 1,
      };
    }
    if (!data || typeof data !== 'object' || !data.seasonName) return null;
    data.nickname = shareStr(String(data.nickname || ''), 20) || '사용자';
    data.seasonName = String(data.seasonName);
    data.tags = sanitizeShareTags(Array.isArray(data.tags) ? data.tags.map(t => shareStr(t, 20)) : []).slice(0, 5);
    data.often = sanitizeShareTags(Array.isArray(data.often) ? data.often : []).slice(0, 3);
    const meta = shareSnapshotMeta(data);
    data.phaseKey = meta ? meta.key : null;
    data.seasonKey = meta ? meta.seasonKey : (data.seasonKey || null);
    data.cycleLength = shareCycleBounds(data.cycleLength).cycle;
    data.cycleDay = Math.min(data.cycleLength, Math.max(1, Math.round(Number(data.cycleDay) || 1)));
    // 계절 문장은 항상 앱의 새 문장 사용 (옛 링크의 호르몬 문장은 쓰지 않음)
    data.insightTitle = meta ? meta.insightTitle : '';
    data.insight = meta ? meta.insight : '';
    data.care = (Array.isArray(data.care) ? data.care : []).slice(0, 2)
      .filter(c => c && c.text).map(c => ({ title: shareStr(c.title || '', 16), text: shareStr(c.text, 60) }));
    data.line = shareStr(data.line || '', 80);
    data.note = shareStr(data.note || '', 90);
    data.soon = data.soon === true;
    data.noCare = data.noCare === true;
    data.date = /^\d{4}-\d{2}-\d{2}$/.test(String(data.date || '')) ? data.date : '';
    if (!SHARE_SOURCE_LABEL[data.tagSource]) data.tagSource = data.tags.length ? 'today' : 'none';
    return data;
  } catch (e) {
    return null;
  }
}

// 공유한 날로부터 며칠 지났는지 (받는 사람 기기 날짜 기준)
function shareAgeDays(date) {
  if (!date) return 0;
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  const a = Date.UTC(y, m - 1, d), b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b - a) / 86400000);
}

// 받는 화면 본문 (실제 화면과 보내기 전 미리보기가 같이 씀). 모든 글자는 escapeHtml
function renderShareHtml(snap, opts) {
  const preview = !!(opts && opts.preview);
  const season = snap.seasonKey && SHARE_SEASON_LABEL[snap.seasonKey] ? snap.seasonKey : 'none';
  const name = escapeHtml(snap.nickname);
  const age = preview ? 0 : shareAgeDays(snap.date);
  const stale = age >= 2;
  const dateTxt = snap.date ? `${Number(snap.date.slice(5, 7))}월 ${Number(snap.date.slice(8, 10))}일` : '';
  const dateLine = !dateTxt ? '' : stale ? `<div class="sv-date stale">${dateTxt}의 상태예요 · 며칠 전 공유</div>` : `<div class="sv-date">${dateTxt} 기준</div>`;
  const ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12h15M13.4 5.9l6.1 6.1-6.1 6.1"/></svg>';
  const cta = preview ? '' : `<button class="sv-cta" onclick="leaveShareView()"><span class="sv-cta-orb" aria-hidden="true"></span><span class="sv-cta-t">나도 달의 기록 시작하기</span><span class="sv-cta-go" aria-hidden="true">${ARROW}</span></button>`;

  const noteHtml = snap.note ? `<div class="sv-card sv-note"><div class="sv-k">${name}님이 남긴 한 마디</div><p class="sv-insight">${escapeHtml(snap.note)}</p></div>` : '';
  const lineHtml = snap.line && !stale
    ? `<div class="sv-card"><div class="sv-k">오늘의 예보</div><p class="sv-insight">${escapeHtml(snap.line)}</p></div>`
    : (snap.insight ? `<div class="sv-card"><div class="sv-k">지금은 ${escapeHtml(snap.insightTitle)}</div><p class="sv-insight">${escapeHtml(snap.insight)}</p></div>` : '');
  const tagsHtml = snap.tags.length
    ? `<div class="sv-card"><div class="sv-k">${escapeHtml(SHARE_SOURCE_LABEL[snap.tagSource] || SHARE_SOURCE_LABEL.today)}</div><div class="sv-tags">${snap.tags.map(t => `<span class="sv-tag">${escapeHtml(t)}</span>`).join('')}</div></div>`
    : (snap.v === 4 ? '' : '<div class="sv-card"><div class="sv-k">오늘의 상태</div><div class="sv-empty">오늘은 따로 남긴 상태가 없어요</div></div>');
  const seasonWord = SHARE_SEASON_LABEL[snap.seasonKey] || '이 시기';
  const oftenHtml = (snap.often && snap.often.length) || snap.soon
    ? `<div class="sv-card"><div class="sv-k">이 시기 ${name}님은</div>
        ${snap.often && snap.often.length ? `<p class="sv-often">${escapeHtml(seasonWord)}엔 보통 이런 날이 자주 와요</p><div class="sv-tags">${snap.often.map(t => `<span class="sv-tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
        ${snap.soon && !stale ? '<p class="sv-soon">곧 생리가 시작될 수 있어요</p>' : ''}
      </div>` : '';
  const care = snap.noCare ? [] : shareCareFor(snap);
  const careHtml = care.map(c => `
      <div class="sv-care-item"><span class="sv-care-orb" aria-hidden="true"></span>
        <div><div class="sv-care-t">${escapeHtml(c.title)}</div><div class="sv-care-x">${escapeHtml(c.text)}</div></div></div>`).join('');

  return `
    <div class="sv-inner">
      <div class="sv-brand">달의 기록</div>
      <div class="sv-hero">
        <img class="sv-shape" src="assets/season/light-${season}.webp?v=20261122a" alt="" decoding="async">
        <div class="sv-hero-tx">
          <div class="sv-name">${name}님의 오늘</div>
          <div class="sv-season">${SHARE_SEASON_LABEL[snap.seasonKey] || ''}</div>
          <div class="sv-day">생리 시작 후 ${Number(snap.cycleDay) || 1}일째</div>
          ${dateLine}
        </div>
      </div>
      ${noteHtml}
      ${lineHtml}
      ${tagsHtml}
      ${oftenHtml}
      ${careHtml ? `<div class="sv-card"><div class="sv-k">이렇게 챙겨주면 좋아요</div>${careHtml}</div>` : ''}
      ${cta}
      ${preview ? '' : '<div class="sv-foot">달마다 달라지는 몸과 마음의 리듬을 기록해요</div>'}
    </div>`;
}

function renderShareView() {
  const view = document.getElementById('share-view');
  if (!view) return;
  document.documentElement.classList.add('share-mode');
  const snap = parseShareParam();

  if (!snap) {
    const ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12h15M13.4 5.9l6.1 6.1-6.1 6.1"/></svg>';
    view.dataset.season = 'none';
    view.innerHTML = `
      <div class="sv-inner">
        <div class="sv-brand">달의 기록</div>
        <div class="sv-card sv-error">
          <div class="sv-err-t">공유 링크를 읽을 수 없어요</div>
          <div class="sv-err-s">링크가 조금 잘렸을 수 있어요.<br>보낸 사람에게 다시 공유를 부탁해주세요.</div>
        </div>
        <button class="sv-cta" onclick="leaveShareView()"><span class="sv-cta-orb" aria-hidden="true"></span><span class="sv-cta-t">달의 기록 둘러보기</span><span class="sv-cta-go" aria-hidden="true">${ARROW}</span></button>
      </div>`;
    view.hidden = false;
    return;
  }

  view.dataset.season = snap.seasonKey && SHARE_SEASON_LABEL[snap.seasonKey] ? snap.seasonKey : 'none';
  view.innerHTML = renderShareHtml(snap);
  view.hidden = false;
}

function leaveShareView() {
  location.replace(SHARE_BASE_PATH);
}

const shareSearch = new URLSearchParams(location.search);
if (shareSearch.has('s') || shareSearch.has('share')) renderShareView();
