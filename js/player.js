/* ==========================================================================
   Fast YouTube Audio Engine (PC, iOS Safari & Android Chrome)
   • Kept mounted in-viewport (opacity: 0.001) — never display:none, which
     causes infinite buffering on mobile Safari & Android Chromium!
   • Synchronous playVideo() inside user tap gesture for instant playback
   • Pre-cues immediately on load so Play starts in milliseconds
   • Phase-locked 60/120fps interpolated clock for silky word sweeps
   • Buffering watchdog prevents endless loading spinner
   ========================================================================== */

(function () {
  class PlaybackEngine {
    constructor(track, callbacks = {}) {
      this.track = track;
      this.durationMs = track.durationMs;
      this.cb = callbacks;

      this.isPlaying = false;
      this.isBuffering = false;
      this.loop = false;
      this.volume = 0.85;
      this.muted = false;

      // Monotonic drift-corrected clock
      this._anchorMediaMs = 0;
      this._anchorPerfMs = performance.now();
      this._lastReportedMs = 0;
      this._lastYtRawSec = -1;
      this._lastYtPollPerf = 0;

      // Primary YouTube video ID + optional backup upload (?yt2=...)
      this.ytVideoIds = [this.track.youtubeId, ...(this.track.youtubeFallbackIds || [])].filter(Boolean);
      this.ytIdIndex = 0;
      this.ytPlayer = null;
      this.ytReady = false;
      this.ytFailed = false;
      this._hasNoVideo = this.ytVideoIds.length === 0;
      this._ytPendingPlay = false;
      this._ytPendingSeekSec = null;
      this._bufferWatchdog = null;
      this._hasUnblocked = false;

      if (this.ytVideoIds.length > 0) {
        this._initYouTube();
      } else {
        this.ytFailed = true;
        this._showBlockedPill('No YouTube link · Search on YouTube');
      }
    }

    _clearWatchdog() {
      if (this._bufferWatchdog) {
        clearTimeout(this._bufferWatchdog);
        this._bufferWatchdog = null;
      }
    }

    _startWatchdog(ms = 4500) {
      this._clearWatchdog();
      this._bufferWatchdog = setTimeout(() => {
        if (this.isBuffering && !this.isPlaying && !this.ytFailed) {
          this.isBuffering = false;
          this._emitState();
          this.cb.onToast?.('Tap Play again to start audio');
        }
      }, ms);
    }

    _showBlockedPill(text) {
      const pill = document.getElementById('ytBlockedPill');
      const label = document.getElementById('ytBlockedText');
      if (label && text) label.textContent = text;
      if (pill) pill.hidden = false;
    }

    _hideBlockedPill() {
      const pill = document.getElementById('ytBlockedPill');
      if (pill) pill.hidden = true;
    }

    _initYouTube() {
      const loadTimeout = setTimeout(() => {
        if (!this.ytReady && !window.YT) {
          this.ytFailed = true;
          this.isBuffering = false;
          this._emitState();
          this._showBlockedPill('YouTube unavailable · Open on YouTube');
        }
      }, 9000);

      const createPlayer = () => {
        clearTimeout(loadTimeout);
        try {
          const initialId = this.ytVideoIds[this.ytIdIndex];
          this.ytPlayer = new window.YT.Player('ytPlayerMount', {
            width: '200',
            height: '112',
            videoId: initialId,
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              fs: 0,
              iv_load_policy: 3,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
              enablejsapi: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: (ev) => {
                this.ytReady = true;
                this.ytFailed = false;
                this._hideBlockedPill();

                try {
                  const iframe = ev.target.getIframe();
                  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                  iframe.setAttribute('allow', 'autoplay; encrypted-media; accelerometer; gyroscope; picture-in-picture');
                  iframe.setAttribute('playsinline', '');
                  iframe.setAttribute('webkit-playsinline', '');
                } catch (_) {}

                this._applyYouTubeVolume();

                if (this._ytPendingSeekSec != null) {
                  this.ytPlayer.seekTo(this._ytPendingSeekSec, true);
                  this._ytPendingSeekSec = null;
                }

                // If user already tapped Play while API was loading, play immediately
                if (this._ytPendingPlay) {
                  this._ytPendingPlay = false;
                  this.ytPlayer.playVideo();
                  this._startWatchdog(5000);
                }
              },
              onStateChange: (ev) => {
                const YT = window.YT.PlayerState;
                if (ev.data === YT.PLAYING) {
                  this._clearWatchdog();
                  this._hasUnblocked = true;
                  this.ytFailed = false;
                  this._hideBlockedPill();
                  this.isPlaying = true;
                  this.isBuffering = false;
                  const t = (this.ytPlayer.getCurrentTime() || 0) * 1000;
                  this._anchorMediaMs = t;
                  this._anchorPerfMs = performance.now();
                  this._lastYtRawSec = t / 1000;
                  this._emitState();
                } else if (ev.data === YT.PAUSED) {
                  this._clearWatchdog();
                  this.isPlaying = false;
                  this.isBuffering = false;
                  this._anchorMediaMs = (this.ytPlayer.getCurrentTime() || 0) * 1000;
                  this._emitState();
                } else if (ev.data === YT.BUFFERING) {
                  this.isBuffering = true;
                  this._emitState();
                  this._startWatchdog(5500);
                } else if (ev.data === YT.ENDED) {
                  this._clearWatchdog();
                  if (this.loop) {
                    this.ytPlayer.seekTo(0, true);
                    this.ytPlayer.playVideo();
                    this._anchorMediaMs = 0;
                    this._anchorPerfMs = performance.now();
                  } else {
                    this.isPlaying = false;
                    this.isBuffering = false;
                    this._anchorMediaMs = this.durationMs;
                    this._emitState();
                  }
                }
              },
              onError: (ev) => {
                this._clearWatchdog();
                if (this.ytIdIndex + 1 < this.ytVideoIds.length) {
                  this.ytIdIndex += 1;
                  const nextId = this.ytVideoIds[this.ytIdIndex];
                  try {
                    if (this._ytPendingPlay || this.isPlaying || this.isBuffering) {
                      this.ytPlayer.loadVideoById({ videoId: nextId, startSeconds: this._anchorMediaMs / 1000 });
                    } else {
                      this.ytPlayer.cueVideoById({ videoId: nextId, startSeconds: this._anchorMediaMs / 1000 });
                    }
                    return;
                  } catch (_) {}
                }

                this.ytFailed = true;
                this.isPlaying = false;
                this.isBuffering = false;
                this._emitState();
                this._showBlockedPill('Embed blocked · Open on YouTube');
                this.cb.onToast?.('YouTube blocked embedding this upload — try another video or Open on YouTube');
              },
            },
          });
        } catch (_) {
          this.ytFailed = true;
          this.isBuffering = false;
          this._emitState();
          this._showBlockedPill('Audio unavailable · Open on YouTube');
        }
      };

      if (window.YT && window.YT.Player) {
        createPlayer();
      } else {
        window.onYouTubeIframeAPIReady = createPlayer;
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        script.onerror = () => {
          clearTimeout(loadTimeout);
          this.ytFailed = true;
          this.isBuffering = false;
          this._emitState();
          this._showBlockedPill('YouTube offline · Open on YouTube');
        };
        document.head.appendChild(script);
      }
    }

    _applyYouTubeVolume() {
      if (!this.ytReady || !this.ytPlayer) return;
      try {
        if (this.muted || this.volume <= 0) {
          this.ytPlayer.mute();
        } else {
          this.ytPlayer.unMute();
          this.ytPlayer.setVolume(Math.round(this.volume * 100));
        }
      } catch (_) {}
    }

    _emitState() {
      document.body.classList.toggle('is-playing', this.isPlaying);
      document.body.classList.toggle('is-buffering', this.isBuffering);
      this.cb.onStateChange?.({
        playing: this.isPlaying,
        buffering: this.isBuffering,
      });
    }

    getDurationMs() {
      return this.durationMs;
    }

    getBufferedRatio() {
      if (this.ytReady && this.ytPlayer?.getVideoLoadedFraction) {
        return Math.max(0, Math.min(1, this.ytPlayer.getVideoLoadedFraction() || 0));
      }
      return 0;
    }

    getAudioEnergy() {
      if (!this.isPlaying) return 0;
      const t = this.getCurrentTimeMs() / 1000;
      return (0.5 + 0.5 * Math.sin(t * 2.2) * Math.cos(t * 0.7)) * 0.32;
    }

    getCurrentTimeMs() {
      if (!this.isPlaying) return Math.max(0, Math.min(this.durationMs, this._anchorMediaMs));
      const now = performance.now();
      if (this.ytReady && this.ytPlayer?.getCurrentTime && now - this._lastYtPollPerf > 120) {
        this._lastYtPollPerf = now;
        const rawSec = this.ytPlayer.getCurrentTime() || 0;
        const rawMs = rawSec * 1000;
        const predMs = this._anchorMediaMs + (now - this._anchorPerfMs);
        if (Math.abs(rawSec - this._lastYtRawSec) > 0.001) {
          this._lastYtRawSec = rawSec;
          const drift = rawMs - predMs;
          if (Math.abs(drift) > 260) {
            this._anchorMediaMs = rawMs;
            this._anchorPerfMs = now;
          } else {
            this._anchorMediaMs = predMs + drift * 0.32;
            this._anchorPerfMs = now;
          }
        }
      }
      const t = this._anchorMediaMs + (now - this._anchorPerfMs);
      this._lastReportedMs = Math.max(0, Math.min(this.durationMs, t));
      return this._lastReportedMs;
    }

    play() {
      if (this.ytFailed) {
        this.cb.onToast?.(
          this._hasNoVideo
            ? 'No YouTube link set — tap Search on YouTube'
            : 'Embed blocked — try another YT link or Open on YouTube'
        );
        return;
      }
      if (!this.ytReady) {
        this._ytPendingPlay = true;
        this.isBuffering = true;
        this._emitState();
        this._startWatchdog(7000);
        return;
      }

      // Invoke directly in user gesture call stack for iOS Safari & Android Chrome!
      this.isBuffering = true;
      this._emitState();
      this._startWatchdog(5500);

      try {
        if (!this.muted && this.volume > 0) this.ytPlayer.unMute();
        if (this._anchorMediaMs >= this.durationMs - 400) {
          this.ytPlayer.seekTo(0, true);
          this._anchorMediaMs = 0;
          this._anchorPerfMs = performance.now();
        }
        this.ytPlayer.playVideo();
      } catch (_) {
        this._clearWatchdog();
        this.isBuffering = false;
        this._emitState();
      }
    }

    pause() {
      this._clearWatchdog();
      this._ytPendingPlay = false;
      if (this.ytReady && this.ytPlayer) {
        try {
          this.ytPlayer.pauseVideo();
        } catch (_) {}
      } else {
        this.isPlaying = false;
        this.isBuffering = false;
        this._emitState();
      }
    }

    togglePlay() {
      if (this.isPlaying) this.pause();
      else this.play();
    }

    seek(ms) {
      const clamped = Math.max(0, Math.min(this.durationMs, ms));
      this._anchorMediaMs = clamped;
      this._anchorPerfMs = performance.now();
      this._lastYtRawSec = clamped / 1000;

      if (this.ytReady && this.ytPlayer) {
        try {
          this.ytPlayer.seekTo(clamped / 1000, true);
        } catch (_) {}
      } else {
        this._ytPendingSeekSec = clamped / 1000;
      }
      this.cb.onSeek?.(clamped);
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, val));
      if (this.volume > 0) this.muted = false;
      this._applyYouTubeVolume();
    }

    toggleMute() {
      this.muted = !this.muted;
      this._applyYouTubeVolume();
      return this.muted;
    }

    toggleLoop() {
      this.loop = !this.loop;
      return this.loop;
    }
  }

  window.PlaybackEngine = PlaybackEngine;
})();
