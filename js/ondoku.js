import { stripMarkup } from './markup.js';

/**
 * 音読タイマー & Web Speech API 読み上げコントローラー
 */
export class OndokuController {
  constructor({ onRecordTime, onToast, onSpeechStateChange }) {
    this.onRecordTime = onRecordTime;
    this.onToast = onToast;
    this.onSpeechStateChange = onSpeechStateChange;

    this.activeTimer = null; // { articleId, startTime, intervalId }
    this.speechRate = 0.85; // デフォルトは聞き取りやすいゆっくりめ (0.8x / 1.0x)
    this.speakingArticleId = null;
  }

  formatTime(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds));
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  isTimerRunning(articleId) {
    return this.activeTimer?.articleId === articleId;
  }

  toggleTimer(articleId, onTick) {
    if (this.activeTimer && this.activeTimer.articleId === articleId) {
      // 停止して記録
      const elapsedSec = Math.max(1, Math.round((Date.now() - this.activeTimer.startTime) / 1000));
      clearInterval(this.activeTimer.intervalId);
      this.activeTimer = null;
      this.onRecordTime?.(articleId, elapsedSec);
      return { running: false, elapsedSec };
    }

    // 他の記事で計測中なら止める
    if (this.activeTimer) {
      clearInterval(this.activeTimer.intervalId);
      this.activeTimer = null;
    }

    const startTime = Date.now();
    const intervalId = setInterval(() => {
      const sec = Math.floor((Date.now() - startTime) / 1000);
      onTick?.(this.formatTime(sec));
    }, 250);

    this.activeTimer = { articleId, startTime, intervalId };
    onTick?.('00:00');
    return { running: true, elapsedSec: 0 };
  }

  stopAnyTimer() {
    if (this.activeTimer) {
      clearInterval(this.activeTimer.intervalId);
      this.activeTimer = null;
    }
  }

  getRateLabel() {
    return this.speechRate < 0.95 ? 'ゆっくり (0.8x)' : 'ふつう (1.0x)';
  }

  toggleRate() {
    this.speechRate = this.speechRate < 0.95 ? 1.0 : 0.8;
    return this.getRateLabel();
  }

  stopSpeech() {
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.speakingArticleId = null;
    this.onSpeechStateChange?.(null);
  }

  toggleSpeech(article) {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      this.onToast?.('このブラウザはお手本読み上げに対応していません。自分の声で音読してみよう！');
      return;
    }

    if (this.speakingArticleId === article.id) {
      this.stopSpeech();
      return;
    }

    this.stopSpeech();

    const fullText = [
      stripMarkup(article.headline),
      stripMarkup(article.lead),
      ...article.paragraphs.map((p) => stripMarkup(p)),
    ].join('。 ');

    try {
      const utterance = new SpeechSynthesisUtterance(fullText);
      utterance.lang = 'ja-JP';
      utterance.rate = this.speechRate;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices?.() || [];
      const jaVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja'));
      if (jaVoice) utterance.voice = jaVoice;

      utterance.onend = () => {
        this.speakingArticleId = null;
        this.onSpeechStateChange?.(null);
      };
      utterance.onerror = () => {
        this.speakingArticleId = null;
        this.onSpeechStateChange?.(null);
        this.onToast?.('読み上げを再生できませんでした。端末の音量やブラウザ設定を確認してください。');
      };

      this.speakingArticleId = article.id;
      this.onSpeechStateChange?.(article.id);
      window.speechSynthesis.speak(utterance);
    } catch {
      this.speakingArticleId = null;
      this.onSpeechStateChange?.(null);
      this.onToast?.('読み上げの開始に失敗しました。');
    }
  }
}
