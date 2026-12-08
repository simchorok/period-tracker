/* 달의 기록 — 화면 모드(라이트/다크)와 계절 테마
   · 모드는 기기(localStorage 'dal_mode')에 저장해 다음 접속에도 유지 — 기본은 라이트
   · 계절은 오늘의 사이클 단계로 정해지고, 앱 전체의 분위기 색이 그 계절로 바뀐다(기록이 없으면 'none' 연핑크)
   · 생리일·가임기 표시 색은 계절과 상관없이 고정 */

const THEME_ASSET_V = '20261122a';
const SEASON_KEYS = ['winter', 'spring', 'summer', 'autumn', 'none'];
const SEASON_LABEL = { winter: '겨울', spring: '봄', summer: '여름', autumn: '가을' };

function getMode() {
  return document.documentElement.getAttribute('data-mode') === 'dark' ? 'dark' : 'light';
}

function getSeason() {
  const s = document.documentElement.getAttribute('data-season');
  return SEASON_KEYS.includes(s) ? s : 'none';
}

function _applyThemeChrome() {
  const mode = getMode();
  const season = getSeason();
  document.querySelectorAll('[data-mode-btn]').forEach(b => {
    const on = b.dataset.modeBtn === mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const img = document.getElementById('hero-shape');
  if (img) {
    const src = `assets/season/${mode}-${season}.webp?v=${THEME_ASSET_V}`;
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (bg) meta.setAttribute('content', bg);
  }
}

function setMode(mode) {
  const m = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-mode', m);
  try { localStorage.setItem('dal_mode', m); } catch (_) {}
  _applyThemeChrome();
}

function setSeason(key) {
  const k = SEASON_KEYS.includes(key) ? key : 'none';
  document.documentElement.setAttribute('data-season', k);
  try { localStorage.setItem('dal_season', k); } catch (_) {}
  _applyThemeChrome();
}

/* 히어로 위 날짜: 11월 21일 토요일 */
function renderHeroDate() {
  const el = document.getElementById('hero-date');
  if (!el) return;
  const d = new Date();
  const wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
  el.textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 ${wd}요일`;
}

/* 사이클 진행 라인: 네 계절 구간 비율 + 오늘 위치 */
function renderCycleProgress(day, cycleLen, periodDays) {
  const box = document.getElementById('cycle-progress');
  if (!box) return;
  const cycle = Math.min(45, Math.max(10, Math.round(cycleLen || 28)));
  const has = day > 0;
  const bounds = (typeof seasonBounds === 'function') ? seasonBounds(cycle, periodDays) : [];
  const cur = has ? getCyclePhase(Math.min(day, cycle), cycle, periodDays) : null;

  let bars = '', labels = '';
  bounds.forEach(b => {
    const w = (b.to - b.from + 1) / cycle * 100;
    bars += `<span class="cp-seg cp-${b.key}" style="width:calc(${w.toFixed(3)}% - 4px)"></span>`;
    labels += `<span class="cp-lab${b.key === cur ? ' on' : ''}" style="width:${w.toFixed(3)}%">${SEASON_LABEL[b.key]}</span>`;
  });
  let fill = '';
  if (has) {
    const pos = Math.min(day, cycle);
    const pct = ((pos - 0.5) / cycle * 100).toFixed(3);
    fill = `<span class="cp-fill" style="width:${pct}%"></span><span class="cp-knob" style="left:${pct}%"></span>`;
  }
  const left = has ? `생리 시작 후 <b>${day}일째</b>` : '이번 사이클';
  const right = has ? `${cycle}일 주기` : '—';
  box.innerHTML =
    `<div class="cp-head"><span>${left}</span><span>${right}</span></div>` +
    `<div class="cp-track">${bars}${fill}</div>` +
    `<div class="cp-labs">${labels}</div>`;
}

/* 주간 날짜: 오늘을 가운데에 두고 앞뒤 6일 — 생리일(주황)·가임기(보라) 점은 고정색 */
function renderWeekStrip(records) {
  const box = document.getElementById('week-strip');
  if (!box) return;
  const today = getTodayStr();
  const periodSet = new Set();
  (records || []).forEach(r => {
    if (!r || !r.start) return;
    const end = r.end || addDays(r.start, DEFAULT_DURATION - 1);
    for (let d = r.start; d <= end; d = addDays(d, 1)) periodSet.add(d);
  });
  const fertile = new Set();
  const pred = (records && records.length) ? getNextPredictions(records) : null;
  if (pred && pred.fertile) {
    for (let d = pred.fertile.start; d <= pred.fertile.end; d = addDays(d, 1)) fertile.add(d);
  }
  const wd = ['일', '월', '화', '수', '목', '금', '토'];
  let html = '';
  for (let i = -6; i <= 6; i++) {
    const ds = addDays(today, i);
    const [y, m, dd] = ds.split('-').map(Number);
    const dow = new Date(y, m - 1, dd).getDay();
    const dot = periodSet.has(ds) ? ' is-period' : (fertile.has(ds) ? ' is-fertile' : '');
    html += `<div class="wk-day${i === 0 ? ' today' : ''}${dot}">` +
            `<span class="wk-w">${wd[dow]}</span><span class="wk-d">${dd}</span><i></i></div>`;
  }
  box.innerHTML = html;
}

document.addEventListener('DOMContentLoaded', () => {
  renderHeroDate();
  _applyThemeChrome();
});

/* ── 홈: 인사이트 · 요약 · 배란/가임기 · 공유 · 리포트 띠 ── */

// 오늘의 예보 (작업 기획서 E): 서버 today-forecast가 지난 기록·회원 메모리로 2~3줄을 만들어 준다.
// 하루 한 번만 받아 기기에 저장 (사용자·날짜별). 아래에 식단 한 줄, 가을엔 몸무게 한 줄을 작게 붙인다.
const FORECAST_DIET = {
  winter: '철분이 많은 살코기·시금치·두부를 챙기고, 운동은 가볍게 해 봐요.',
  spring: '단백질과 채소를 고루 먹고, 근력 운동을 조금 늘려 봐도 좋아요.',
  summer: '단백질을 충분히 챙기고, 강도 있는 운동도 괜찮아요.',
  autumn: '짠 음식을 줄이면 붓기가 덜할 수 있어요. 운동은 요가나 가벼운 유산소로요.',
};
const FORECAST_WEIGHT = '몸무게가 1~2kg 늘어도 붓기일 수 있어요.';
let _forecastLoading = null;

function _forecastKey(uid, day) { return `forecast:${uid}:${day}`; }
function _forecastPaint(card, body, lines, phase) {
  const esc = (t) => (typeof escapeHtml === 'function' ? escapeHtml(t) : t);
  let html = (lines || []).map((t, i) => `<p class="${i === 0 ? 'h-ins-lead' : 'h-ins-p'}">${esc(t)}</p>`).join('');
  const small = [];
  if (phase && FORECAST_DIET[phase]) small.push(FORECAST_DIET[phase]);
  if (phase === 'autumn' && typeof hasAnyWeight === 'function' && hasAnyWeight()) small.push(FORECAST_WEIGHT);
  if (small.length) html += `<p class="h-ins-small">${small.map(esc).join(' ')}</p>`;
  body.innerHTML = html;
  card.hidden = false;
}

function renderInsight(records) {
  const card = document.getElementById('insight-card');
  const body = document.getElementById('insight-body');
  if (!card || !body) return;
  if (!records || !records.length) {
    body.innerHTML = '<p class="h-ins-empty">생리 기록을 입력하면 맞춤 예보를 드려요</p>';
    card.hidden = false;
    return;
  }
  const today = getTodayStr();
  const info = seasonInfoAt(records, today);
  // 예정일이 지났으면 예보를 쉬어 감 (계절이 맞지 않음)
  if (!info || info.over) { card.hidden = true; return; }
  const uid = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
  if (!uid || typeof sb === 'undefined') { card.hidden = true; return; }

  const key = _forecastKey(uid, today);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { saved = null; }
  if (saved && Array.isArray(saved.lines)) { _forecastPaint(card, body, saved.lines, info.key); return; }
  if (saved && saved.lines === null) { card.hidden = true; return; }
  if (_forecastLoading === key) return;

  _forecastLoading = key;
  (async () => {
    try {
      const { data, error } = await sb.functions.invoke('today-forecast', { body: { user_id: uid, date: today } });
      if (error || !data) throw error || new Error('no data');
      const lines = Array.isArray(data.lines) ? data.lines.filter(x => typeof x === 'string').slice(0, 3) : null;
      try {
        // 지난 날짜 저장분은 지움
        Object.keys(localStorage).filter(k => k.startsWith(`forecast:${uid}:`) && k !== key).forEach(k => localStorage.removeItem(k));
        localStorage.setItem(key, JSON.stringify({ lines, hook: data.hook || null, tag: data.tag || null }));
      } catch (_) {}
      if (lines && lines.length) _forecastPaint(card, body, lines, info.key);
      else card.hidden = true;
    } catch (_) {
      card.hidden = true; // 실패하면 저장하지 않음 → 다음에 홈을 열 때 다시 시도
    } finally {
      if (_forecastLoading === key) _forecastLoading = null;
    }
  })();
}

function renderHomeExtras(records) {
  const recs = records || [];
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  const unit = (v, u) => `${v}<i>${u}</i>`;
  set('fc-avg', recs.length >= 2 ? unit(calcAvgCycle(recs), '일') : '—');
  set('fc-count', unit(recs.length, '회'));
  if (recs.length) {
    const last = [...recs].sort((a, b) => a.start > b.start ? -1 : 1)[0];
    const [, lm, ld] = last.start.split('-');
    set('fc-last', `${parseInt(lm, 10)}/${parseInt(ld, 10)}`);
  } else set('fc-last', '—');

  const info = document.getElementById('home-info');
  const pred = recs.length ? getNextPredictions(recs) : null;
  if (info) {
    if (pred) {
      const md = (ds) => { const [, m, d] = ds.split('-'); return `${parseInt(m, 10)}월 ${parseInt(d, 10)}일`; };
      const dot = (ds) => { const [, m, d] = ds.split('-'); return `${parseInt(m, 10)}.${parseInt(d, 10)}`; };
      set('home-ov', md(pred.ovulation));
      set('home-fertile', `${dot(pred.fertile.start)} ~ ${dot(pred.fertile.end)}`);
      info.hidden = false;
    } else info.hidden = true;
  }
  const share = document.getElementById('home-share');
  if (share) share.hidden = !recs.length;

  // 인사: 닉네임이 있으면 "OO님의 오늘 · 날짜"
  renderHeroDate();
  const dEl = document.getElementById('hero-date');
  const nick = (typeof userNickname === 'string' && userNickname.trim()) ? userNickname.trim() : '';
  if (dEl && nick) dEl.textContent = `${nick}님의 오늘 · ${dEl.textContent}`;
}

// 리포트 도착 띠: 기존 리포트 배너(주기 탭의 칩) 상태를 그대로 따라간다
function syncHomeReport() {
  const src = document.getElementById('report-banner');
  const home = document.getElementById('home-report');
  if (!src || !home) return;
  const on = src.classList.contains('show');
  home.hidden = !on;
  if (on) {
    const raw = (document.getElementById('report-banner-title') || {}).textContent || '';
    let t = raw.replace(/^\d{4}년\s*/, '').trim();
    if (!t) t = '사이클 리포트';
    if (!/도착/.test(t)) t = t.replace(/리포트$/, '사이클 리포트') + '가 도착했어요';
    const el = document.getElementById('home-report-title');
    if (el) el.textContent = t;
  }
}
document.addEventListener('DOMContentLoaded', () => {
  const src = document.getElementById('report-banner');
  if (src && 'MutationObserver' in window) {
    new MutationObserver(syncHomeReport).observe(src, { attributes: true, attributeFilter: ['class'] });
    const t = document.getElementById('report-banner-title');
    if (t) new MutationObserver(syncHomeReport).observe(t, { childList: true, characterData: true, subtree: true });
  }
  syncHomeReport();
});

/* ── 온보딩: 첫 로그인 후 한 번 (기기에 onboarding_done 저장) ── */
let _obIdx = 0;
const OB_CTA = ['시작할게요', '다음', '다음', '다음', '생리 기록 입력하기'];
const OB_ORB = ['none', 'autumn', 'spring', 'winter', 'summer'];

function _renderOnboarding() {
  const el = document.getElementById('onboarding');
  if (!el) return;
  el.querySelectorAll('.ob-slide').forEach(s => s.classList.toggle('on', Number(s.dataset.ob) === _obIdx));
  el.querySelectorAll('.ob-dots-ind i').forEach((d, i) => d.classList.toggle('on', i === _obIdx));
  const t = document.getElementById('ob-cta-t');
  if (t) t.textContent = OB_CTA[_obIdx];
  el.setAttribute('data-ob-season', OB_ORB[_obIdx]);
  const later = document.getElementById('ob-later');
  if (later) later.hidden = _obIdx !== 4;
}

function maybeShowOnboarding() {
  let done = false;
  try { done = localStorage.getItem('onboarding_done') === '1'; } catch (_) {}
  const el = document.getElementById('onboarding');
  if (done || !el) return;
  _obIdx = 0;
  el.hidden = false;
  _renderOnboarding();
}

function nextOnboarding() {
  if (_obIdx < 4) { _obIdx++; _renderOnboarding(); return; }
  closeOnboarding();
  if (typeof openModal === 'function') openModal();
}

function closeOnboarding() {
  const el = document.getElementById('onboarding');
  if (el) el.hidden = true;
  try { localStorage.setItem('onboarding_done', '1'); } catch (_) {}
}

/* ═══════════ 몸무게 · 식단 ═══════════ */
const W_SEASON_KO = { winter: '겨울', spring: '봄', summer: '여름', autumn: '가을' };
const W_SEASON_DOT = { winter: '#8DA9EC', spring: '#7FCFA2', summer: '#FF9F7A', autumn: '#E79AC2' };
const DIET_TIP = {
  winter: '철분이 많은 살코기·시금치·두부를 챙기고, 운동은 걷기나 스트레칭으로 가볍게 해요.',
  spring: '식욕이 안정되는 시기라 식단 조절이 가장 수월해요. 근력 운동을 늘리기 좋아요.',
  summer: '에너지가 높아 강도 있는 운동도 잘 맞아요. 단백질을 충분히 챙겨주세요.',
  autumn: '단 게 당기기 쉬운 시기예요. 짠 음식을 줄이면 붓기가 덜하고, 운동은 요가나 가벼운 유산소로 바꿔도 괜찮아요.',
};

function _fmtKg(v) { return (Math.round(v * 10) / 10).toFixed(1); }

// 날짜가 속한 계절(직전 생리 시작일 기준). 기록 밖이면 null
function seasonOfDate(ds, records) {
  if (!records || !records.length) return null;
  const asc = [...records].sort((a, b) => a.start > b.start ? 1 : -1);
  let base = null;
  for (const r of asc) { if (r.start <= ds) base = r; else break; }
  if (!base) return null;
  const info = seasonInfoAt(records, ds);
  if (!info || info.day < 1 || info.day > info.len + 15) return null;
  return info.key;
}

// 기간 안의 몸무게 기록 [{d, w}] (날짜 오름차순)
function getWeightSeries(fromDs, toDs) {
  const logs = loadLogs();
  return Object.keys(logs)
    .filter(d => d >= fromDs && d <= toDs && Number(logs[d] && logs[d].weight) > 0)
    .sort()
    .map(d => ({ d, w: Number(logs[d].weight) }));
}

function hasAnyWeight() {
  const logs = loadLogs();
  return Object.keys(logs).some(d => Number(logs[d] && logs[d].weight) > 0);
}

/* 주기 탭 — 몸무게 그래프(최근 90일 / 월별, 배경 띠 = 그날의 계절) */
let _wMode = 'recent';          // 'recent' | 'month'
let _wMonth = null;             // 'YYYY-MM'

function setWeightMode(mode) { _wMode = mode === 'month' ? 'month' : 'recent'; renderWeightCard(); }
function shiftWeightMonth(n) {
  const [y, m] = (_wMonth || getTodayStr().slice(0, 7)).split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  _wMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  renderWeightCard();
}

function renderWeightCard() {
  const card = document.getElementById('weight-card');
  if (!card) return;

  const today = getTodayStr();
  const thisMonth = today.slice(0, 7);
  if (!_wMonth || _wMonth > thisMonth) _wMonth = thisMonth;
  const logs = loadLogs();
  const firstMonth = (Object.keys(logs).filter(d => Number(logs[d] && logs[d].weight) > 0).sort()[0] || today).slice(0, 7);

  let from, to, label;
  if (_wMode === 'month') {
    const [y, m] = _wMonth.split('-').map(Number);
    from = `${_wMonth}-01`;
    to = `${_wMonth}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
    label = `${y}년 ${m}월`;
  } else {
    from = addDays(today, -89);
    to = today;
    label = '최근 90일';
  }
  const span = dateDiff(to, from);
  const series = getWeightSeries(from, to);
  const records = loadRecords();
  const last = series.length ? series[series.length - 1] : null;
  const ws = series.map(p => p.w);
  const foot = series.length
    ? `${label} · 최저 ${_fmtKg(Math.min(...ws))}kg · 최고 ${_fmtKg(Math.max(...ws))}kg`
    : label;
  const legend = ['winter', 'spring', 'summer', 'autumn']
    .map(k => `<span class="w-lg"><i style="background:${W_SEASON_DOT[k]}"></i>${W_SEASON_KO[k]}</span>`).join('');
  const nav = _wMode === 'month' ? `
    <div class="w-month">
      <button class="w-arrow" onclick="shiftWeightMonth(-1)" ${_wMonth <= firstMonth ? 'disabled' : ''} aria-label="이전 달"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>
      <span class="w-month-t">${label}</span>
      <button class="w-arrow" onclick="shiftWeightMonth(1)" ${_wMonth >= thisMonth ? 'disabled' : ''} aria-label="다음 달"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>
    </div>` : '';

  card.innerHTML = `
    <div class="w-head">
      <div class="metric-head">
        <div class="metric-val">${last ? `${_fmtKg(last.w)}<span class="unit">kg</span>` : '—'}</div>
        <div class="metric-label">몸무게</div>
      </div>
      <div class="w-seg" role="tablist">
        <button class="${_wMode === 'recent' ? 'on' : ''}" onclick="setWeightMode('recent')">90일</button>
        <button class="${_wMode === 'month' ? 'on' : ''}" onclick="setWeightMode('month')">월별</button>
      </div>
    </div>
    ${nav}
    <div class="chart-wrap"><svg id="weight-chart" height="120"></svg></div>
    <div class="w-legend">${legend}</div>
    <div class="metric-foot">${foot}</div>`;

  const svg = document.getElementById('weight-chart');
  const NS = 'http://www.w3.org/2000/svg';
  const W = svg.parentElement.offsetWidth || 300;
  const H = 120;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  const mk = (tag, attrs, cls) => {
    const el = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    if (cls) el.setAttribute('class', cls);
    svg.appendChild(el);
    return el;
  };

  if (!series.length) {
    const t = mk('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', 'font-size': '12.5' }, 'w-empty');
    t.textContent = _wMode === 'month' ? '이 달엔 몸무게 기록이 없어요' : '상태 기록에서 몸무게를 입력하면 그래프가 그려져요';
    return;
  }

  const pad = { l: 10, r: 14, t: 18, b: 22 };
  const minV = Math.min(...ws) - 1, maxV = Math.max(...ws) + 1;
  const range = maxV - minV || 1;
  const toX = ds => pad.l + (dateDiff(ds, from) / span) * (W - pad.l - pad.r);
  const toY = v => pad.t + (1 - (v - minV) / range) * (H - pad.t - pad.b);
  const dayW = (W - pad.l - pad.r) / span;

  // 계절 띠 — 같은 계절이 이어지는 구간을 한 칸으로 칠한다(오늘 이후는 칠하지 않는다)
  let runS = null, runStart = 0;
  for (let i = 0; i <= span + 1; i++) {
    const ds = addDays(from, i);
    const s = (i <= span && ds <= today) ? seasonOfDate(ds, records) : null;
    if (s !== runS) {
      if (runS) {
        const x0 = Math.max(pad.l, pad.l + (runStart - 0.5) * dayW);
        const x1 = Math.min(W - pad.r, pad.l + (i - 0.5) * dayW);
        mk('rect', { x: x0, y: pad.t - 6, width: Math.max(0, x1 - x0), height: H - pad.b - pad.t + 6, fill: W_SEASON_DOT[runS] }, 'w-band');
      }
      runS = s; runStart = i;
    }
  }

  // 눈금 — 90일은 매월 1일, 월별은 1·8·15·22·29일
  const ticks = [];
  if (_wMode === 'month') {
    [1, 8, 15, 22, 29].forEach(d => { const ds = `${_wMonth}-${String(d).padStart(2, '0')}`; if (ds <= to) ticks.push([ds, `${d}일`]); });
  } else {
    const [fy, fm] = from.split('-').map(Number);
    for (let i = 1; i <= 4; i++) {
      const d = new Date(fy, fm - 1 + i, 1);
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
      if (ds > to) break;
      ticks.push([ds, `${d.getMonth() + 1}월`]);
    }
  }
  ticks.forEach(([ds, txt]) => {
    const x = toX(ds);
    mk('line', { x1: x, x2: x, y1: pad.t - 6, y2: H - pad.b }, 'w-grid');
    const t = mk('text', { x: x + 3, y: H - 6, 'font-size': '10' }, 'w-tick');
    t.textContent = txt;
  });

  if (series.length >= 2) {
    const d = series.map((p, i) => `${i ? 'L' : 'M'}${toX(p.d).toFixed(1)},${toY(p.w).toFixed(1)}`).join(' ');
    mk('path', { d, fill: 'none', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, 'w-line');
  }
  series.forEach((p, i) => {
    const isLast = i === series.length - 1;
    mk('circle', { cx: toX(p.d), cy: toY(p.w), r: isLast ? 4.4 : 2.8, 'stroke-width': isLast ? '2' : '1.2' }, isLast ? 'w-dot last' : 'w-dot');
  });
}

/* 사이클 리포트 — 몸무게 · 식단 */
function renderReportDiet(records, target) {
  const el = document.getElementById('report-diet');
  if (!el) return;
  const esc = (t) => (typeof escapeHtml === 'function' ? escapeHtml(t) : t);
  const tips = ['winter', 'spring', 'summer', 'autumn'].map(k => `
    <div class="rd-tip"><span class="rd-k"><i style="background:${W_SEASON_DOT[k]}"></i>${W_SEASON_KO[k]}</span><span class="rd-t">${esc(DIET_TIP[k])}</span></div>`).join('');

  let head = '';
  if (records && records.length && target) {
    const older = records.find(r => r.start < target.start) || null;
    const from = older ? older.start : target.start;
    const to = older ? addDays(target.start, -1) : getTodayStr();
    const label = older ? '지난 주기' : '이번 주기';
    const series = getWeightSeries(from, to);
    if (series.length >= 2) {
      const a = series[0].w, b = series[series.length - 1].w;
      const diff = Math.round((b - a) * 10) / 10;
      const diffTxt = diff === 0 ? '변화 없음' : `${diff > 0 ? '+' : ''}${diff.toFixed(1)}kg`;
      const bySeason = {};
      series.forEach(p => {
        const s = seasonOfDate(p.d, records);
        if (!s) return;
        (bySeason[s] = bySeason[s] || []).push(p.w);
      });
      const avg = (k) => bySeason[k] ? bySeason[k].reduce((x, y) => x + y, 0) / bySeason[k].length : null;
      const chips = ['winter', 'spring', 'summer', 'autumn'].filter(k => bySeason[k])
        .map(k => `<span class="rd-chip"><i style="background:${W_SEASON_DOT[k]}"></i>${W_SEASON_KO[k]} ${_fmtKg(avg(k))}</span>`).join('');
      const swell = (avg('autumn') !== null && avg('spring') !== null && avg('autumn') - avg('spring') >= 0.5)
        ? '<div class="rd-note">가을에 몸무게가 올라간 건 붓기 때문일 수 있어요. 실패가 아니에요.</div>' : '';
      head = `
        <div class="rd-sum"><span class="rd-sum-k">${label} 몸무게</span><span class="rd-sum-v">${_fmtKg(a)} → ${_fmtKg(b)}kg <em>${diffTxt}</em></span></div>
        ${chips ? `<div class="rd-chips">${chips}</div>` : ''}${swell}`;
    } else {
      head = '<div class="rd-empty">상태 기록에서 몸무게를 남기면 계절별 변화를 보여드려요.</div>';
    }
  } else {
    head = '<div class="rd-empty">생리 기록과 몸무게를 남기면 계절별 변화를 보여드려요.</div>';
  }
  el.innerHTML = `${head}<div class="rd-tips-title">계절별 식단 · 운동</div>${tips}`;
}
