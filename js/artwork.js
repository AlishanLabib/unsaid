/* ==========================================================================
   Animated Artwork Controller (Apple Music HLS motionDetailSquare & Tall)
   Mirrors m8tec/apple-music-animated-artworks & BitChord AppleMusicCanvas
   ========================================================================== */

(function () {
  class ArtworkController {
    constructor(config) {
      this.config = config;
      this.video = document.getElementById('artworkVideo');
      this.poster = document.getElementById('artworkPoster');
      this.miniArt = document.getElementById('miniArtImg');
      this.chip = document.getElementById('motionChip');
      this.chipText = document.getElementById('motionChipText');
      this.posterA = document.getElementById('ambientPosterA');
      this.posterB = document.getElementById('ambientPosterB');
      this.hls = null;
      this.activePosterSlot = 'a';
      this.mode = null;
      this.loadToken = 0;
      this.hasPlayedOnce = false;

      this.poster.hidden = true;
      this.poster.addEventListener('load', () => {
        if (this.poster.getAttribute('src')) this.poster.hidden = false;
      });
      this.poster.addEventListener('error', () => {
        this.poster.hidden = true;
      });

      // Crossfade ambient poster layers smoothly (safe when poster is loaded dynamically)
      const initialPoster = config.squarePoster || config.albumCover || '';
      if (initialPoster) {
        this.poster.src = initialPoster;
        this.posterA.style.backgroundImage = `url('${initialPoster}')`;
        this.posterA.classList.add('is-visible');
      }

      // Handle seamless loop & graceful visibility recovery
      this.video.addEventListener('playing', () => {
        this.hasPlayedOnce = true;
        this.video.classList.add('is-ready');
        this._setChip('Motion', 'is-live');
      });

      this.video.addEventListener('waiting', () => {
        if (this.mode !== 'cover' && !this.hasPlayedOnce) this._setChip('Loading…', '');
      });

      this.video.addEventListener('error', () => {
        // Silent graceful degradation to crisp static poster
        if (this.mode !== 'cover') {
          this.video.classList.remove('is-ready');
          this._setChip('HD Cover', 'is-static');
        }
      });

      // Ensure iOS Safari inline muted autoplay attributes are explicitly set as properties
      this.video.muted = true;
      this.video.defaultMuted = true;
      this.video.loop = true;
      this.video.playsInline = true;
      this.video.setAttribute('playsinline', '');
      this.video.setAttribute('webkit-playsinline', '');
      this.video.setAttribute('muted', '');

      // Keep playing cleanly when tab returns to focus or after first user tap on iPhone
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.mode !== 'cover' && this.video.paused) {
          this.video.play().catch(() => {});
        }
      });

      const unlockPlayback = () => {
        if (this.mode !== 'cover' && this.video.paused) {
          this.video.play().catch(() => {});
        }
      };
      window.addEventListener('pointerdown', unlockPlayback, { once: true, passive: true });
      window.addEventListener('touchstart', unlockPlayback, { once: true, passive: true });
    }

    _setChip(label, cls) {
      if (!this.chip || !this.chipText) return;
      this.chipText.textContent = label;
      this.chip.classList.remove('is-live', 'is-static');
      if (cls) this.chip.classList.add(cls);
    }

    _swapAmbientPoster(src) {
      const next = this.activePosterSlot === 'a' ? this.posterB : this.posterA;
      const prev = this.activePosterSlot === 'a' ? this.posterA : this.posterB;
      next.style.backgroundImage = `url('${src}')`;
      next.classList.add('is-visible');
      prev.classList.remove('is-visible');
      this.activePosterSlot = this.activePosterSlot === 'a' ? 'b' : 'a';
    }

    _destroyHls() {
      if (this.hls) {
        try {
          this.hls.destroy();
        } catch (_) {}
        this.hls = null;
      }
    }

    setMode(mode) {
      if (this.mode === mode) return;
      this.mode = mode;
      const token = ++this.loadToken;
      document.body.dataset.artMode = mode;

      // Update segmented button state
      document.querySelectorAll('[data-art]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.art === mode);
      });

      const hasMotion = Boolean(
        mode === 'tall'
          ? (this.config.tallHlsAvc || this.config.tallHls || this.config.tallMp4)
          : (this.config.squareHlsAvc || this.config.squareHls || this.config.squareMp4)
      );

      if (mode === 'cover' || !hasMotion) {
        this._destroyHls();
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
        this.video.classList.remove('is-ready');
        const staticSrc = this.config.albumCover || this.config.squarePoster || '';
        if (staticSrc) {
          this.poster.src = staticSrc;
          this.poster.hidden = false;
          if (this.miniArt) this.miniArt.src = staticSrc;
          this._swapAmbientPoster(staticSrc);
        } else {
          this.poster.removeAttribute('src');
          this.poster.hidden = true;
        }
        this._setChip('Album Art', 'is-static');
        return;
      }

      const isTall = mode === 'tall';
      const posterSrc = isTall ? this.config.tallPoster : this.config.squarePoster;
      // Use direct single-variant H.264 (avc1) HLS playlist for rock-solid cross-browser decoding
      const hlsAvcUrl = isTall ? this.config.tallHlsAvc : this.config.squareHlsAvc;
      const hlsMasterUrl = isTall ? this.config.tallHls : this.config.squareHls;
      const mp4Url = isTall ? this.config.tallMp4 : this.config.squareMp4;

      this.poster.src = posterSrc;
      if (this.miniArt) this.miniArt.src = this.config.albumCover;
      this._swapAmbientPoster(posterSrc);
      this.video.classList.remove('is-ready');
      this.hasPlayedOnce = false;
      this._setChip('Motion', '');

      this._destroyHls();

      const attemptPlay = () => {
        if (token !== this.loadToken) return;
        this.video.muted = true;
        this.video.loop = true;
        this.video.playsInline = true;
        this.video.play().catch(() => {});
      };

      const tryNativeMp4Fallback = () => {
        if (token !== this.loadToken) return;
        this._destroyHls();
        this.video.src = mp4Url;
        this.video.load();
        this.video.addEventListener('canplay', attemptPlay, { once: true });
      };

      // Prefer hls.js on Chrome/Edge/Android/Firefox; keep buffer lean for fast mobile startup
      if (window.Hls && window.Hls.isSupported()) {
        const isMobile = window.innerWidth <= 960;
        const hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: isMobile ? 8 : 14,
          maxMaxBufferLength: isMobile ? 14 : 24,
          startLevel: isMobile ? 0 : -1,
          capLevelToPlayerSize: true,
        });
        this.hls = hls;

        hls.loadSource(hlsAvcUrl);
        hls.attachMedia(this.video);

        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          if (token !== this.loadToken) return;
          attemptPlay();
        });

        let retriedMaster = false;
        hls.on(window.Hls.Events.ERROR, (_ev, data) => {
          if (token !== this.loadToken) return;
          if (data.fatal) {
            if (!retriedMaster) {
              retriedMaster = true;
              hls.loadSource(hlsMasterUrl);
              hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
                // Filter out HEVC levels on browsers that cannot decode them
                const avcIdx = hls.levels.reduce((best, lvl, i) => {
                  const codec = (lvl.videoCodec || '').toLowerCase();
                  if (codec.startsWith('avc1')) {
                    if (best === -1 || lvl.width > hls.levels[best].width) return i;
                  }
                  return best;
                }, -1);
                if (avcIdx >= 0) hls.currentLevel = avcIdx;
                attemptPlay();
              });
            } else {
              tryNativeMp4Fallback();
            }
          }
        });
      } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari native HLS
        this.video.src = hlsMasterUrl;
        this.video.addEventListener('loadedmetadata', attemptPlay, { once: true });
        this.video.addEventListener('error', tryNativeMp4Fallback, { once: true });
      } else {
        tryNativeMp4Fallback();
      }
    }
  }

  window.ArtworkController = ArtworkController;
})();
