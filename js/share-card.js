/* ==========================================================================
   Shareable Lyric Card PNG Generator (1080 × 1350)
   Supports SINGLE line or MULTI-line (up to 5 lines) + optional original text
   ========================================================================== */

(function () {
  class ShareCardGenerator {
    constructor(track) {
      this.track = track;
      this.canvas = document.getElementById('shareCanvas');
      this.ctx = this.canvas.getContext('2d');
      this.coverImg = null;
      this.setCover(this.track.artwork && this.track.artwork.albumCover);
    }

    setCover(src) {
      if (!src) {
        this.coverImg = null;
        return;
      }
      const img = new Image();
      if (/^https?:\/\//i.test(src)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        this.coverImg = img;
      };
      img.onerror = () => {
        this.coverImg = null;
      };
      img.src = src;
    }

    _wrapText(ctx, text, maxWidth) {
      const words = text.split(' ');
      const lines = [];
      let line = '';
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    render(selectedLines, options = {}) {
      const lines = Array.isArray(selectedLines) ? selectedLines : [selectedLines];
      if (!lines.length) return;
      const includeEs = options.includeEs !== false;

      const ctx = this.ctx;
      const W = 1080;
      const H = 1350;

      // Determine mood palette across selected lines
      const hasV1 = lines.some((l) => l.singer === 'v1');
      const hasV2 = lines.some((l) => l.singer === 'v2');
      const hasDuet = lines.some((l) => l.singer === 'v1000') || (hasV1 && hasV2);
      const isTeal = hasV2 && !hasV1 && !hasDuet;

      const bgGrad = ctx.createLinearGradient(0, 0, W, H);
      bgGrad.addColorStop(0, '#040a10');
      bgGrad.addColorStop(0.55, isTeal ? '#082536' : '#0a2030');
      bgGrad.addColorStop(1, '#03060a');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const orb1 = ctx.createRadialGradient(230, 250, 40, 230, 250, 620);
      orb1.addColorStop(0, isTeal ? 'rgba(76,143,166,0.48)' : 'rgba(221,184,161,0.34)');
      orb1.addColorStop(1, 'transparent');
      ctx.fillStyle = orb1;
      ctx.fillRect(0, 0, W, H);

      const orb2 = ctx.createRadialGradient(880, 1080, 40, 880, 1080, 640);
      orb2.addColorStop(0, hasDuet ? 'rgba(76,143,166,0.44)' : 'rgba(32,102,126,0.42)');
      orb2.addColorStop(1, 'transparent');
      ctx.fillStyle = orb2;
      ctx.fillRect(0, 0, W, H);

      // Glass card frame
      ctx.save();
      this._roundRect(ctx, 72, 80, W - 144, H - 160, 44);
      ctx.fillStyle = 'rgba(255,255,255,0.045)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.stroke();
      ctx.restore();

      // Track header
      const coverSize = 136;
      const cx = 140;
      const cy = 152;
      ctx.save();
      this._roundRect(ctx, cx, cy, coverSize, coverSize, 24);
      ctx.clip();
      if (this.coverImg) {
        ctx.drawImage(this.coverImg, cx, cy, coverSize, coverSize);
      } else {
        ctx.fillStyle = '#0d2637';
        ctx.fillRect(cx, cy, coverSize, coverSize);
      }
      ctx.restore();

      const rawHeaderTitle = this.track.title || '';
      const shortHeaderTitle = rawHeaderTitle.length > 34 ? `${rawHeaderTitle.slice(0, 33).trim()}…` : rawHeaderTitle;
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 40px "Plus Jakarta Sans", "Noto Sans Bengali", sans-serif';
      ctx.fillText(shortHeaderTitle, cx + coverSize + 30, cy + 52);

      const rawHeaderArtist = this.track.artists || '';
      const shortHeaderArtist = rawHeaderArtist.length > 44 ? `${rawHeaderArtist.slice(0, 43).trim()}…` : rawHeaderArtist;
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.font = '500 25px "Inter", "Noto Sans Bengali", sans-serif';
      ctx.fillText(shortHeaderArtist, cx + coverSize + 30, cy + 90);

      if (this.track.gloss) {
        ctx.fillStyle = isTeal ? '#93c4d6' : '#ddb8a1';
        ctx.font = 'italic 29px "Instrument Serif", Georgia, serif';
        ctx.fillText(this.track.gloss, cx + coverSize + 30, cy + 126);
      }

      // Dynamic layout fitting 1–5 bilingual blocks inside vertical zone (y: 355 .. 1085)
      const areaTop = 355;
      const areaBottom = 1085;
      const areaH = areaBottom - areaTop;
      const maxTextW = W - 280;

      const sizePresets = [
        { en: 70, es: 31, enGap: 88, esGap: 40, blockGap: 0 },
        { en: 58, es: 27, enGap: 72, esGap: 35, blockGap: 42 },
        { en: 48, es: 23, enGap: 60, esGap: 31, blockGap: 34 },
        { en: 42, es: 20, enGap: 52, esGap: 27, blockGap: 28 },
        { en: 38, es: 19, enGap: 47, esGap: 25, blockGap: 24 },
      ];

      let chosen = sizePresets[Math.min(sizePresets.length - 1, lines.length - 1)];
      let layoutBlocks = [];
      let totalH = 0;

      const computeBlocks = (preset) => {
        const blocks = [];
        let h = 0;
        lines.forEach((ln, idx) => {
          ctx.font = `800 ${preset.en}px "Plus Jakarta Sans", "Noto Sans Bengali", sans-serif`;
          const enWrapped = this._wrapText(ctx, ln.text, maxTextW);
          let esWrapped = [];
          if (includeEs && ln.esText) {
            ctx.font = `500 ${preset.es}px "Plus Jakarta Sans", "Noto Sans Bengali", sans-serif`;
            esWrapped = this._wrapText(ctx, ln.esText, maxTextW);
          }
          const bH = enWrapped.length * preset.enGap + (esWrapped.length ? 8 + esWrapped.length * preset.esGap : 0);
          blocks.push({ ln, enWrapped, esWrapped, bH });
          h += bH + (idx > 0 ? preset.blockGap : 0);
        });
        return { blocks, h };
      };

      // Step down slightly if wrapped lines ever overflow the vertical budget
      const startIdx = Math.min(sizePresets.length - 1, lines.length - 1);
      for (let pi = startIdx; pi < sizePresets.length; pi++) {
        const res = computeBlocks(sizePresets[pi]);
        chosen = sizePresets[pi];
        layoutBlocks = res.blocks;
        totalH = res.h;
        if (totalH <= areaH) break;
      }

      if (totalH > areaH) {
        const scale = areaH / totalH;
        chosen = {
          en: Math.max(28, Math.round(chosen.en * scale)),
          es: Math.max(15, Math.round(chosen.es * scale)),
          enGap: Math.max(36, Math.round(chosen.enGap * scale)),
          esGap: Math.max(21, Math.round(chosen.esGap * scale)),
          blockGap: Math.max(16, Math.round(chosen.blockGap * scale)),
        };
        const res = computeBlocks(chosen);
        layoutBlocks = res.blocks;
        totalH = res.h;
      }

      // Draw vertically centered blocks
      let y = areaTop + (areaH - totalH) / 2 + chosen.en * 0.8;

      layoutBlocks.forEach((blk, idx) => {
        if (idx > 0) y += chosen.blockGap;
        const accent = blk.ln.singer === 'v2' ? '#93c4d6' : '#ddb8a1';

        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${chosen.en}px "Plus Jakarta Sans", "Noto Sans Bengali", sans-serif`;
        ctx.shadowColor = blk.ln.singer === 'v2' ? 'rgba(122,186,209,0.45)' : 'rgba(221,184,161,0.4)';
        ctx.shadowBlur = lines.length > 2 ? 20 : 28;
        blk.enWrapped.forEach((el, li) => {
          ctx.fillText(el, cx, y + li * chosen.enGap);
        });
        ctx.restore();

        y += blk.enWrapped.length * chosen.enGap;

        if (blk.esWrapped.length) {
          y += 4;
          ctx.fillStyle = blk.ln.singer === 'v2' ? 'rgba(147,196,214,0.82)' : 'rgba(221,184,161,0.84)';
          ctx.font = `500 ${chosen.es}px "Plus Jakarta Sans", "Noto Sans Bengali", sans-serif`;
          blk.esWrapped.forEach((sl, si) => {
            ctx.fillText(sl, cx, y + si * chosen.esGap - (chosen.en * 0.25));
          });
          y += blk.esWrapped.length * chosen.esGap;
        }
        // Subtle separator bar omitted intentionally for clean Apple Music card minimalism
        void accent;
      });

      // Footer rule + author credit
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, H - 208);
      ctx.lineTo(W - cx, H - 208);
      ctx.stroke();

      const uniqueSingers = [...new Set(lines.map((l) => l.singerName))];
      const footerLeft = lines.length === 1
        ? `${lines[0].section} · ${lines[0].singerName}`
        : `${lines[0].section} · ${uniqueSingers.length > 1 ? this.track.artists : uniqueSingers[0]}`;

      ctx.fillStyle = 'rgba(255,255,255,0.52)';
      ctx.font = '500 24px "Inter", sans-serif';
      ctx.fillText(footerLeft, cx, H - 150);

      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,255,255,0.48)';
      ctx.font = '600 21px "Inter", sans-serif';
      ctx.fillText('UNSAID · AlishanLabib', W - cx, H - 150);
      ctx.textAlign = 'left';
    }

    download(selectedLines) {
      const lines = Array.isArray(selectedLines) ? selectedLines : [selectedLines];
      const slug = lines.length === 1
        ? lines[0].id.toLowerCase()
        : `${lines[0].id.toLowerCase()}-${lines[lines.length - 1].id.toLowerCase()}`;
      const trackSlug = (this.track.title || 'unsaid').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const link = document.createElement('a');
      link.download = `unsaid-${trackSlug}-${slug}.png`;
      link.href = this.canvas.toDataURL('image/png');
      link.click();
    }
  }

  window.ShareCardGenerator = ShareCardGenerator;
})();
