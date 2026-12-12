/* 달의 기록 — 오늘의 질문: 홈 진입 행, 질문 생성(Edge Function), 답변 저장 */

// 부정 태그 우선순위
const QUESTION_TAG_PRIORITY = [
  '예민해요','불안해요','슬퍼요','무기력해요','감정이 오락가락해요','우울해요',
  '생리통','복통','두통','온 몸이 쑤셔요','메스꺼움','유방통','기력이 없어요','식욕이 늘었어요','입맛이 없어요',
  '좀 처져요','완전 방전','소화가 안돼요','두드러기/여드름','허리통증',
  '행복해요','자신감 넘쳐요','활력 넘쳐요','집중이 잘 돼요',
  '평온해요','보통이에요',
];

let currentQuestionDate = null;
let currentQuestionTag = null;
let currentQuestionText = null;

function getTopPriorityTag(tags) {
  for (const priority of QUESTION_TAG_PRIORITY) {
    if (tags.includes(priority)) return priority;
  }
  return tags[0] ?? null;
}

// ── 질문 미리 만들기 (작업 기획서 Q 3-8): 띠가 뜰 때 질문을 만들어 두고, 띠에는 AI가 같이 쓴 한 줄 제목을 보여 준다.
// 하루 한 번, 기록 내용(태그·메모)이 그대로면 다시 부르지 않는다. 기기에 저장: q_pre:<user>:<date> = { sig, q, title }
const Q_WAIT_SUB = '달이 오늘 질문을 고르고 있어요';
let _qPrefetch = null;      // 진행 중인 생성 (같은 걸 두 번 부르지 않게)
let _qSig = null;           // 지금 띠가 가리키는 기록 내용의 지문
let _qPrefetchSig = null;   // 진행 중인 생성이 기준으로 삼은 지문
const Q_REGEN_MAX = 3;      // 같은 날 기록이 바뀌어 다시 만드는 건 3번까지 (그다음은 띠를 누를 때)
const Q_FAIL_WAIT = 10 * 60 * 1000; // 실패하면 10분 동안은 미리 만들지 않음

function _qKey(date) { return (currentUser && date) ? `q_pre:${currentUser.id}:${date}` : null; }
// 지문은 해시로만 둔다 (메모 원문을 따로 저장하지 않게)
function _qSigOf(tags, memo) {
  const str = JSON.stringify([[...(tags || [])].sort(), String(memo || '').trim()]);
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = (Math.imul(h2, 33) + c) | 0; }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
function _qMetaKey() { return currentUser ? `q_meta:${currentUser.id}` : null; }
function _qMeta(date) {
  try { const v = JSON.parse(localStorage.getItem(_qMetaKey()) || 'null'); return v && v.date === date ? v : { date, n: 0, failAt: 0 }; } catch (_) { return { date, n: 0, failAt: 0 }; }
}
function _qMetaSet(v) { try { localStorage.setItem(_qMetaKey(), JSON.stringify(v)); } catch (_) {} }
// 로그아웃 때 이 기기의 질문·목표 캐시를 지움
function questionCacheClear() {
  try { Object.keys(localStorage).filter(k => k.startsWith('q_pre:') || k.startsWith('q_meta:') || k.startsWith('home_goal_preg:')).forEach(k => localStorage.removeItem(k)); } catch (_) {}
  currentQuestionText = null; currentQuestionDate = null; _qSig = null;
}
function _qLoad(date) {
  const k = _qKey(date);
  if (!k) return null;
  try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v && typeof v.q === 'string' ? v : null; } catch (_) { return null; }
}
function _qSave(date, v) {
  const k = _qKey(date);
  if (!k) return;
  try {
    Object.keys(localStorage).filter(x => x.startsWith(`q_pre:${currentUser.id}:`) && x !== k).forEach(x => localStorage.removeItem(x));
    localStorage.setItem(k, JSON.stringify(v));
  } catch (_) {}
}
// 제목이 없으면 물음표로 끝나는 마지막 문장을 한 줄로
function _qTitleOf(q, title) {
  const t = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  if (t) return t;
  const parts = String(q || '').split(/(?<=[.!?。])\s+/).filter(Boolean);
  const ask = [...parts].reverse().find(x => x.includes('?')) || parts[parts.length - 1] || '';
  return ask.trim();
}
function _qSetSub(text) {
  const sub = document.getElementById('question-sub');
  if (sub) sub.textContent = text;
}

function _qCyclePhase(date) {
  const records = loadRecords().sort((a, b) => a.start > b.start ? -1 : 1);
  if (!records.length) return null;
  const dayOfCycle = dateDiff(date, records[0].start) + 1;
  if (dayOfCycle < 1) return null;
  const phaseKey = getCyclePhase(dayOfCycle, calcAvgCycle(records));
  return ({ winter: '겨울(생리기)', spring: '봄(여포기)', summer: '여름(배란기)', autumn: '가을(황체기)' })[phaseKey] || null;
}

// 서버에 질문을 만들어 달라고 한다 (generate-question은 질문을 daily_logs.tag_question에도 저장)
function prefetchQuestion() {
  if (!currentUser || !currentQuestionDate) return Promise.resolve(null);
  // 진행 중인 생성이 예전 기록 기준이면 끝난 뒤 지금 기록으로 다시
  if (_qPrefetch) return _qPrefetchSig === _qSig ? _qPrefetch : _qPrefetch.then(() => prefetchQuestion());
  const date = currentQuestionDate, tag = currentQuestionTag, sig = _qSig;
  _qPrefetchSig = sig;
  _qPrefetch = (async () => {
    try {
      const { data, error } = await sb.functions.invoke('generate-question', {
        body: { user_id: currentUser.id, log_date: date, top_tag: tag, cycle_phase: _qCyclePhase(date) },
      });
      if (error || !data || typeof data.question !== 'string') throw error || new Error('no question');
      const title = typeof data.title === 'string' ? data.title.slice(0, 30) : '';
      _qSave(date, { sig, q: data.question, title });
      if (date === currentQuestionDate && sig === _qSig) {
        currentQuestionText = data.question;
        _qSetSub(_qTitleOf(data.question, title));
      }
      return data.question;
    } catch (e) {
      // 실패하면 띠는 기본 문구로 두고, 띠를 누를 때 다시 시도
      if (date === currentQuestionDate && sig === _qSig) _qSetSub('달이 하루를 궁금해해요');
      const m = _qMeta(date); m.failAt = Date.now(); _qMetaSet(m);
      return null;
    } finally {
      _qPrefetch = null;
    }
  })();
  return _qPrefetch;
}

// 태그가 없어도 오늘 메모가 있으면 질문을 띄운다 (서버가 메모를 최우선으로 읽음)
// savedQuestion: 서버에 이미 저장된 오늘 질문(다른 기기에서 만든 것 포함)
function showQuestionBanner(logDate, allTags, hasMemo = false, memo = '', savedQuestion = null) {
  const topTag = getTopPriorityTag(allTags);
  if (!topTag && !hasMemo) return;
  currentQuestionDate = logDate;
  currentQuestionTag = topTag;
  currentQuestionText = null;
  _qSig = _qSigOf(allTags, memo);
  const banner = document.getElementById('question-banner');
  if (banner) banner.classList.add('show');

  const saved = _qLoad(logDate);
  if (saved && saved.sig === _qSig) {
    // 같은 기록으로 이미 만든 질문 → 다시 부르지 않음
    currentQuestionText = saved.q;
    _qSetSub(_qTitleOf(saved.q, saved.title));
    return;
  }
  if (!saved && savedQuestion) {
    // 이 기기엔 없지만 서버에 오늘 질문이 있음(다른 기기) → 그대로 쓰고 제목은 질문에서
    currentQuestionText = savedQuestion;
    _qSave(logDate, { sig: _qSig, q: savedQuestion, title: '' });
    _qSetSub(_qTitleOf(savedQuestion, ''));
    return;
  }
  // 처음이거나 기록이 바뀜 → 새로 만든다. 단 하루 재생성 횟수·실패 뒤 대기를 지킨다 (그 밖엔 띠를 누를 때 만듦)
  const m = _qMeta(logDate);
  if (m.n >= Q_REGEN_MAX || (m.failAt && Date.now() - m.failAt < Q_FAIL_WAIT)) { _qSetSub('달이 하루를 궁금해해요'); return; }
  m.n += 1; _qMetaSet(m);
  _qSetSub(Q_WAIT_SUB);
  prefetchQuestion();
}

function clearQuestionBanner() {
  const banner = document.getElementById('question-banner');
  if (banner) banner.classList.remove('show');
  _qSetSub('달이 하루를 궁금해해요');
}

function dismissQuestionBanner() {
  clearQuestionBanner();
  localStorage.setItem(`question_dismissed_${getTodayStr()}`, '1');
}

// 앱 로딩 시 질문 노출 여부 체크
async function checkQuestionBanner() {
  if (!currentUser) return;
  const today = getTodayStr();

  if (localStorage.getItem(`question_dismissed_${today}`)) { clearQuestionBanner(); return; }

  const { data } = await sb.from('daily_logs')
    .select('mood, symptom, energy, memo, tag_question, tag_answer')
    .eq('user_id', currentUser.id)
    .eq('log_date', today)
    .maybeSingle();

  if (!data) { clearQuestionBanner(); return; }
  const allTags = [...(data.mood||[]), ...(data.symptom||[]), ...(data.energy||[])];
  const hasMemo = !!data.memo?.trim();
  if ((allTags.length || hasMemo) && !data.tag_answer) {
    // 이미 같은 기록으로 띠를 띄운 상태면 그대로 (홈을 다시 열 때마다 새로 부르지 않음)
    if (currentQuestionDate === today && _qSig === _qSigOf(allTags, data.memo) && (currentQuestionText || _qPrefetch)) {
      const b = document.getElementById('question-banner'); if (b) b.classList.add('show');
      return;
    }
    showQuestionBanner(today, allTags, hasMemo, data.memo || '', data.tag_question || null);
  } else {
    clearQuestionBanner();
  }
}

let _questionGenerating = false;

async function openQuestionModal() {
  if (!currentUser) return;

  if (!currentQuestionDate) {
    showToast('오늘 상태를 남기면 달이 질문을 보내요');
    return;
  }

  const modal = document.getElementById('question-modal');
  modal.classList.add('open');

  const showText = () => {
    document.getElementById('question-loading').style.display = 'none';
    document.getElementById('question-content').style.display = 'block';
    document.getElementById('question-text').textContent = currentQuestionText;
  };
  if (currentQuestionText) {
    showText();
    document.getElementById('question-answer').value = '';
    return;
  }

  if (_questionGenerating) return;
  _questionGenerating = true;

  const loadingEl = document.getElementById('question-loading');
  // 지난번 실패 문구가 남아 있으면 로딩 화면(3D 달 구슬)으로 되돌린다
  if (!loadingEl.dataset.html) loadingEl.dataset.html = loadingEl.innerHTML;
  else loadingEl.innerHTML = loadingEl.dataset.html;
  loadingEl.style.display = 'block';
  if (typeof QuestionLoader !== 'undefined') {
    QuestionLoader.start(document.getElementById('question-sphere'), document.getElementById('question-line'));
  }
  document.getElementById('question-content').style.display = 'none';
  document.getElementById('question-answer').value = '';

  try {
    // 미리 만드는 중이면 그걸 기다리고, 없으면 지금 만든다
    const q = await prefetchQuestion();
    if (!q) throw new Error('질문 없음');
    currentQuestionText = q;
    document.getElementById('question-text').textContent = currentQuestionText;
    // 구슬이 환하게 밝아지는 마무리 후 질문을 보여 준다
    if (typeof QuestionLoader !== 'undefined') await QuestionLoader.finish();
    if (typeof QuestionLoader !== 'undefined') QuestionLoader.stop();
    if (!document.getElementById('question-modal').classList.contains('open')) return;
    showText();
  } catch(e) {
    console.error('질문 생성 오류:', e);
    if (typeof QuestionLoader !== 'undefined') QuestionLoader.stop();
    document.getElementById('question-loading').innerHTML =
      '<div style="text-align:center;padding:20px;color:rgba(30,34,46,.6);font-size:15px;line-height:1.9;">질문을 불러오지 못했어요.<br>잠시 후 다시 시도해주세요.</div>';
  } finally {
    _questionGenerating = false;
  }
}

function closeQuestionModal() {
  if (typeof QuestionLoader !== 'undefined') QuestionLoader.stop();
  document.getElementById('question-modal').classList.remove('open');
  currentQuestionText = null;
  dismissQuestionBanner();
}

async function saveQuestionAnswer() {
  if (!currentUser || !currentQuestionDate || !currentQuestionText) return;
  const answer = document.getElementById('question-answer').value.trim();

  const btn = document.getElementById('question-save-btn');
  btn.textContent = '저장 중...';
  btn.disabled = true;

  try {
    await sb.from('daily_logs').upsert({
      user_id: currentUser.id,
      log_date: currentQuestionDate,
      tag_question: currentQuestionText,
      tag_answer: answer || null,
    }, { onConflict: 'user_id,log_date' });
  } catch(e) {
    console.error('답변 저장 오류:', e);
  }

  btn.textContent = '저장할게요';
  btn.disabled = false;
  closeQuestionModal();
}
