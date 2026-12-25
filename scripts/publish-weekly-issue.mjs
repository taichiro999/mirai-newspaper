#!/usr/bin/env node
/**
 * 『みらい新聞（音読WEB版）』毎週日曜 自動発刊スクリプト
 * - Node.js 22+ 標準 fetch のみ使用（外部パッケージ不要）
 * - 対象日の JSON がすでに存在する場合（例: 2026-12-20.json）は API キー不要で最新号へ切替
 * - 新規号が必要な場合は GEMINI_API_KEY を使い Google Search グラウンディング付きで生成
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const INDEX_PATH = path.join(ROOT, 'data/issues/index.json');
const ISSUES_DIR = path.join(ROOT, 'data/issues');
const DRY_RUN = process.argv.includes('--dry-run');

function getJstDateInfo(overrideYmd) {
  let year, month, day, weekdayIdx;
  if (overrideYmd && /^\d{4}-\d{2}-\d{2}$/.test(overrideYmd)) {
    const [y, m, d] = overrideYmd.split('-').map(Number);
    year = y;
    month = m;
    day = d;
    weekdayIdx = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  } else {
    const now = new Date();
    const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    year = jst.getUTCFullYear();
    month = jst.getUTCMonth() + 1;
    day = jst.getUTCDate();
    weekdayIdx = jst.getUTCDay();
  }
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const jpDate = `${year}年${month}月${day}日（${weekdays[weekdayIdx]}）`;
  return { ymd, jpDate, weekdayIdx };
}

function computeNextIssueNumber(issues) {
  let maxNum = 0;
  for (const item of issues) {
    const m = String(item.issueNumber || '').match(/第(\d+)号/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `第${maxNum + 1}号`;
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function extractJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Gemini 応答から JSON オブジェクトを抽出できませんでした');
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

function validateIssue(issue, expectedId) {
  const required = ['id', 'issueNumber', 'date', 'theme', 'editorColumn', 'dictionary', 'articles', 'wordQuiz', 'realMission'];
  for (const key of required) {
    if (!issue[key]) throw new Error(`必須フィールド "${key}" が不足しています`);
  }
  if (!Array.isArray(issue.articles) || issue.articles.length < 2) {
    throw new Error('articles は2本以上必要です');
  }
  for (const art of issue.articles) {
    if (!art.id || !art.headline || !art.lead || !Array.isArray(art.paragraphs) || art.paragraphs.length < 3) {
      throw new Error(`記事 "${art.id || '(無名)'}" の構造が不完全です`);
    }
    if (!art.decision?.choices || art.decision.choices.length < 3 || !art.decision.reasons || !art.decision.feedback) {
      throw new Error(`記事 "${art.id}" の2ステップ決断ミッションが不完全です`);
    }
  }
  issue.id = expectedId;
  return issue;
}

async function collectPastDictionaryTerms(issues, maxIssues = 6) {
  const seen = new Set();
  for (const item of issues.slice(0, maxIssues)) {
    const filePath = path.join(ROOT, item.file);
    try {
      const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
      for (const term of Object.keys(data.dictionary || {})) {
        seen.add(term);
      }
    } catch {
      // 読み込みできない号があってもスキップして続行
    }
  }
  return Array.from(seen).slice(0, 40);
}

const GENRE_POOL = [
  {
    id: 'politics',
    label: '政治・国際関係・地政学',
    keywords: ['政治', '国際', '地政学', '外交', '選挙', '法律', '安全保障', '条約', '国連'],
    description: '世界の国々のつながり、貿易や資源をめぐる地政学、日本の政治や法律・ルールづくり',
  },
  {
    id: 'history',
    label: '歴史・文化・地理',
    keywords: ['歴史', '文化', '地理', '遺産', '伝統', '遺跡', '芸術', '建築', 'スポーツ'],
    description: '歴史の出来事と現代ニュースのつながり、世界の文化・伝統・地理・スポーツや建築',
  },
  {
    id: 'society',
    label: '社会問題・くらし・教育',
    keywords: ['社会問題', 'くらし', '教育', '防災', '医療', '高齢', '少子', '地域', '食料'],
    description: '少子高齢化、防災、働き方、学校や地域の課題、食料や医療など身近な社会問題',
  },
  {
    id: 'economy',
    label: '経済・ビジネス・お金の仕組み',
    keywords: ['経済', 'ビジネス', '物価', '円安', '為替', '貿易', '税金', '企業', '産業'],
    description: '物価や為替（円安・円高）、世界の貿易、企業の工夫、税金やお金の流れ',
  },
  {
    id: 'environment',
    label: '環境・エネルギー・自然',
    keywords: ['環境', 'エネルギー', '自然', '気候', '温暖化', '再生可能', '海', '森', '生き物'],
    description: '気候変動、再生可能エネルギー、海や森の生き物、資源リサイクルや地球環境',
  },
  {
    id: 'science',
    label: '科学・テクノロジー・宇宙',
    keywords: ['科学', '宇宙', 'AI', 'ロボット', 'テクノロジー', '衛星', '自動運転'],
    description: '宇宙、AI、ロボット、医学、新素材などの科学技術',
  },
];

async function selectBalancedGenres(issues, lookback = 3) {
  const counts = Object.fromEntries(GENRE_POOL.map((g) => [g.id, 0]));
  const recentSections = [];

  for (const [idx, item] of issues.slice(0, lookback).entries()) {
    const weight = lookback - idx; // 直近号ほど重くペナルティ
    const filePath = path.join(ROOT, item.file);
    let combinedText = item.theme || '';
    try {
      const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
      const sections = (data.articles || []).map((a) => a.section || '').filter(Boolean);
      recentSections.push(...sections);
      combinedText += ' ' + sections.join(' ');
    } catch {
      // ignore
    }
    for (const genre of GENRE_POOL) {
      if (genre.keywords.some((kw) => combinedText.includes(kw))) {
        counts[genre.id] += weight;
      }
    }
  }

  const ranked = [...GENRE_POOL].sort((a, b) => counts[a.id] - counts[b.id]);
  return {
    frontGenre: ranked[0],
    featureGenre: ranked[1],
    recentSections: recentSections.slice(0, 6),
  };
}

async function generateIssueWithGemini({ ymd, jpDate, issueNumber, themeHint, recentThemes, pastTerms, genrePlan }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY が設定されていません。GitHub リポジトリの Settings → Secrets and variables → Actions に GEMINI_API_KEY を登録してください。'
    );
  }

  const pastTermsLine =
    pastTerms && pastTerms.length > 0
      ? `\n- 【過去号のことば辞典からの自然な復習】これまでに出た役立つ言葉（${pastTerms.join('、')}）のうち、今回のニュースに自然に当てはまる言葉があれば無理のない範囲で1〜3語を再登場させ、今号の dictionary にも含める（文脈に合わない言葉はわざと使わなくてよい）。`
      : '';

  const genreInstruction = themeHint
    ? `- 今回の希望テーマヒント: ${themeHint}`
    : `- 【ジャンルの多様性・偏り防止（重要）】科学や宇宙ばかりに偏らないよう、今回は以下の2ジャンルを中心に構成すること：
  - 1面トップおすすめジャンル：「${genrePlan.frontGenre.label}」（例：${genrePlan.frontGenre.description}）
  - 2面特集おすすめジャンル：「${genrePlan.featureGenre.label}」（例：${genrePlan.featureGenre.description}）
  - 直近号のジャンル（${genrePlan.recentSections.join(' / ')}）とは異なる切り口を選び、政治・地政学・歴史・社会問題などを扱う際は、特定の立場を押し付けず複数の視点や背景をフェアにわかりやすく紹介すること。`;

  const prompt = `あなたは小学生向けデジタル音読新聞『みらい新聞（音読WEB版）』の編集長です。
Google検索を使って直近1週間の実際の最新ニュース（日本および世界）を調べ、${jpDate}発刊の「${issueNumber}」の新聞データを JSON 形式で作成してください。

【対象読者・編集方針】
- 小学3年生〜高学年。ひらがな過多にせず、通常の漢字表記をベースに小4以上〜中学レベルの漢字へ {漢字|ふりがな} のルビ記法をつける。
- 政治・国際・歴史・経済・社会・科学の重要語（10〜12語）を dictionary に定義し、記事本文・リード文・決断ミッション・編集長フィードバック内で [[語句]] または [[辞書キー|{漢字|ふりがな}]] としてリンクする。
- 【ことばの自然な反復】役に立つ重要語がしっかり身につくよう、dictionary の言葉のうち記事の核になる言葉は1回きりで終わらせず、リード文・本文の別段落・決断ミッション・フィードバックなどにまたがって **自然な文脈の中で2〜3回ほど繰り返し登場** させる（ただし不自然にわざと詰め込む必要はない）。${pastTermsLine}
${genreInstruction}
- 過去のテーマ（${recentThemes.join(' / ')}）と重複しない新しい2つのテーマを選ぶ。
- 各記事の本文（paragraphs）は4段落、合計300〜450字程度で、声に出して1.5〜2分で気持ちよく音読できるリズムにする。
- sources には実際に存在する信頼できる公式サイト・報道機関のURLを入れる。
- video フィールドは未確認のYouTube IDを避けるため省略してよい。
- image フィールドは自動生成時のみ別工程で付与するため空文字 "" にする。
- プライバシー保護：実在の個人の住所・学校名・プライベート情報は絶対に書かない。

【出力JSONスキーマ（JSONのみ出力・説明文やマークダウン装飾なし）】
{
  "id": "${ymd}",
  "issueNumber": "${issueNumber}",
  "date": "${jpDate}",
  "theme": "テーマ1 × テーマ2",
  "editorColumn": {
    "title": "編集長（父）のひとこと",
    "body": "1〜2文の温かい導入メッセージ"
  },
  "dictionary": {
    "語句": {
      "reading": "よみがな（英語名など）",
      "category": "ビジネス・経済 | 科学・AI | 社会・環境 | 文化・デザイン など",
      "meaning": "小学生にもわかる明快な意味",
      "example": "身近なたとえ"
    }
  },
  "articles": [
    {
      "id": "english-slug-1",
      "section": "1面トップ｜分野",
      "tab": "front",
      "tabLabel": "1面：短い見出し",
      "headline": "{漢字|ふりがな}つき見出し",
      "lead": "リード文",
      "image": "",
      "imageCaption": "",
      "paragraphs": ["段落1", "段落2", "段落3", "段落4"],
      "sources": [
        { "label": "一次情報ラベル", "domain": "example.jp", "url": "https://..." }
      ],
      "decision": {
        "prompt": "【1分〇〇ミッション】...",
        "choices": [
          { "id": "c1", "label": "A. ...", "sub": "..." },
          { "id": "c2", "label": "B. ...", "sub": "..." },
          { "id": "c3", "label": "C. ...", "sub": "..." }
        ],
        "reasons": [
          { "id": "r1", "label": "理由1" },
          { "id": "r2", "label": "理由2" },
          { "id": "r3", "label": "理由3" }
        ],
        "feedback": {
          "c1": "Aを選んだ子への編集長フィードバック",
          "c2": "Bを選んだ子への編集長フィードバック",
          "c3": "Cを選んだ子への編集長フィードバック"
        }
      },
      "questionHints": ["疑問ヒント1", "疑問ヒント2", "疑問ヒント3"]
    }
  ],
  "wordQuiz": {
    "question": "【今日の1語クイズ】...",
    "options": [
      { "id": "a", "text": "A. ...", "correct": true },
      { "id": "b", "text": "B. ...", "correct": false },
      { "id": "c", "text": "C. ...", "correct": false }
    ],
    "explanation": "正解とわかりやすい解説"
  },
  "realMission": {
    "title": "今日のリアル・ミッション（画面を閉じたあと）",
    "task": "画面を閉じたあと家族や身の回りでできる楽しい行動ミッション"
  }
}`;

  const strategies = [
    {
      label: 'gemini-2.5-flash + google_search',
      model: 'gemini-2.5-flash',
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.7 },
      },
    },
    {
      label: 'gemini-2.5-flash (JSON mode)',
      model: 'gemini-2.5-flash',
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, responseMimeType: 'application/json' },
      },
    },
    {
      label: 'gemini-2.5-flash-lite (JSON mode)',
      model: 'gemini-2.5-flash-lite',
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, responseMimeType: 'application/json' },
      },
    },
  ];

  const errors = [];
  for (const st of strategies) {
    try {
      console.log(`[mirai-newspaper] Trying ${st.label}...`);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${st.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(st.body),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`HTTP ${res.status}: ${errText.slice(0, 300)}`);
      }

      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();

      const parsed = extractJson(text);
      return validateIssue(parsed, ymd);
    } catch (err) {
      const msg = `${st.label} failed: ${err.message}`;
      console.warn(`[mirai-newspaper] ${msg}`);
      errors.push(msg);
    }
  }

  throw new Error(`すべての生成方式が失敗しました: ${errors.join(' | ')}`);
}

async function main() {
  const argDate = process.argv.find((a) => a.startsWith('--date='))?.split('=')[1];
  const targetDate = argDate || process.env.TARGET_DATE || '';
  const themeHint = (process.env.THEME_HINT || '').trim();
  const isManualOverride = Boolean(targetDate);
  const { ymd, jpDate, weekdayIdx } = getJstDateInfo(targetDate);

  console.log(`[mirai-newspaper] Target JST date: ${ymd} (${jpDate})${DRY_RUN ? ' [DRY RUN]' : ''}`);

  // 臨時スケジュール制御（2026-12-25 繰り上げ発刊・2026-12-27 スキップ）
  if (!isManualOverride) {
    if (ymd === '2026-12-27') {
      console.log('[mirai-newspaper] 今週は 2026-12-25（金）に繰り上げ発刊済みのため、12/27（日）の自動発刊はスキップします。');
      return;
    }
    if (weekdayIdx !== 0 && ymd !== '2026-12-25') {
      console.log(`[mirai-newspaper] ${jpDate} は通常の発刊曜日ではないためスキップします。`);
      return;
    }
  }

  const indexRaw = await fs.readFile(INDEX_PATH, 'utf8');
  const indexData = JSON.parse(indexRaw);
  const issueFileRel = `data/issues/${ymd}.json`;
  const issueFileAbs = path.join(ISSUES_DIR, `${ymd}.json`);

  // ケース1: すでに対象日の記事 JSON が用意されている場合（例: 2026-12-20 創刊第1号）
  if (await fileExists(issueFileAbs)) {
    const existingIssue = JSON.parse(await fs.readFile(issueFileAbs, 'utf8'));
    const alreadyLatest = indexData.latest === ymd;

    if (alreadyLatest) {
      console.log(`[mirai-newspaper] ${ymd} (${existingIssue.issueNumber}) はすでに最新号として公開済みです。`);
      return;
    }

    const otherIssues = indexData.issues.filter((i) => i.id !== ymd);
    const entry = {
      id: ymd,
      issueNumber: existingIssue.issueNumber,
      date: existingIssue.date,
      theme: existingIssue.theme,
      file: issueFileRel,
    };

    const nextIndex = {
      latest: ymd,
      issues: [entry, ...otherIssues],
    };

    if (DRY_RUN) {
      console.log('[DRY RUN] index.json を以下のように更新予定:', JSON.stringify(nextIndex, null, 2));
      return;
    }

    await fs.writeFile(INDEX_PATH, `${JSON.stringify(nextIndex, null, 2)}\n`, 'utf8');
    console.log(`[mirai-newspaper] 既存の ${ymd} (${existingIssue.issueNumber}) を最新号へ切り替えました。`);
    return;
  }

  // ケース2: 新規号を Gemini API で自動生成
  const issueNumber = computeNextIssueNumber(indexData.issues);
  const recentThemes = indexData.issues.slice(0, 6).map((i) => i.theme);
  const pastTerms = await collectPastDictionaryTerms(indexData.issues);
  const genrePlan = await selectBalancedGenres(indexData.issues);

  if (DRY_RUN) {
    console.log(
      `[DRY RUN] 新規号 ${issueNumber} (${ymd}) を生成予定です（おすすめジャンル: 1面「${genrePlan.frontGenre.label}」× 2面「${genrePlan.featureGenre.label}」、過去号の復習候補ワード: ${pastTerms.length}語）。`
    );
    return;
  }

  console.log(
    `[mirai-newspaper] 新規号 ${issueNumber} (${ymd}) を Gemini API で生成中...（1面: ${genrePlan.frontGenre.label} / 2面: ${genrePlan.featureGenre.label} / 復習候補: ${pastTerms.length}語）`
  );
  const newIssue = await generateIssueWithGemini({ ymd, jpDate, issueNumber, themeHint, recentThemes, pastTerms, genrePlan });

  await fs.writeFile(issueFileAbs, `${JSON.stringify(newIssue, null, 2)}\n`, 'utf8');

  const nextIndex = {
    latest: ymd,
    issues: [
      {
        id: ymd,
        issueNumber: newIssue.issueNumber,
        date: newIssue.date,
        theme: newIssue.theme,
        file: issueFileRel,
      },
      ...indexData.issues.filter((i) => i.id !== ymd),
    ],
  };

  await fs.writeFile(INDEX_PATH, `${JSON.stringify(nextIndex, null, 2)}\n`, 'utf8');
  console.log(`[mirai-newspaper] 新規号 ${newIssue.issueNumber}「${newIssue.theme}」を発刊しました！`);
}

main().catch((err) => {
  const msg = String(err?.message || err).replace(/\r?\n/g, ' ');
  console.error(`::error::[mirai-newspaper] ${msg}`);
  process.exit(1);
});
