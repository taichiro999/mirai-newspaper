/**
 * リッチテキストパーサー
 * - {漢字|ふりがな} -> <ruby>漢字<rt>ふりがな</rt></ruby>
 * - [[語句]] -> <button class="dict-term" data-term="語句">語句</button>
 * - [[辞書キー|{漢字|ふりがな}]] -> 辞書キー + ルビ付きボタン
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderRuby(escapedText) {
  return escapedText.replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '<ruby>$1<rt>$2</rt></ruby>');
}

/**
 * JSONテキストを安全なHTMLへ変換する
 * @param {string} raw
 * @param {Set<string>} checkedTerms
 * @returns {string}
 */
export function parseRichText(raw, checkedTerms = new Set()) {
  if (!raw) return '';
  const escaped = escapeHtml(raw);

  // まず [[...]] をトークン置換（中に {漢字|ふりがな} が含まれていても展開）
  const withDict = escaped.replace(/\[\[([^\[\]]+)\]\]/g, (_, inner) => {
    // [[辞書キー|表示テキスト]] または [[語句]]
    // 表示テキスト側に {漢字|ふりがな} があり得るため、最初の | だけ（{...} の外）で分割
    const sepIdx = findTopLevelPipe(inner);
    let key = inner;
    let display = inner;
    if (sepIdx !== -1) {
      key = inner.slice(0, sepIdx).trim();
      display = inner.slice(sepIdx + 1).trim();
    }
    const isChecked = checkedTerms.has(key);
    const cls = isChecked ? 'dict-term is-checked' : 'dict-term';
    return `<button type="button" class="${cls}" data-term="${key}">${renderRuby(display)}</button>`;
  });

  return renderRuby(withDict);
}

function findTopLevelPipe(str) {
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '{') depth++;
    else if (ch === '}' && depth > 0) depth--;
    else if (ch === '|' && depth === 0) return i;
  }
  return -1;
}

/**
 * Web Speech API 等で読み上げるためのプレーン日本語テキストを生成
 * @param {string} raw
 * @returns {string}
 */
export function stripMarkup(raw) {
  if (!raw) return '';
  let text = String(raw);
  // [[辞書キー|表示]] -> 表示 / [[語句]] -> 語句
  text = text.replace(/\[\[([^\[\]]+)\]\]/g, (_, inner) => {
    const sepIdx = findTopLevelPipe(inner);
    return sepIdx !== -1 ? inner.slice(sepIdx + 1).trim() : inner.trim();
  });
  // {漢字|ふりがな} -> 漢字
  text = text.replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$1');
  return text;
}
