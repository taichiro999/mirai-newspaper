import { parseRichText, escapeHtml } from './markup.js';
import { OndokuController } from './ondoku.js';
import { YouTubeGuard } from './youtube-guard.js';

const STORAGE_PREFIX = 'mirai_newspaper_v1_';
const PREF_KEY = 'mirai_newspaper_prefs_v1';

const STAMPS = [
  { id: 'ondoku', icon: '🎤', name: '声に出して音読', check: (s) => Object.keys(s.ondokuTimes).length > 0 },
  { id: 'dict', icon: '📘', name: '辞書で調べる', check: (s) => s.checkedTerms.length > 0 },
  { id: 'decision', icon: '🧭', name: '自分で決断', check: (s) => Object.values(s.decisions).some((d) => d.choice && d.reason) },
  { id: 'question', icon: '✏️', name: '問いを立てる', check: (s) => s.questions.length > 0 },
  { id: 'quiz', icon: '💡', name: '今日の1語', check: (s) => Boolean(s.quizAnswer) },
  { id: 'mission', icon: '🚀', name: 'リアル行動', check: (s) => Boolean(s.realMissionDone) },
];

// =========================================================
// 安全な localStorage ヘルパー
// =========================================================
function safeReadJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function safeWriteJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // プライベートブラウズ等で保存不可でも動作継続
  }
}

function createEmptyIssueState() {
  return {
    ondokuTimes: {}, // { [articleId]: seconds }
    checkedTerms: [], // string[]
    decisions: {}, // { [articleId]: { choice: string, reason: string } }
    questions: [], // { id: string, text: string }[]
    quizAnswer: null, // optionId
    realMissionDone: false,
  };
}

// =========================================================
// アプリ状態
// =========================================================
let indexData = null;
let currentIssue = null;
let issueState = createEmptyIssueState();
let activeTab = 'all';
let dictFilterCategory = 'すべて';
let dictSearchQuery = '';
let toastTimer = null;

const prefs = {
  ondoku: true,
  ruby: true,
  largeFont: false,
  ...safeReadJSON(PREF_KEY, {}),
};

// DOM 参照
const els = {
  issueNumber: document.getElementById('issue-number'),
  issueDate: document.getElementById('issue-date'),
  issueSelect: document.getElementById('issue-select'),
  btnToggleOndoku: document.getElementById('btn-toggle-ondoku'),
  labelOndoku: document.getElementById('label-ondoku'),
  btnToggleRuby: document.getElementById('btn-toggle-ruby'),
  labelRuby: document.getElementById('label-ruby'),
  btnOpenDictModal: document.getElementById('btn-open-dict-modal'),
  dictCount: document.getElementById('dict-count'),
  btnToggleFont: document.getElementById('btn-toggle-font'),
  labelFont: document.getElementById('label-font'),
  progressDoneCount: document.getElementById('progress-done-count'),
  progressBarFill: document.getElementById('progress-bar-fill'),
  progressBarTrack: document.getElementById('progress-bar-track'),
  masterMiniBadge: document.getElementById('master-mini-badge'),
  paperTabs: document.getElementById('paper-tabs'),
  statusBanner: document.getElementById('status-banner'),
  editorColumn: document.getElementById('editor-column-section'),
  articlesContainer: document.getElementById('articles-container'),
  notebookSection: document.getElementById('notebook-section'),
  questionHints: document.getElementById('question-hints-container'),
  questionForm: document.getElementById('question-form'),
  questionInput: document.getElementById('question-input'),
  questionList: document.getElementById('question-list'),
  questionEmpty: document.getElementById('question-empty'),
  btnCopyQuestions: document.getElementById('btn-copy-questions'),
  wordQuizCard: document.getElementById('word-quiz-card'),
  realMissionCard: document.getElementById('real-mission-card'),
  stampGrid: document.getElementById('stamp-grid'),
  masterBadge: document.getElementById('master-badge'),
  // タップ辞書ポップアップ
  dictPopup: document.getElementById('dict-popup'),
  dictPopupCategory: document.getElementById('dict-popup-category'),
  dictPopupTerm: document.getElementById('dict-popup-term'),
  dictPopupReading: document.getElementById('dict-popup-reading'),
  dictPopupMeaning: document.getElementById('dict-popup-meaning'),
  dictPopupExample: document.getElementById('dict-popup-example'),
  btnCloseDictPopup: document.getElementById('btn-close-dict-popup'),
  btnDictPopupOpenAll: document.getElementById('btn-dict-popup-open-all'),
  // 辞典モーダル
  dictModal: document.getElementById('dict-modal'),
  dictSearchInput: document.getElementById('dict-search-input'),
  dictCategoryFilters: document.getElementById('dict-category-filters'),
  dictModalList: document.getElementById('dict-modal-list'),
  // YouTube モーダル
  ytModal: document.getElementById('youtube-modal'),
  ytModalTitle: document.getElementById('yt-modal-title'),
  ytModalNote: document.getElementById('yt-modal-note'),
  ytPlayerMount: document.getElementById('yt-player-mount'),
  ytGuardOverlay: document.getElementById('yt-guard-overlay'),
  btnYtBack: document.getElementById('btn-yt-back-to-article'),
  btnYtReplay: document.getElementById('btn-yt-replay'),
  // 外部サイト確認モーダル
  extModal: document.getElementById('external-modal'),
  extModalLabel: document.getElementById('ext-modal-label'),
  extModalDomain: document.getElementById('ext-modal-domain'),
  extModalUrl: document.getElementById('ext-modal-url'),
  extModalGo: document.getElementById('ext-modal-go'),
  toast: document.getElementById('toast'),
};

// =========================================================
// トースト通知
// =========================================================
function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2800);
}

// =========================================================
// コントローラー初期化
// =========================================================
const ondoku = new OndokuController({
  onRecordTime: (articleId, elapsedSec) => {
    issueState.ondokuTimes[articleId] = elapsedSec;
    saveIssueState();
    updateOndokuButtonsUI(articleId);
    renderStampsAndProgress();
    showToast(`🎤 音読タイム ${ondoku.formatTime(elapsedSec)} を記録したよ！`);
  },
  onToast: showToast,
  onSpeechStateChange: (speakingId) => {
    document.querySelectorAll('.btn-tts').forEach((btn) => {
      const isThis = btn.dataset.articleId === speakingId;
      btn.classList.toggle('is-speaking', isThis);
      btn.textContent = isThis ? '⏹ 読み上げを止める' : '🔊 お手本を聞く';
    });
  },
});

const ytGuard = new YouTubeGuard({
  modalEl: els.ytModal,
  titleEl: els.ytModalTitle,
  noteEl: els.ytModalNote,
  mountEl: els.ytPlayerMount,
  overlayEl: els.ytGuardOverlay,
  onBackToArticle: (articleId) => {
    if (!articleId) return;
    const target = document.getElementById(`decision-${articleId}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  onToast: showToast,
});

// =========================================================
// 状態保存・読み込み
// =========================================================
function loadIssueState(issueId) {
  const saved = safeReadJSON(`${STORAGE_PREFIX}${issueId}`, null);
  return {
    ...createEmptyIssueState(),
    ...(saved || {}),
  };
}

function saveIssueState() {
  if (!currentIssue) return;
  safeWriteJSON(`${STORAGE_PREFIX}${currentIssue.id}`, issueState);
}

function applyPrefs() {
  document.body.classList.toggle('ondoku-on', Boolean(prefs.ondoku));
  document.body.classList.toggle('ruby-off', !prefs.ruby);
  document.body.classList.toggle('font-large', Boolean(prefs.largeFont));

  els.btnToggleOndoku.classList.toggle('is-active', Boolean(prefs.ondoku));
  els.btnToggleOndoku.setAttribute('aria-pressed', String(Boolean(prefs.ondoku)));
  els.labelOndoku.textContent = prefs.ondoku ? 'ON' : 'OFF';

  els.btnToggleRuby.classList.toggle('is-active', Boolean(prefs.ruby));
  els.btnToggleRuby.setAttribute('aria-pressed', String(Boolean(prefs.ruby)));
  els.labelRuby.textContent = prefs.ruby ? 'ON' : 'OFF';

  els.btnToggleFont.classList.toggle('is-active', Boolean(prefs.largeFont));
  els.btnToggleFont.setAttribute('aria-pressed', String(Boolean(prefs.largeFont)));
  els.labelFont.textContent = prefs.largeFont ? '大きめ' : '標準';

  safeWriteJSON(PREF_KEY, prefs);
}

// =========================================================
// データ読み込み & 号切替
// =========================================================
async function init() {
  applyPrefs();
  bindGlobalEvents();

  try {
    const res = await fetch('data/issues/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    indexData = await res.json();

    populateIssueSelect();

    const params = new URLSearchParams(window.location.search);
    const requestedId = params.get('issue');
    const validRequested = indexData.issues.find((i) => i.id === requestedId);
    const targetId = validRequested ? validRequested.id : indexData.latest || indexData.issues[0]?.id;

    if (!targetId) throw new Error('発行号データが見つかりません');
    await loadIssue(targetId);
  } catch (err) {
    els.statusBanner.hidden = false;
    els.statusBanner.textContent = `新聞データの読み込みに失敗しました（${err.message}）。ローカルサーバー経由で開いているか確認してください。`;
  }
}

function populateIssueSelect() {
  els.issueSelect.innerHTML = indexData.issues
    .map(
      (item) =>
        `<option value="${escapeHtml(item.id)}">${escapeHtml(item.issueNumber)}（${escapeHtml(item.id)}）${escapeHtml(item.theme)}</option>`
    )
    .join('');
}

async function loadIssue(issueId) {
  ondoku.stopAnyTimer();
  ondoku.stopSpeech();
  closeDictPopup();

  const meta = indexData.issues.find((i) => i.id === issueId);
  if (!meta) return;

  try {
    els.statusBanner.hidden = true;
    const res = await fetch(meta.file, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    currentIssue = await res.json();
    issueState = loadIssueState(currentIssue.id);
    activeTab = 'all';

    // URLクエリを同期
    const url = new URL(window.location.href);
    url.searchParams.set('issue', currentIssue.id);
    window.history.replaceState({}, '', url);

    els.issueSelect.value = currentIssue.id;
    els.issueNumber.textContent = currentIssue.issueNumber;
    els.issueDate.textContent = currentIssue.date;
    document.title = `みらい新聞｜${currentIssue.issueNumber}（${currentIssue.theme}）`;

    const dictKeys = Object.keys(currentIssue.dictionary || {});
    els.dictCount.textContent = String(dictKeys.length);

    renderTabs();
    renderEditorColumn();
    renderArticles();
    renderQuestionNotebook();
    renderWordQuiz();
    renderRealMission();
    renderStampsAndProgress();
    applyTabVisibility();
  } catch (err) {
    els.statusBanner.hidden = false;
    els.statusBanner.textContent = `号データ（${issueId}）の読み込みに失敗しました：${err.message}`;
  }
}

// =========================================================
// 描画関数
// =========================================================
function getCheckedSet() {
  return new Set(issueState.checkedTerms);
}

function renderTabs() {
  const tabs = [
    { id: 'all', label: '📰 すべて読む' },
    ...currentIssue.articles.map((a) => ({ id: a.id, label: a.tabLabel || a.section })),
    { id: 'notebook', label: '✏️ 問いノート＆スタンプ' },
  ];

  els.paperTabs.innerHTML = tabs
    .map(
      (t) =>
        `<button type="button" role="tab" class="paper-tab ${activeTab === t.id ? 'is-active' : ''}" data-tab="${escapeHtml(t.id)}" aria-selected="${activeTab === t.id}">${escapeHtml(t.label)}</button>`
    )
    .join('');
}

function applyTabVisibility() {
  els.paperTabs.querySelectorAll('.paper-tab').forEach((btn) => {
    const isAct = btn.dataset.tab === activeTab;
    btn.classList.toggle('is-active', isAct);
    btn.setAttribute('aria-selected', String(isAct));
  });

  const showAll = activeTab === 'all';
  const showNotebook = showAll || activeTab === 'notebook';

  els.editorColumn.hidden = !showAll;
  els.notebookSection.hidden = !showNotebook;

  els.articlesContainer.querySelectorAll('.article-card').forEach((card) => {
    const id = card.dataset.articleId;
    card.hidden = !(showAll || activeTab === id);
  });
}

function renderEditorColumn() {
  const col = currentIssue.editorColumn;
  if (!col) {
    els.editorColumn.hidden = true;
    return;
  }
  const checked = getCheckedSet();
  els.editorColumn.innerHTML = `
    <p class="editor-column-title">🖋️ ${escapeHtml(col.title)}</p>
    <p class="editor-column-body">${parseRichText(col.body, checked)}</p>
  `;
}

function renderArticles() {
  const checked = getCheckedSet();
  els.articlesContainer.innerHTML = currentIssue.articles
    .map((article) => {
      const recordedSec = issueState.ondokuTimes[article.id];
      const decisionState = issueState.decisions[article.id] || {};

      const paragraphsHtml = article.paragraphs
        .map(
          (p, idx) => `
          <p class="article-para ${idx === 0 ? 'is-reading-here' : ''}" data-article-id="${escapeHtml(article.id)}" data-para-index="${idx}" tabindex="0">
            <span class="reading-here-badge">いまここを読む</span>
            ${parseRichText(p, checked)}
          </p>`
        )
        .join('');

      const videoBtnHtml = article.video
        ? `<button type="button" class="btn-video-launch" data-action="open-video" data-article-id="${escapeHtml(article.id)}">▶ 現場の映像を見る（${escapeHtml(article.video.duration || '約1分')}）</button>`
        : '';

      const sourcesHtml = (article.sources || [])
        .map(
          (src, idx) =>
            `<button type="button" class="btn-source-link" data-action="open-source" data-article-id="${escapeHtml(article.id)}" data-source-index="${idx}">🔗 ${escapeHtml(src.label)}</button>`
        )
        .join('');

      return `
        <article class="article-card" id="article-${escapeHtml(article.id)}" data-article-id="${escapeHtml(article.id)}">
          <header class="article-header">
            <span class="article-section-tag">${escapeHtml(article.section)}</span>
            <h2 class="article-headline">${parseRichText(article.headline, checked)}</h2>
            <p class="article-lead">${parseRichText(article.lead, checked)}</p>
          </header>

          ${
            article.image
              ? `<figure class="article-figure">
                  <img src="${escapeHtml(article.image)}" alt="${escapeHtml(article.imageCaption || '')}" loading="lazy">
                  ${article.imageCaption ? `<figcaption>${escapeHtml(article.imageCaption)}</figcaption>` : ''}
                </figure>`
              : ''
          }

          <div class="ondoku-bar" aria-label="音読コントロール">
            <div class="ondoku-group">
              <button type="button" class="btn-ondoku-start" data-action="toggle-timer" data-article-id="${escapeHtml(article.id)}">
                🎤 音読スタート
              </button>
              <span class="ondoku-timer-display" id="timer-display-${escapeHtml(article.id)}" hidden>00:00</span>
              <span class="ondoku-record-badge" id="timer-record-${escapeHtml(article.id)}" ${recordedSec ? '' : 'hidden'}>
                ${recordedSec ? `✓ 記録：${ondoku.formatTime(recordedSec)}` : ''}
              </span>
            </div>
            <div class="ondoku-group">
              <button type="button" class="btn-tts" data-action="toggle-speech" data-article-id="${escapeHtml(article.id)}">🔊 お手本を聞く</button>
              <button type="button" class="btn-tts-rate" data-action="toggle-rate">速さ：${escapeHtml(ondoku.getRateLabel())}</button>
            </div>
          </div>

          <p class="ondoku-hint">💡 読む段落をタップするとオレンジ枠でハイライトされるよ。青い点線の言葉はタップで意味がわかる！</p>

          <div class="article-body">
            ${paragraphsHtml}
          </div>

          ${
            videoBtnHtml || sourcesHtml
              ? `<div class="media-source-row">${videoBtnHtml}${sourcesHtml}</div>`
              : ''
          }

          ${renderDecisionHtml(article, decisionState, checked)}
        </article>
      `;
    })
    .join('');
}

function renderDecisionHtml(article, dState, checked) {
  const dec = article.decision;
  if (!dec) return '';

  const choicesHtml = dec.choices
    .map(
      (c) => `
      <div role="button" tabindex="0" class="choice-btn ${dState.choice === c.id ? 'is-selected' : ''}" data-action="pick-choice" data-article-id="${escapeHtml(article.id)}" data-choice-id="${escapeHtml(c.id)}" aria-pressed="${dState.choice === c.id}">
        <span class="choice-label">${parseRichText(c.label, checked)}</span>
        ${c.sub ? `<span class="choice-sub">${parseRichText(c.sub, checked)}</span>` : ''}
      </div>`
    )
    .join('');

  const reasonsHtml = dState.choice
    ? `
      <div class="reason-step">
        <p class="decision-step-label">ステップ2：なぜそれを選んだ？（1つタップ）</p>
        <div class="reason-chips">
          ${dec.reasons
            .map(
              (r) => `
              <div role="button" tabindex="0" class="reason-chip ${dState.reason === r.id ? 'is-selected' : ''}" data-action="pick-reason" data-article-id="${escapeHtml(article.id)}" data-reason-id="${escapeHtml(r.id)}" aria-pressed="${dState.reason === r.id}">
                ${parseRichText(r.label, checked)}
              </div>`
            )
            .join('')}
        </div>
      </div>`
    : '';

  const feedbackText = dState.choice && dState.reason ? dec.feedback?.[dState.choice] : '';
  const feedbackHtml = feedbackText
    ? `
      <div class="decision-feedback">
        <p class="decision-feedback-title">💬 編集長フィードバック</p>
        <p class="decision-feedback-body">${parseRichText(feedbackText, checked)}</p>
        <button type="button" class="btn-outline-sm" data-action="reset-decision" data-article-id="${escapeHtml(article.id)}">↻ 選び直す</button>
      </div>`
    : '';

  return `
    <section class="decision-box" id="decision-${escapeHtml(article.id)}">
      <div class="decision-header">
        <span class="section-kicker kicker-vermilion">2ステップ決断ミッション</span>
      </div>
      <p class="decision-prompt">${parseRichText(dec.prompt, checked)}</p>
      <p class="decision-step-label">ステップ1：キミの判断を1つ選ぼう</p>
      <div class="decision-choices">${choicesHtml}</div>
      ${reasonsHtml}
      ${feedbackHtml}
    </section>
  `;
}

function updateOndokuButtonsUI(articleId) {
  const btn = document.querySelector(`.btn-ondoku-start[data-article-id="${articleId}"]`);
  const display = document.getElementById(`timer-display-${articleId}`);
  const record = document.getElementById(`timer-record-${articleId}`);
  if (!btn || !display || !record) return;

  const running = ondoku.isTimerRunning(articleId);
  btn.classList.toggle('is-running', running);
  btn.textContent = running ? '■ 音読おわり！（記録）' : '🎤 音読スタート';
  display.hidden = !running;

  const sec = issueState.ondokuTimes[articleId];
  if (sec) {
    record.hidden = false;
    record.textContent = `✓ 記録：${ondoku.formatTime(sec)}`;
  }
}

// =========================================================
// 問いノート
// =========================================================
function renderQuestionNotebook() {
  const hints = currentIssue.articles.flatMap((a) => a.questionHints || []);
  els.questionHints.innerHTML = hints
    .map((h) => `<button type="button" class="hint-chip" data-hint="${escapeHtml(h)}">💡 ${escapeHtml(h)}</button>`)
    .join('');

  renderQuestionList();
}

function renderQuestionList() {
  const list = issueState.questions;
  els.questionEmpty.hidden = list.length > 0;
  els.questionList.innerHTML = list
    .map(
      (q) => `
      <li class="question-item">
        <span class="question-item-text">❓ ${escapeHtml(q.text)}</span>
        <button type="button" class="btn-delete-q" data-action="delete-question" data-q-id="${escapeHtml(q.id)}" aria-label="この問いを削除">削除</button>
      </li>`
    )
    .join('');
}

// =========================================================
// 今日の1語ミニクイズ & リアルミッション
// =========================================================
function renderWordQuiz() {
  const quiz = currentIssue.wordQuiz;
  if (!quiz) {
    els.wordQuizCard.hidden = true;
    return;
  }
  els.wordQuizCard.hidden = false;
  const checked = getCheckedSet();
  const answered = issueState.quizAnswer;
  const selectedOpt = quiz.options.find((o) => o.id === answered);

  const optsHtml = quiz.options
    .map((opt) => {
      let cls = 'quiz-opt-btn';
      if (answered) {
        if (opt.correct) cls += ' is-correct';
        else if (opt.id === answered) cls += ' is-wrong';
      }
      return `<div role="button" tabindex="0" class="${cls}" data-action="answer-quiz" data-opt-id="${escapeHtml(opt.id)}">${parseRichText(opt.text, checked)}</div>`;
    })
    .join('');

  els.wordQuizCard.innerHTML = `
    <span class="section-kicker kicker-indigo">ことば力チェック</span>
    <h2 class="panel-title">💡 今日の1語ミニクイズ</h2>
    <p class="quiz-question">${parseRichText(quiz.question, checked)}</p>
    <div class="quiz-options">${optsHtml}</div>
    ${
      answered
        ? `<div class="quiz-explanation">
            <strong>${selectedOpt?.correct ? '⭕ 大正解！' : '惜しい！解説を見てみよう'}</strong><br>
            ${parseRichText(quiz.explanation, checked)}
          </div>`
        : ''
    }
  `;
}

function renderRealMission() {
  const mission = currentIssue.realMission;
  if (!mission) {
    els.realMissionCard.hidden = true;
    return;
  }
  els.realMissionCard.hidden = false;
  const checked = getCheckedSet();
  const done = Boolean(issueState.realMissionDone);

  els.realMissionCard.innerHTML = `
    <span class="section-kicker kicker-vermilion">画面の外のリアル体験</span>
    <h2 class="panel-title">🚀 ${escapeHtml(mission.title)}</h2>
    <div class="mission-task">${parseRichText(mission.task, checked)}</div>
    <button type="button" id="btn-toggle-mission" class="btn-mission-done ${done ? 'is-completed' : ''}">
      ${done ? '✓ リアル・ミッション達成！' : '☐ ミッションに挑戦した！（完了にする）'}
    </button>
  `;
}

// =========================================================
// 6スタンプ & 進捗バー
// =========================================================
function renderStampsAndProgress() {
  let doneCount = 0;

  els.stampGrid.innerHTML = STAMPS.map((st, i) => {
    const earned = st.check(issueState);
    if (earned) doneCount++;
    return `
      <div class="stamp-item ${earned ? 'is-earned' : ''}">
        <div class="stamp-circle" aria-hidden="true">${st.icon}</div>
        <div class="stamp-name">${i + 1}. ${escapeHtml(st.name)}</div>
        <div class="stamp-status">${earned ? 'クリア！' : 'これから'}</div>
      </div>
    `;
  }).join('');

  const pct = Math.round((doneCount / STAMPS.length) * 100);
  els.progressDoneCount.textContent = String(doneCount);
  els.progressBarFill.style.width = `${pct}%`;
  els.progressBarTrack.setAttribute('aria-valuenow', String(doneCount));

  const isMaster = doneCount === STAMPS.length;
  els.masterBadge.hidden = !isMaster;
  els.masterMiniBadge.hidden = !isMaster;
}

// =========================================================
// タップ辞書ポップアップ & 辞典モーダル
// =========================================================
function markTermChecked(term, forceValue = true) {
  const set = getCheckedSet();
  if (forceValue) set.add(term);
  else set.delete(term);
  issueState.checkedTerms = Array.from(set);
  saveIssueState();

  // 本文内の該当ボタンを即時更新
  document.querySelectorAll(`.dict-term[data-term="${CSS.escape(term)}"]`).forEach((btn) => {
    btn.classList.toggle('is-checked', forceValue);
  });
  renderStampsAndProgress();
}

function openDictPopup(term) {
  const entry = currentIssue?.dictionary?.[term];
  if (!entry) {
    showToast(`「${term}」の辞典データが見つかりませんでした`);
    return;
  }

  markTermChecked(term, true);
  els.dictPopupCategory.textContent = entry.category || 'ことば';
  els.dictPopupTerm.textContent = term;
  els.dictPopupReading.textContent = entry.reading || '';
  els.dictPopupMeaning.textContent = entry.meaning || '';
  els.dictPopupExample.textContent = entry.example || '';

  els.dictPopup.classList.add('is-open');
  els.dictPopup.setAttribute('aria-hidden', 'false');
}

function closeDictPopup() {
  els.dictPopup.classList.remove('is-open');
  els.dictPopup.setAttribute('aria-hidden', 'true');
}

function openDictModal() {
  closeDictPopup();
  dictFilterCategory = 'すべて';
  dictSearchQuery = '';
  els.dictSearchInput.value = '';
  renderDictModal();
  els.dictModal.hidden = false;
  els.dictSearchInput.focus();
}

function renderDictModal() {
  const dict = currentIssue?.dictionary || {};
  const entries = Object.entries(dict);
  const categories = ['すべて', ...new Set(entries.map(([, v]) => v.category).filter(Boolean))];

  els.dictCategoryFilters.innerHTML = categories
    .map(
      (cat) =>
        `<button type="button" class="cat-filter-btn ${dictFilterCategory === cat ? 'is-active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
    )
    .join('');

  const q = dictSearchQuery.trim().toLowerCase();
  const checked = getCheckedSet();

  const filtered = entries.filter(([word, info]) => {
    if (dictFilterCategory !== 'すべて' && info.category !== dictFilterCategory) return false;
    if (!q) return true;
    return (
      word.toLowerCase().includes(q) ||
      (info.reading || '').toLowerCase().includes(q) ||
      (info.meaning || '').toLowerCase().includes(q) ||
      (info.example || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    els.dictModalList.innerHTML = '<p class="empty-note">条件に合うことばが見つかりませんでした。</p>';
    return;
  }

  els.dictModalList.innerHTML = filtered
    .map(([word, info]) => {
      const isChecked = checked.has(word);
      return `
        <div class="dict-entry-card ${isChecked ? 'is-checked' : ''}">
          <div class="dict-entry-top">
            <div>
              <span class="dict-cat-badge">${escapeHtml(info.category || 'ことば')}</span>
              <h3 class="dict-entry-word">${escapeHtml(word)}</h3>
              <div class="dict-entry-reading">${escapeHtml(info.reading || '')}</div>
            </div>
            <button type="button" class="btn-dict-check ${isChecked ? 'is-checked' : ''}" data-action="toggle-dict-check" data-term="${escapeHtml(word)}">
              ${isChecked ? '✓ わかった！' : 'わかった！'}
            </button>
          </div>
          <p class="dict-entry-meaning">${escapeHtml(info.meaning || '')}</p>
          ${info.example ? `<p class="dict-entry-example">💡 たとえ：${escapeHtml(info.example)}</p>` : ''}
        </div>
      `;
    })
    .join('');
}

// =========================================================
// 外部サイト確認クッションモーダル
// =========================================================
function openExternalModal(source) {
  els.extModalLabel.textContent = source.label || '一次情報サイト';
  els.extModalDomain.textContent = source.domain || new URL(source.url).hostname;
  els.extModalUrl.textContent = source.url;
  els.extModalGo.href = source.url;
  els.extModal.hidden = false;
}

// =========================================================
// イベントバインディング
// =========================================================
function bindGlobalEvents() {
  // バックナンバー切替
  els.issueSelect.addEventListener('change', (e) => {
    loadIssue(e.target.value);
  });

  // ツールバー
  els.btnToggleOndoku.addEventListener('click', () => {
    prefs.ondoku = !prefs.ondoku;
    applyPrefs();
  });

  els.btnToggleRuby.addEventListener('click', () => {
    prefs.ruby = !prefs.ruby;
    applyPrefs();
  });

  els.btnToggleFont.addEventListener('click', () => {
    prefs.largeFont = !prefs.largeFont;
    applyPrefs();
  });

  els.btnOpenDictModal.addEventListener('click', openDictModal);

  // 紙面タブ
  els.paperTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.paper-tab');
    if (!btn) return;
    activeTab = btn.dataset.tab;
    applyTabVisibility();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // メイン領域の委譲クリック（辞書語句・音読段落・タイマー・TTS・動画・一次情報・決断・クイズ・ミッション）
  document.getElementById('main-content').addEventListener('click', (e) => {
    // 1. タップ辞書語句
    const dictBtn = e.target.closest('.dict-term');
    if (dictBtn) {
      e.stopPropagation();
      openDictPopup(dictBtn.dataset.term);
      return;
    }

    // 2. 音読段落ハイライト
    const para = e.target.closest('.article-para');
    if (para && prefs.ondoku) {
      const card = para.closest('.article-card');
      card.querySelectorAll('.article-para.is-reading-here').forEach((p) => p.classList.remove('is-reading-here'));
      para.classList.add('is-reading-here');
      return;
    }

    // 3. data-action ボタン群
    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      const action = actionBtn.dataset.action;
      const articleId = actionBtn.dataset.articleId;
      const article = currentIssue?.articles.find((a) => a.id === articleId);

      if (action === 'toggle-timer' && article) {
        const displayEl = document.getElementById(`timer-display-${articleId}`);
        ondoku.toggleTimer(articleId, (formatted) => {
          if (displayEl) displayEl.textContent = formatted;
        });
        // 他記事ボタンも含めUI更新
        currentIssue.articles.forEach((a) => updateOndokuButtonsUI(a.id));
        return;
      }

      if (action === 'toggle-speech' && article) {
        ondoku.toggleSpeech(article);
        return;
      }

      if (action === 'toggle-rate') {
        const label = ondoku.toggleRate();
        document.querySelectorAll('.btn-tts-rate').forEach((b) => {
          b.textContent = `速さ：${label}`;
        });
        showToast(`読み上げの速さを「${label}」にしたよ`);
        return;
      }

      if (action === 'open-video' && article?.video) {
        ondoku.stopSpeech();
        ytGuard.open(article.video, article.id);
        return;
      }

      if (action === 'open-source' && article) {
        const src = article.sources?.[Number(actionBtn.dataset.sourceIndex)];
        if (src) openExternalModal(src);
        return;
      }

      if (action === 'pick-choice' && article) {
        const choiceId = actionBtn.dataset.choiceId;
        issueState.decisions[articleId] = {
          choice: choiceId,
          reason: issueState.decisions[articleId]?.reason || '',
        };
        saveIssueState();
        refreshDecisionBox(article);
        renderStampsAndProgress();
        return;
      }

      if (action === 'pick-reason' && article) {
        const reasonId = actionBtn.dataset.reasonId;
        const prev = issueState.decisions[articleId] || {};
        issueState.decisions[articleId] = { ...prev, reason: reasonId };
        saveIssueState();
        refreshDecisionBox(article);
        renderStampsAndProgress();
        showToast('🧭 自分の考えと理由を決断できたね！');
        return;
      }

      if (action === 'reset-decision' && article) {
        delete issueState.decisions[articleId];
        saveIssueState();
        refreshDecisionBox(article);
        renderStampsAndProgress();
        return;
      }

      if (action === 'delete-question') {
        const qId = actionBtn.dataset.qId;
        issueState.questions = issueState.questions.filter((q) => q.id !== qId);
        saveIssueState();
        renderQuestionList();
        renderStampsAndProgress();
        return;
      }

      if (action === 'answer-quiz') {
        issueState.quizAnswer = actionBtn.dataset.optId;
        saveIssueState();
        renderWordQuiz();
        renderStampsAndProgress();
        return;
      }
    }

    // 4. リアルミッション完了ボタン
    if (e.target.closest('#btn-toggle-mission')) {
      issueState.realMissionDone = !issueState.realMissionDone;
      saveIssueState();
      renderRealMission();
      renderStampsAndProgress();
      if (issueState.realMissionDone) {
        showToast('🚀 リアル・ミッション達成おめでとう！');
      }
      return;
    }

    // 5. 問いヒントチップ
    const hintBtn = e.target.closest('.hint-chip');
    if (hintBtn) {
      els.questionInput.value = hintBtn.dataset.hint;
      els.questionInput.focus();
    }
  });

  // 問いノート追加フォーム
  els.questionForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.questionInput.value.trim();
    if (!text) return;
    issueState.questions.unshift({ id: `q_${Date.now()}`, text });
    els.questionInput.value = '';
    saveIssueState();
    renderQuestionList();
    renderStampsAndProgress();
    showToast('✏️ いい問いが書けたね！ノートに保存したよ');
  });

  // 問いノートまとめてコピー
  els.btnCopyQuestions.addEventListener('click', async () => {
    if (issueState.questions.length === 0) {
      showToast('コピーする問いがまだありません');
      return;
    }
    const header = `【みらい新聞 ${currentIssue.issueNumber}（${currentIssue.date}）問いノート】\n`;
    const body = issueState.questions.map((q, i) => `${i + 1}. ${q.text}`).join('\n');
    const text = header + body;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopy(text);
      }
      showToast('📋 問いノートをクリップボードにコピーしたよ！');
    } catch {
      fallbackCopy(text);
      showToast('📋 問いノートをコピーしたよ！');
    }
  });

  // タップ辞書ポップアップ
  els.btnCloseDictPopup.addEventListener('click', closeDictPopup);
  els.btnDictPopupOpenAll.addEventListener('click', openDictModal);

  // 辞典モーダル検索・フィルタ・チェック
  els.dictSearchInput.addEventListener('input', (e) => {
    dictSearchQuery = e.target.value;
    renderDictModal();
  });

  els.dictCategoryFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-filter-btn');
    if (!btn) return;
    dictFilterCategory = btn.dataset.cat;
    renderDictModal();
  });

  els.dictModalList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="toggle-dict-check"]');
    if (!btn) return;
    const term = btn.dataset.term;
    const next = !getCheckedSet().has(term);
    markTermChecked(term, next);
    renderDictModal();
  });

  // YouTube ガードオーバーレイのボタン
  els.btnYtBack.addEventListener('click', () => ytGuard.backToArticle());
  els.btnYtReplay.addEventListener('click', () => ytGuard.replay());

  // 共通モーダル閉じる処理
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModalById(btn.dataset.closeModal));
  });

  [els.dictModal, els.ytModal, els.extModal].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModalById(backdrop.id);
    });
  });

  // 外部リンククリック後はモーダルを閉じる
  els.extModalGo.addEventListener('click', () => {
    els.extModal.hidden = true;
  });

  // Escape キーでモーダル・ポップアップを閉じる & role="button" のキーボード操作
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.ytModal.hidden) ytGuard.close();
      else if (!els.dictModal.hidden) els.dictModal.hidden = true;
      else if (!els.extModal.hidden) els.extModal.hidden = true;
      else closeDictPopup();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target?.getAttribute?.('role') === 'button') {
      e.preventDefault();
      e.target.click();
    }
  });
}

function refreshDecisionBox(article) {
  const existing = document.getElementById(`decision-${article.id}`);
  if (!existing) return;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = renderDecisionHtml(article, issueState.decisions[article.id] || {}, getCheckedSet()).trim();
  existing.replaceWith(wrapper.firstElementChild);
}

function closeModalById(id) {
  if (id === 'youtube-modal') {
    ytGuard.close();
  } else {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

init();
