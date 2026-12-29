/* ==========================================================================
   GPU-Composited Word-by-Word Bilingual Lyrics Engine
   • Pure transform: translate3d() vertical glide (zero scrollTop repaint lag)
   • Identical silky exponential spring physics on 60Hz / 120Hz ProMotion / 144Hz
   • Full English word-by-word sweep + held-word GrowingWord letter bloom
   • Smaller original Spanish word-by-word sweep right underneath every line
   • Smooth wheel + iPhone touch dragging with momentum & rubber-band clamping
   ========================================================================== */

(function () {
  const GROW = {
    minHeldMs: 680,
    maxChars: 11,
    stagger: 0.085,
    span: 1.45,
    phaseIn: 0.25,
    phaseHold: 0.30,
    phaseOut: 0.78,
    rampMinMs: 400,
    rampMaxMs: 2200,
    baseShort: 0.052,
    baseLong: 0.038,
    scaleRange: 0.07,
    bloomFloor: 0.36,
    bloomRange: 0.52,
  };

  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const clamp01 = (x) => clamp(x, 0, 1);
  const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
  const easeInOutSine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);

  class LyricsEngine {
    constructor(data, callbacks = {}) {
      this.data = data;
      this.lines = data.lines;
      this.cb = callbacks;

      this.scroller = document.getElementById('lyricsScroller');
      this.list = document.getElementById('lyricsList');
      this.btnReturnLive = document.getElementById('btnReturnLive');

      this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.activeIndex = -1;
      this.activeIndices = [];
      this.lastFocusIndex = 0;
      this.lastTimeMs = 0;
      this.lastSinger = 'v1000';

      // GPU-composited scroll state (driven inside update() every rAF frame!)
      this.scrollY = 0;
      this.targetY = 0;
      this.velocityY = 0;
      this.maxScrollY = 0;
      this.isBrowsing = false;
      this.isTouching = false;
      this._lastTouchY = 0;
      this._lastTouchTime = 0;
      this._browseTimer = null;
      this._lastFrameTs = performance.now();
      this._needsInstantSnap = true;

      // Compiled DOM refs for zero-allocation 60/120fps sweeps
      this.lineNodes = [];
      this.sectionNodes = [];
      this.interludes = [];

      this._buildDOM();
      this._measureBounds();
      this._bindEvents();
    }

    _createInterlude(startMs, endMs, singer) {
      const el = document.createElement('div');
      el.className = 'interlude';
      el.dataset.singer = singer || 'v1000';
      el.setAttribute('aria-hidden', 'true');
      const dots = [];
      for (let i = 0; i < 3; i++) {
        const d = document.createElement('span');
        d.className = 'interlude__dot';
        el.appendChild(d);
        dots.push(d);
      }
      return { el, dots, startMs, endMs, active: false };
    }

    setLines(newLines, sourceMeta = null) {
      this.lines = Array.isArray(newLines) ? newLines : [];
      this.sourceMeta = sourceMeta || null;
      this.data.lines = this.lines;
      this.activeIndex = -1;
      this.activeIndices = [];
      this.lastFocusIndex = 0;
      this._needsInstantSnap = true;
      this.lineNodes = [];
      this.sectionNodes = [];
      this.interludes = [];
      this._buildDOM();
      this._measureBounds();
      this.update(this.lastTimeMs || 0);
    }

    showError(message) {
      this.list.innerHTML = `<div class="lyrics-loading"><span>${message}</span></div>`;
    }

    _buildDOM() {
      this.list.innerHTML = '';

      if (!this.lines.length) {
        this.list.innerHTML = '<div class="lyrics-loading"><span class="lyrics-loading__spinner" aria-hidden="true"></span><span>Fetching live lyrics…</span></div>';
        return;
      }

      const intro = this._createInterlude(0, this.lines[0].start, 'v1');
      this.list.appendChild(intro.el);
      this.interludes.push(intro);

      let prevSection = null;

      this.lines.forEach((line, idx) => {
        if (idx > 0) {
          const prev = this.lines[idx - 1];
          const gap = line.start - prev.end;
          if (gap >= 2600) {
            const inter = this._createInterlude(prev.end + 150, line.start, line.singer);
            this.list.appendChild(inter.el);
            this.interludes.push(inter);
          }
        }

        if (line.section !== prevSection && !line.isVocalise) {
          prevSection = line.section;
          const marker = document.createElement('div');
          marker.className = 'section-marker';
          marker.dataset.singer = line.singer;
          marker.textContent = `${line.section} · ${line.singerName}`;
          this.list.appendChild(marker);
          this.sectionNodes.push({ el: marker, start: line.start });
        }

        const lineEl = document.createElement('div');
        lineEl.className = 'lyric-line' + (line.isVocalise ? ' is-vocalise' : '');
        lineEl.dataset.index = String(idx);
        lineEl.dataset.singer = line.singer;
        lineEl.setAttribute('role', 'button');
        lineEl.setAttribute('tabindex', '0');
        lineEl.setAttribute('aria-label', `${line.text} — click to jump`);

        // 1. Primary English word-by-word row
        const wordsWrap = document.createElement('div');
        wordsWrap.className = 'lyric-line__words';
        const wordRefs = [];

        line.words.forEach((w) => {
          const dur = Math.max(40, w.end - w.start);
          const cleanLen = w.text.replace(/[^a-zA-Z0-9]/g, '').length;
          const isHeld = !this.reduceMotion && dur >= GROW.minHeldMs && cleanLen >= 2 && cleanLen <= GROW.maxChars;

          const wordEl = document.createElement('span');
          wordEl.className = 'word' + (isHeld ? ' is-held' : '');

          const glowEl = document.createElement('span');
          glowEl.className = 'word__glow';
          glowEl.setAttribute('aria-hidden', 'true');

          const litEl = document.createElement('span');
          litEl.className = 'word__lit';

          let charEls = null;
          let glowCharEls = null;

          if (isHeld) {
            charEls = [];
            glowCharEls = [];
            Array.from(w.text).forEach((ch) => {
              const lc = document.createElement('span');
              lc.className = 'char';
              lc.textContent = ch;
              litEl.appendChild(lc);
              charEls.push(lc);

              const gc = document.createElement('span');
              gc.className = 'char';
              gc.textContent = ch;
              glowEl.appendChild(gc);
              glowCharEls.push(gc);
            });
          } else {
            glowEl.textContent = w.text;
            litEl.textContent = w.text;
          }

          wordEl.appendChild(glowEl);
          wordEl.appendChild(litEl);

          wordEl.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.cb.onSeekMs?.(w.start, { autoPlay: true });
            this.resumeFollow();
          });

          let growMeta = null;
          if (isHeld) {
            const ramp = clamp01((dur - GROW.rampMinMs) / (GROW.rampMaxMs - GROW.rampMinMs));
            const earned = ramp * ramp * 0.8 + ramp * 0.2;
            const base = cleanLen <= 3 ? GROW.baseShort : GROW.baseLong;
            growMeta = {
              dur,
              n: charEls.length,
              peakScale: base + GROW.scaleRange * earned,
              peakLift: 2.2 + 3.0 * earned,
              peakBloom: GROW.bloomFloor + GROW.bloomRange * earned,
            };
          }

          wordsWrap.appendChild(wordEl);
          wordRefs.push({
            el: wordEl,
            start: w.start,
            end: w.end,
            dur,
            isHeld,
            charEls,
            glowCharEls,
            growMeta,
            lastP: -1,
            dirty: false,
          });
        });

        lineEl.appendChild(wordsWrap);

        // 2. Simultaneous background / dual vocal row (Apple Music x-bg, e.g. ad-libs / counter-vocals)
        const bgRefs = [];
        if (Array.isArray(line.bgWords) && line.bgWords.length > 0) {
          const bgWrap = document.createElement('div');
          bgWrap.className = 'lyric-line__bg';
          line.bgWords.forEach((bw) => {
            const span = document.createElement('span');
            span.className = 'word-bg';
            span.textContent = bw.text;
            span.addEventListener('click', (ev) => {
              ev.stopPropagation();
              this.cb.onSeekMs?.(bw.start, { autoPlay: true });
              this.resumeFollow();
            });
            bgWrap.appendChild(span);
            bgRefs.push({
              el: span,
              start: bw.start,
              end: bw.end,
              dur: Math.max(40, bw.end - bw.start),
              lastP: -1,
            });
          });
          lineEl.appendChild(bgWrap);
        }

        // 3. Secondary smaller original-language word-by-word row (when translated)
        const esRefs = [];
        if (Array.isArray(line.esWords) && line.esWords.length > 0 && !line.isVocalise) {
          const esWrap = document.createElement('div');
          esWrap.className = 'lyric-line__es';
          line.esWords.forEach((ew) => {
            const span = document.createElement('span');
            span.className = 'word-es';
            span.textContent = ew.text;
            span.addEventListener('click', (ev) => {
              ev.stopPropagation();
              this.cb.onSeekMs?.(ew.start, { autoPlay: true });
              this.resumeFollow();
            });
            esWrap.appendChild(span);
            esRefs.push({
              el: span,
              start: ew.start,
              end: ew.end,
              dur: Math.max(40, ew.end - ew.start),
              lastP: -1,
            });
          });
          lineEl.appendChild(esWrap);
        }

        // Hover Share button
        const shareBtn = document.createElement('button');
        shareBtn.type = 'button';
        shareBtn.className = 'line-action-btn';
        shareBtn.title = 'Share this lyric card';
        shareBtn.setAttribute('aria-label', `Share "${line.text}"`);
        shareBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
        shareBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.cb.onShareLine?.(line);
        });

        lineEl.addEventListener('click', () => {
          this.cb.onSeekMs?.(line.start, { autoPlay: true });
          this.resumeFollow();
        });

        lineEl.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            this.cb.onSeekMs?.(line.start, { autoPlay: true });
            this.resumeFollow();
          }
        });

        lineEl.appendChild(shareBtn);
        this.list.appendChild(lineEl);

        this.lineNodes.push({
          el: lineEl,
          line,
          words: wordRefs,
          bgWords: bgRefs,
          esWords: esRefs,
          wasActive: false,
        });
      });

      // Subtle source attribution footer right after the last lyric line
      if (this.sourceMeta && this.sourceMeta.source) {
        const footer = document.createElement('div');
        footer.className = 'lyrics-source-footer';

        const metaParts = [this.sourceMeta.timingTag, (this.sourceMeta.transTag || '').replace(/^\s*\+\s*/, '').trim()].filter(Boolean);
        const byLine = document.createElement('p');
        byLine.className = 'lyrics-source-footer__main';
        const prefix = document.createElement('span');
        prefix.textContent = 'Lyrics provided by ';
        byLine.appendChild(prefix);

        if (this.sourceMeta.sourceUrl && /^https?:\/\//i.test(this.sourceMeta.sourceUrl)) {
          const link = document.createElement('a');
          link.href = this.sourceMeta.sourceUrl;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.className = 'lyrics-source-footer__link';
          link.textContent = this.sourceMeta.source;
          byLine.appendChild(link);
        } else {
          const name = document.createElement('strong');
          name.textContent = this.sourceMeta.source;
          byLine.appendChild(name);
        }
        footer.appendChild(byLine);

        if (metaParts.length) {
          const sub = document.createElement('p');
          sub.className = 'lyrics-source-footer__meta';
          sub.textContent = metaParts.join(' · ');
          footer.appendChild(sub);
        }

        if (Array.isArray(this.sourceMeta.songwriters) && this.sourceMeta.songwriters.length) {
          const sw = document.createElement('p');
          sw.className = 'lyrics-source-footer__writers';
          sw.textContent = `Written by ${this.sourceMeta.songwriters.join(', ')}`;
          footer.appendChild(sw);
        }

        this.list.appendChild(footer);
      }
    }

    _measureBounds() {
      const viewH = this.scroller.clientHeight || window.innerHeight;
      const listH = this.list.scrollHeight || 0;
      this.maxScrollY = Math.max(0, listH - viewH * 0.52);
    }

    _computeTargetYForEl(targetEl) {
      if (!targetEl) return 0;
      const viewH = this.scroller.clientHeight || window.innerHeight;
      const isMobile = window.innerWidth <= 960;
      const anchorRatio = isMobile ? 0.44 : 0.39;
      const y = targetEl.offsetTop - viewH * anchorRatio + targetEl.offsetHeight * 0.5;
      return clamp(y, 0, Math.max(this.maxScrollY, y));
    }

    _updateTargetForCurrentState(instant = false) {
      if (!this.lines.length) return;
      let targetEl = null;
      if (this.activeIndex >= 0) {
        targetEl = this.lineNodes[this.activeIndex].el;
      } else {
        const activeInter = this.interludes.find((it) => it.active);
        if (activeInter) {
          targetEl = activeInter.el;
        } else if (this.lastTimeMs < this.lines[0].start) {
          // Before the very first lyric starts
          targetEl = this.interludes[0]?.el || this.lineNodes[0]?.el;
        } else if (this.lastTimeMs >= this.lines[this.lines.length - 1].end) {
          // After the final outro lyric: stay gracefully on the final line
          targetEl = this.lineNodes[this.lineNodes.length - 1]?.el;
        } else {
          // Inside any short breath/gap between lines: stay right on the current/upcoming position (NEVER jump to line 1!)
          const clampedIdx = clamp(this.lastFocusIndex, 0, this.lineNodes.length - 1);
          targetEl = this.lineNodes[clampedIdx]?.el;
        }
      }
      this._measureBounds();
      this.targetY = this._computeTargetYForEl(targetEl);
      if (instant || this.reduceMotion) {
        this.scrollY = this.targetY;
        this.velocityY = 0;
        this._applyListTransform();
      }
    }

    _applyListTransform() {
      this.list.style.transform = `translate3d(0, ${(-this.scrollY).toFixed(2)}px, 0)`;
    }

    _enterBrowse() {
      this.isBrowsing = true;
      this.scroller.classList.add('is-browsing');
      this.btnReturnLive.classList.add('is-visible');
      clearTimeout(this._browseTimer);
      this._browseTimer = setTimeout(() => this.resumeFollow(), 5200);
    }

    _bindEvents() {
      // Desktop wheel smooth scroll
      this.scroller.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        this._enterBrowse();
        this._measureBounds();
        this.targetY = clamp(this.targetY + ev.deltaY * 1.05, 0, this.maxScrollY);
      }, { passive: false });

      // iPhone / touch drag with velocity momentum
      this.scroller.addEventListener('touchstart', (ev) => {
        if (ev.touches.length !== 1) return;
        this.isTouching = true;
        this._lastTouchY = ev.touches[0].clientY;
        this._lastTouchTime = performance.now();
        this.velocityY = 0;
      }, { passive: true });

      this.scroller.addEventListener('touchmove', (ev) => {
        if (!this.isTouching || ev.touches.length !== 1) return;
        const y = ev.touches[0].clientY;
        const now = performance.now();
        const dy = this._lastTouchY - y;
        const dt = Math.max(8, now - this._lastTouchTime);
        this._lastTouchY = y;
        this._lastTouchTime = now;

        if (Math.abs(dy) > 1.5) this._enterBrowse();
        this._measureBounds();
        this.targetY = clamp(this.targetY + dy * 1.12, 0, this.maxScrollY);
        this.scrollY = clamp(this.scrollY + dy * 1.12, -28, this.maxScrollY + 28);
        this.velocityY = (dy / dt) * 16;
        this._applyListTransform();
      }, { passive: true });

      const endTouch = () => {
        if (!this.isTouching) return;
        this.isTouching = false;
        if (this.isBrowsing) {
          this.targetY = clamp(this.targetY + this.velocityY * 14, 0, this.maxScrollY);
          this.velocityY = 0;
        }
      };
      this.scroller.addEventListener('touchend', endTouch, { passive: true });
      this.scroller.addEventListener('touchcancel', endTouch, { passive: true });

      this.btnReturnLive.addEventListener('click', () => this.resumeFollow());

      window.addEventListener('resize', () => {
        this._measureBounds();
        if (!this.isBrowsing) this._updateTargetForCurrentState(false);
      });
    }

    resumeFollow() {
      clearTimeout(this._browseTimer);
      this.isBrowsing = false;
      this.isTouching = false;
      this.scroller.classList.remove('is-browsing');
      this.btnReturnLive.classList.remove('is-visible');
      this._updateTargetForCurrentState(false);
    }

    _resetWord(w) {
      if (!w.dirty && w.lastP <= 0) return;
      w.dirty = false;
      w.lastP = -1;
      w.el.style.setProperty('--p', '0');
      w.el.style.setProperty('--rise', '0');
      w.el.style.setProperty('--glow', '0');
      if (w.charEls) {
        for (let i = 0; i < w.charEls.length; i++) {
          w.charEls[i].style.transform = '';
          w.charEls[i].style.setProperty('--cp', '0');
          w.glowCharEls[i].style.transform = '';
        }
      }
    }

    _completeWord(w) {
      if (w.lastP === 1 && !w.dirty) return;
      w.lastP = 1;
      w.dirty = false;
      w.el.style.setProperty('--p', '1');
      w.el.style.setProperty('--rise', '0.16');
      w.el.style.setProperty('--glow', '0.1');
      if (w.charEls) {
        for (let i = 0; i < w.charEls.length; i++) {
          w.charEls[i].style.transform = '';
          w.charEls[i].style.setProperty('--cp', '1');
          w.glowCharEls[i].style.transform = '';
        }
      }
    }

    _setEsWord(ew, p) {
      if (Math.abs(ew.lastP - p) < 0.002 && (p === 0 || p === 1)) return;
      if (ew.lastP === p) return;
      ew.lastP = p;
      ew.el.style.setProperty('--p', p.toFixed(4));
    }

    update(timeMs) {
      this.lastTimeMs = timeMs;
      if (!this.lines.length) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTs) / 1000));
      this._lastFrameTs = now;

      // 1. Update instrumental breathing interludes
      let anyInterludeChanged = false;
      for (const inter of this.interludes) {
        const inside = timeMs >= inter.startMs && timeMs < inter.endMs;
        if (inside !== inter.active) {
          inter.active = inside;
          inter.el.classList.toggle('is-active', inside);
          anyInterludeChanged = true;
        }
        if (inside) {
          const progress = clamp01((timeMs - inter.startMs) / Math.max(1, inter.endMs - inter.startMs));
          const breathe = 0.5 + 0.5 * Math.sin(timeMs / 460);
          inter.dots.forEach((dot, i) => {
            const seg = clamp01(progress * 3 - i);
            const alpha = 0.25 + seg * 0.72;
            const scale = 0.84 + seg * 0.28 + (seg > 0 && seg < 1 ? breathe * 0.16 : 0);
            dot.style.opacity = alpha.toFixed(3);
            dot.style.transform = `scale(${scale.toFixed(3)})`;
            dot.style.background = seg > 0.15 ? 'var(--mood-primary)' : 'rgba(255,255,255,0.28)';
            dot.style.boxShadow = seg > 0.25 ? `0 0 ${(10 + seg * 8).toFixed(0)}px var(--mood-glow)` : 'none';
          });
        }
      }

      // 2. Find ALL currently active lines (supports simultaneous overlapping duet / dual vocals!)
      const activeIdxs = [];
      for (let i = 0; i < this.lines.length; i++) {
        const ln = this.lines[i];
        const nextStart = i + 1 < this.lines.length ? this.lines[i + 1].start : this.data.track.durationMs;
        // Allow genuine time overlaps to stay active together; otherwise hold briefly through breaths
        const overlapsNext = nextStart < ln.end - 60;
        const holdEnd = overlapsNext
          ? ln.end + 260
          : Math.min(ln.end + 420, Math.max(ln.end + 120, nextStart - 40));
        if (timeMs >= ln.start - 90 && timeMs < holdEnd) {
          activeIdxs.push(i);
        }
      }
      const primaryIdx = activeIdxs.length ? activeIdxs[activeIdxs.length - 1] : -1;
      const activeKey = activeIdxs.join(',');
      const prevKey = (this.activeIndices || []).join(',');

      // 3. Apply optical depth classes & update smooth scroll target when active set changes
      if (activeKey !== prevKey || anyInterludeChanged || this._needsInstantSnap) {
        const changedLine = primaryIdx !== this.activeIndex;
        const snap = this._needsInstantSnap;
        this._needsInstantSnap = false;
        this.activeIndices = activeIdxs;
        this.activeIndex = primaryIdx;
        const activeSet = new Set(activeIdxs);

        let focusRef = primaryIdx;
        if (focusRef < 0) {
          focusRef = this.lines.findIndex((l) => l.start > timeMs);
          if (focusRef < 0) focusRef = this.lines.length - 1;
        }
        this.lastFocusIndex = focusRef;

        for (let i = 0; i < this.lineNodes.length; i++) {
          const node = this.lineNodes[i];
          const isActive = activeSet.has(i);
          const isPast = timeMs >= node.line.end + 360 && !isActive;
          const dist = Math.abs(i - focusRef);

          node.el.classList.toggle('is-active', isActive);
          node.el.classList.toggle('is-past', isPast);
          node.el.classList.toggle('is-dist-1', !isActive && dist === 1);
          node.el.classList.toggle('is-dist-2', !isActive && dist === 2);
          node.el.classList.toggle('is-dist-3', !isActive && dist >= 3);

          if (!isActive && node.wasActive) {
            node.words.forEach((w) => (isPast ? this._completeWord(w) : this._resetWord(w)));
            node.bgWords.forEach((bw) => this._setEsWord(bw, isPast ? 1 : 0));
            node.esWords.forEach((ew) => this._setEsWord(ew, isPast ? 1 : 0));
          }
          node.wasActive = isActive;
        }

        for (let s = 0; s < this.sectionNodes.length; s++) {
          const sec = this.sectionNodes[s];
          const nextStart = s + 1 < this.sectionNodes.length ? this.sectionNodes[s + 1].start : Infinity;
          sec.el.classList.toggle('is-active', timeMs >= sec.start - 100 && timeMs < nextStart);
        }

        const singer = primaryIdx >= 0 ? this.lines[primaryIdx].singer : (this.lines[focusRef]?.singer || 'v1000');
        const singerName = primaryIdx >= 0 ? this.lines[primaryIdx].singerName : 'Instrumental';
        if (changedLine || singer !== this.lastSinger) {
          this.lastSinger = singer;
          this.cb.onActiveChange?.({
            line: primaryIdx >= 0 ? this.lines[primaryIdx] : null,
            index: primaryIdx,
            singer,
            singerName,
          });
        }

        if (!this.isBrowsing) {
          this._updateTargetForCurrentState(snap);
        }
      }

      // 4. Unified silky GPU translate3d glide every frame (zero scrollTop jank!)
      if (!this.isTouching) {
        const diff = this.targetY - this.scrollY;
        if (Math.abs(diff) > 0.08) {
          const speed = this.isBrowsing ? 12.0 : 5.6;
          const factor = this.reduceMotion ? 1 : (1 - Math.exp(-dt * speed));
          this.scrollY += diff * factor;
          this._applyListTransform();
        } else if (diff !== 0) {
          this.scrollY = this.targetY;
          this._applyListTransform();
        }
      }

      // 5. Update EVERY active line's main, background (x-bg), and original-language word sweeps simultaneously
      for (let ai = 0; ai < activeIdxs.length; ai++) {
        const node = this.lineNodes[activeIdxs[ai]];

        // Primary words
        for (let wi = 0; wi < node.words.length; wi++) {
          const w = node.words[wi];
          if (timeMs < w.start) {
            if (w.lastP !== 0) {
              w.lastP = 0;
              w.dirty = false;
              w.el.style.setProperty('--p', '0');
              w.el.style.setProperty('--rise', '0');
              w.el.style.setProperty('--glow', '0');
              if (w.charEls) {
                for (let c = 0; c < w.charEls.length; c++) {
                  w.charEls[c].style.transform = '';
                  w.charEls[c].style.setProperty('--cp', '0');
                  w.glowCharEls[c].style.transform = '';
                }
              }
            }
            continue;
          }

          const p = clamp01((timeMs - w.start) / w.dur);

          if (w.isHeld && w.growMeta) {
            const gm = w.growMeta;
            const totalWaveMs = gm.dur * GROW.span;
            const elapsed = timeMs - w.start;

            if (elapsed > totalWaveMs + 120) {
              this._completeWord(w);
              continue;
            }

            w.dirty = true;
            w.lastP = p;
            w.el.style.setProperty('--p', p.toFixed(4));

            const wordEnv = p < 0.3 ? easeOutCubic(p / 0.3) : 1 - clamp01((elapsed - gm.dur) / (gm.dur * 0.55)) * 0.82;
            const glowAmt = clamp01(wordEnv * gm.peakBloom);
            w.el.style.setProperty('--rise', (wordEnv * 0.88).toFixed(3));
            w.el.style.setProperty('--glow', glowAmt.toFixed(3));

            for (let c = 0; c < gm.n; c++) {
              const cp = clamp01(p * gm.n - c);
              w.charEls[c].style.setProperty('--cp', cp.toFixed(4));

              const charStart = c * gm.dur * GROW.stagger;
              const localU = clamp01((elapsed - charStart) / gm.dur);
              let wave = 0;
              if (localU > 0 && localU < 1) {
                if (localU < GROW.phaseIn) wave = easeOutCubic(localU / GROW.phaseIn);
                else if (localU < GROW.phaseHold) wave = 1;
                else if (localU < GROW.phaseOut) wave = 1 - easeInOutSine((localU - GROW.phaseHold) / (GROW.phaseOut - GROW.phaseHold));
              }
              const taper = 1 - (c / Math.max(1, gm.n)) * 0.28;
              const scale = 1 + wave * gm.peakScale * taper;
              const lift = -wave * gm.peakLift * taper;
              const tf = `translate3d(0, ${lift.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
              w.charEls[c].style.transform = tf;
              w.glowCharEls[c].style.transform = tf;
            }
          } else {
            if (p >= 1) {
              this._completeWord(w);
            } else {
              w.dirty = true;
              w.lastP = p;
              const easedP = easeInOutSine(p);
              const rise = Math.sin(p * Math.PI);
              w.el.style.setProperty('--p', (p * 0.65 + easedP * 0.35).toFixed(4));
              w.el.style.setProperty('--rise', (rise * 0.85).toFixed(3));
              w.el.style.setProperty('--glow', (rise * 0.46).toFixed(3));
            }
          }
        }

        // Simultaneous background / dual vocal words (x-bg)
        for (let bi = 0; bi < node.bgWords.length; bi++) {
          const bw = node.bgWords[bi];
          if (timeMs < bw.start) this._setEsWord(bw, 0);
          else if (timeMs >= bw.end) this._setEsWord(bw, 1);
          else this._setEsWord(bw, clamp01((timeMs - bw.start) / bw.dur));
        }

        // Smaller original-language words underneath (when translated)
        for (let ei = 0; ei < node.esWords.length; ei++) {
          const ew = node.esWords[ei];
          if (timeMs < ew.start) this._setEsWord(ew, 0);
          else if (timeMs >= ew.end) this._setEsWord(ew, 1);
          else this._setEsWord(ew, clamp01((timeMs - ew.start) / ew.dur));
        }
      }
    }

    getLineAtIndex(idx) {
      return this.lines[idx] || this.lines[0];
    }

    getCurrentOrNearestLine(timeMs) {
      if (this.activeIndex >= 0) return this.lines[this.activeIndex];
      const next = this.lines.find((l) => l.start > timeMs);
      return next || this.lines[this.lines.length - 1];
    }

    jumpRelative(delta, timeMs) {
      if (!this.lines.length) return 0;
      let cur = this.activeIndex;
      if (cur < 0) {
        if (delta > 0) {
          const nxt = this.lines.findIndex((l) => l.start > timeMs + 50);
          return this.lines[nxt >= 0 ? nxt : this.lines.length - 1].start;
        }
        let prev = 0;
        for (let i = 0; i < this.lines.length; i++) {
          if (this.lines[i].start < timeMs - 200) prev = i;
        }
        return this.lines[prev].start;
      }
      if (delta < 0 && timeMs - this.lines[cur].start > 1800) {
        return this.lines[cur].start;
      }
      const target = clamp(cur + delta, 0, this.lines.length - 1);
      return this.lines[target].start;
    }
  }

  window.LyricsEngine = LyricsEngine;
})();
