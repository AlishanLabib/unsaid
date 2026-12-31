/* ==========================================================================
   Artist Signature Client — https://artistsignature.velixir.run/
   Matches BitChord's ArtistSignatures.swift + SignatureInk.swift:
     • Strict exact-name matching (prevents wrong-artist fuzzy collisions)
     • Trims transparent empty margins & converts dark ink scans cleanly into
       crisp transparent white ink via offscreen canvas (safe fallback to <img>)
     • Smart aspect-ratio sizing so square autographs (e.g. 400×340) stay bold
       and legible instead of shrinking to a tiny smudge
   ========================================================================== */

(function () {
  const BASE_URL = 'https://artistsignature.velixir.run';

  function normalizeName(str) {
    return (str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  const GENERIC_COLOR_OR_COMMON_NAMES = new Set([
    'black', 'white', 'red', 'blue', 'green', 'gold', 'silver', 'pink', 'purple', 'orange', 'yellow', 'grey', 'gray', 'brown',
    'dark', 'light', 'love', 'star', 'fire', 'ice', 'king', 'queen', 'vikings', 'viking', 'wolf', 'lion', 'shadow',
  ]);

  function getFilename(url) {
    try {
      return decodeURIComponent(String(url || '').split('?')[0].split('/').pop() || '');
    } catch (_) {
      return String(url || '').split('?')[0].split('/').pop() || '';
    }
  }

  function rankSignature(item, targetArtistNorm) {
    const asset = item && item.asset && typeof item.asset === 'object' ? item.asset : null;
    const url = [
      asset && asset.url,
      typeof item.asset === 'string' ? item.asset : null,
      item.url,
      item.original_url,
      item.originalUrl,
    ].find((u) => typeof u === 'string' && /^https?:\/\//i.test(u));

    if (!url) return null;

    const ext = url.split('?')[0].split('.').pop() || '';
    const format = String((asset && asset.format) || item.format || ext).toLowerCase();
    const width = Number(item.width || (asset && asset.width) || 0);
    const height = Number(item.height || (asset && asset.height) || 0);
    const licenseStatus = String((item.license && item.license.status) || '').toLowerCase();
    const licenseScore = { known: 2, requires_review: 1 }[licenseStatus] || 0;
    const formatScore = { svg: 2, png: 1 }[format] || 0;
    const verification = String(item.verification || '').toLowerCase();
    const isVerified = verification === 'artist_verified' || verification === 'verified';
    const hasEntityId = Boolean(item.artist && (item.artist.musicbrainz_id || item.artist.wikidata_id));
    const trustScore = { artist_verified: 3, verified: 2, unverified: 1 }[verification] || 0;
    const aspect = width > 0 && height > 0 ? width / height : 2.5;

    // Strict quality gates for unverified Wikimedia results (prevents 1934 invitation
    // cards like "Vikings" and ink-color filenames like "*_Signature_Black.png"!)
    if (!isVerified && !hasEntityId) {
      // Only allow vector SVG or transparent-capable PNG (reject JPEG photos/posters/cards)
      if (format !== 'svg' && format !== 'png') return null;

      // Reject tall portrait posters/documents (while keeping square/tall autographs like Sia 0.96, mgk 1.18)
      if (width > 0 && height > 0 && aspect < 0.78) return null;

      // Reject generic color/common words unless verified by MusicBrainz/Wikidata
      if (targetArtistNorm && GENERIC_COLOR_OR_COMMON_NAMES.has(targetArtistNorm)) return null;

      // Filename must look like an actual signature/autograph (not a poster or invitation)
      const fileLow = getFilename(url).toLowerCase();
      if (!/(?:sig|signature|autograph|firma|underskrift|unterschrift)/.test(fileLow)) return null;
      if (/(?:invitation|carton|poster|affiche|flyer|cover|album|portrait|photo|grave|plaque|logo_)/.test(fileLow)) return null;
    }

    const score = licenseScore * 1000 + formatScore * 100 + trustScore * 10 + (aspect >= 1.4 ? 1 : 0);
    return { url, format, width, height, aspect, score, area: width * height };
  }

  /**
   * Loads signature into an offscreen canvas, strips any solid light paper
   * background if present, crops empty transparent borders, and outputs clean
   * white-ink data URL with accurate trimmed aspect ratio.
   */
  function processInkImage(url) {
    return new Promise((resolve) => {
      const probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.onload = () => {
        try {
          const nw = probe.naturalWidth || 400;
          const nh = probe.naturalHeight || 200;
          const maxDim = 900;
          const scale = Math.min(1, maxDim / Math.max(nw, nh));
          const w = Math.max(1, Math.round(nw * scale));
          const h = Math.max(1, Math.round(nh * scale));

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(probe, 0, 0, w, h);

          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;

          // Detect whether image has a mostly opaque background (paper scan)
          let opaqueCount = 0;
          let brightOpaque = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] > 200) {
              opaqueCount++;
              const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
              if (lum > 210) brightOpaque++;
            }
          }
          const isPaperScan = opaqueCount > w * h * 0.72 && brightOpaque > opaqueCount * 0.65;

          let minX = w, minY = h, maxX = 0, maxY = 0;
          let found = false;
          let inkPixels = 0;

          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              let alpha = d[i + 3];
              const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

              if (isPaperScan) {
                // Dark ink on light background -> invert luminance to alpha
                alpha = lum > 225 ? 0 : Math.min(255, Math.round((235 - lum) * 1.45));
              }

              // Render crisp pure white ink with original antialiasing preserved
              d[i] = 255;
              d[i + 1] = 255;
              d[i + 2] = 255;
              d[i + 3] = alpha;

              if (alpha > 18) {
                found = true;
                inkPixels++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }

          if (!found) {
            resolve({ src: url, processed: false, aspect: nw / nh });
            return;
          }

          // Reject dense photo/poster scans mistakenly labeled as signatures (>58% solid ink)
          if (isPaperScan && inkPixels > w * h * 0.58) {
            resolve(null);
            return;
          }

          ctx.putImageData(imgData, 0, 0);

          const pad = Math.round(Math.max(4, Math.min(w, h) * 0.03));
          const cx = Math.max(0, minX - pad);
          const cy = Math.max(0, minY - pad);
          const cw = Math.min(w - cx, maxX - minX + 1 + pad * 2);
          const ch = Math.min(h - cy, maxY - minY + 1 + pad * 2);

          const out = document.createElement('canvas');
          out.width = cw;
          out.height = ch;
          out.getContext('2d').drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);

          resolve({ src: out.toDataURL('image/png'), processed: true, aspect: cw / ch });
        } catch (_) {
          resolve({ src: url, processed: false, aspect: 2.2 });
        }
      };
      probe.onerror = () => resolve({ src: url, processed: false, aspect: 2.2 });
      probe.src = url;
    });
  }

  class ArtistSignatureController {
    constructor(apiBase = BASE_URL) {
      this.apiBase = apiBase.replace(/\/+$/, '');
      this.slot = document.getElementById('artistSignatureSlot');
      this.img = document.getElementById('artistSignatureImg');
      this.cache = new Map();
      this.activeArtist = null;
      this.loadToken = 0;
    }

    async fetchExact(artistName) {
      const target = normalizeName(artistName);
      if (!target) return null;
      if (this.cache.has(target)) return this.cache.get(target);

      try {
        const url = `${this.apiBase}/v1/signatures?artist=${encodeURIComponent(artistName.trim())}`;
        const res = await fetch(url, { mode: 'cors' });
        if (!res.ok) {
          this.cache.set(target, null);
          return null;
        }
        const json = await res.json();
        const candidates = Array.isArray(json.signatures) ? json.signatures : null;
        if (!candidates || candidates.length === 0) {
          this.cache.set(target, null);
          return null;
        }

        const matchedArtist = json.artist && (json.artist.name || json.artist);
        if (typeof matchedArtist === 'string' && normalizeName(matchedArtist) !== target) {
          this.cache.set(target, null);
          return null;
        }

        const ranked = candidates
          .map((item) => rankSignature(item, target))
          .filter(Boolean)
          .sort((a, b) => b.score - a.score || b.area - a.area);

        const best = ranked[0];
        if (!best) {
          this.cache.set(target, null);
          return null;
        }

        const ink = await processInkImage(best.url);
        this.cache.set(target, ink);
        return ink;
      } catch (_) {
        this.cache.set(target, null);
        return null;
      }
    }

    async show(artistName) {
      if (!this.slot || !this.img) return;
      const key = normalizeName(artistName);
      if (key === this.activeArtist) return;
      this.activeArtist = key;
      const token = ++this.loadToken;

      if (!key || key === 'instrumental' || key === 'together' || key === 'lead' || key === 'feature') {
        this.slot.classList.remove('is-visible');
        return;
      }

      const ink = await this.fetchExact(artistName);
      if (token !== this.loadToken) return;

      if (!ink || !ink.src) {
        this.slot.classList.remove('is-visible');
        return;
      }

      // Adapt height cleanly to aspect ratio: square signatures get extra height so they read crisply
      const isCompact = ink.aspect < 1.75;
      this.slot.classList.toggle('is-tall-sig', isCompact);
      this.slot.classList.toggle('is-raw-fallback', !ink.processed);

      this.img.onload = () => {
        if (token === this.loadToken) {
          this.slot.classList.add('is-visible');
        }
      };
      this.img.onerror = () => {
        if (token === this.loadToken) {
          this.slot.classList.remove('is-visible');
        }
      };
      this.img.alt = `${artistName} signature`;
      this.img.src = ink.src;
    }

    async preload(names) {
      await Promise.allSettled(names.map((n) => this.fetchExact(n)));
    }
  }

  window.ArtistSignatureController = ArtistSignatureController;
})();
