/**
 * 脱線防止 YouTube IFrame Player API コントローラー
 * - host: 'https://www.youtube-nocookie.com'
 * - YT.PlayerState.ENDED 検知（および end 秒到達監視）で即座に全面オーバーレイを表示し、
 *   関連動画サムネイルを一切見せない。
 */

let ytApiPromise = null;

function loadYouTubeApi() {
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevCallback === 'function') prevCallback();
      resolve(window.YT);
    };

    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => reject(new Error('YouTube API の読み込みに失敗しました'));
    document.head.appendChild(script);
  });

  return ytApiPromise;
}

export class YouTubeGuard {
  constructor({ modalEl, titleEl, noteEl, mountEl, overlayEl, onBackToArticle, onToast }) {
    this.modalEl = modalEl;
    this.titleEl = titleEl;
    this.noteEl = noteEl;
    this.mountEl = mountEl;
    this.overlayEl = overlayEl;
    this.onBackToArticle = onBackToArticle;
    this.onToast = onToast;

    this.player = null;
    this.currentVideo = null;
    this.currentArticleId = null;
    this.endPollTimer = null;
  }

  async open(video, articleId) {
    this.currentVideo = video;
    this.currentArticleId = articleId;
    this.titleEl.textContent = video.title || '現場の映像を見る';
    this.noteEl.textContent = video.note || '再生が終わると、関連動画へ飛ばずに自動で記事へ戻るガードがかかります。';
    this.overlayEl.hidden = true;
    this.modalEl.hidden = false;

    this.destroyPlayer();
    this.mountEl.innerHTML = '<div id="yt-player-inner"></div>';

    try {
      const YT = await loadYouTubeApi();
      // 読み込み中にモーダルが閉じられた場合は中断
      if (this.modalEl.hidden) return;

      const start = Number(video.start) || 0;
      const end = Number(video.end) || undefined;

      this.player = new YT.Player('yt-player-inner', {
        host: 'https://www.youtube-nocookie.com',
        videoId: video.videoId,
        width: '100%',
        height: '100%',
        playerVars: {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          autoplay: 1,
          start,
          ...(end ? { end } : {}),
        },
        events: {
          onStateChange: (event) => this.handleStateChange(event),
          onError: () => {
            this.onToast?.('映像を読み込めませんでした。ネットワーク接続を確認してください。');
            this.showGuardOverlay();
          },
        },
      });

      // end 指定がある場合、終了直前での確実なガードも併用
      if (end) {
        this.endPollTimer = setInterval(() => {
          if (!this.player || typeof this.player.getCurrentTime !== 'function') return;
          const now = this.player.getCurrentTime();
          if (now >= end - 0.3) {
            this.triggerCompleteGuard();
          }
        }, 300);
      }
    } catch {
      this.onToast?.('YouTubeプレイヤーの読み込みに失敗しました。オフライン環境では再生できません。');
      this.showGuardOverlay();
    }
  }

  handleStateChange(event) {
    if (window.YT && event.data === window.YT.PlayerState.ENDED) {
      this.triggerCompleteGuard();
    }
  }

  triggerCompleteGuard() {
    this.clearPoll();
    try {
      this.player?.pauseVideo?.();
      this.player?.stopVideo?.();
    } catch {
      // ignore
    }
    this.showGuardOverlay();
  }

  showGuardOverlay() {
    this.overlayEl.hidden = false;
  }

  replay() {
    if (!this.currentVideo) return;
    this.overlayEl.hidden = true;
    const start = Number(this.currentVideo.start) || 0;
    const end = Number(this.currentVideo.end) || undefined;

    if (this.player && typeof this.player.seekTo === 'function') {
      try {
        this.player.seekTo(start, true);
        this.player.playVideo();
        if (end) {
          this.clearPoll();
          this.endPollTimer = setInterval(() => {
            if (!this.player || typeof this.player.getCurrentTime !== 'function') return;
            if (this.player.getCurrentTime() >= end - 0.3) {
              this.triggerCompleteGuard();
            }
          }, 300);
        }
        return;
      } catch {
        // fallback to full reopen
      }
    }
    this.open(this.currentVideo, this.currentArticleId);
  }

  backToArticle() {
    const articleId = this.currentArticleId;
    this.close();
    this.onBackToArticle?.(articleId);
  }

  clearPoll() {
    if (this.endPollTimer) {
      clearInterval(this.endPollTimer);
      this.endPollTimer = null;
    }
  }

  destroyPlayer() {
    this.clearPoll();
    if (this.player) {
      try {
        this.player.destroy();
      } catch {
        // ignore
      }
      this.player = null;
    }
    this.mountEl.innerHTML = '';
  }

  close() {
    this.destroyPlayer();
    this.overlayEl.hidden = true;
    this.modalEl.hidden = true;
  }
}
