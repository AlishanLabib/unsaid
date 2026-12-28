/* ==========================================================================
   Live Multi-Provider Lyrics & Translation Fetcher
   Priority order (all CORS-accessible directly from the browser):
     1. lrc.red        (Apple Music word-by-word TTML + official en-US translation)
     2. BiniLyrics     (lyrics-api.binimum.org recording lookup -> TTML)
     3. LyricsPlus     (lyricsplus.binimum.org/v2 word-by-word JSON)
     4. Unison         (unison.boidu.dev: TTML, Enhanced LRC, line LRC, or plain text)
     5. LRCLIB         (lrclib.net/api/get + /api/search: line LRC or plain text)
   ========================================================================== */

(function () {
  const PROVIDERS = {
    LRC_RED: 'lrc.red',
    BINI: 'BiniLyrics',
    LYRICSPLUS: 'LyricsPlus',
    UNISON: 'Unison',
    LRCLIB: 'LRCLIB',
  };

  function parseTimestampMs(raw) {
    if (!raw) return 0;
    const s = String(raw).trim();
    if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000);
    const parts = s.split(':').map(Number);
    if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
    if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
    return 0;
  }

  function norm(s) {
    return (s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function getAttrAny(el, names) {
    for (const n of names) {
      const v = el.getAttribute(n);
      if (v != null && v !== '') return v;
    }
    // Also scan attributes by localName for arbitrary XML namespace prefixes
    if (el.attributes) {
      for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i];
        const local = attr.localName || attr.name.split(':').pop();
        if (names.includes(local) && attr.value !== '') return attr.value;
      }
    }
    return null;
  }

  function childrenByLocal(parent, localName) {
    const out = [];
    if (!parent || !parent.childNodes) return out;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const node = parent.childNodes[i];
      if (node.nodeType === 1 && (node.localName === localName || node.nodeName.split(':').pop() === localName)) {
        out.push(node);
      }
    }
    return out;
  }

  function allByLocal(root, localName) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let n = walker.nextNode();
    while (n) {
      if (n.localName === localName || n.nodeName.split(':').pop() === localName) {
        out.push(n);
      }
      n = walker.nextNode();
    }
    return out;
  }

  /**
   * Projects an official line-level translation string onto the line's EXACT
   * provider vocal timing curve (cumulative character-length pacing mapped onto
   * actual sung syllable timestamps) without changing a single word of the text.
   */
  function projectTranslationWords(translationText, origSpans, lineStart, lineEnd) {
    const tokens = String(translationText || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];

    // Build piecewise-linear vocal time curve from the provider's real syllable spans
    const spanPts = [];
    if (origSpans && origSpans.length > 0) {
      let totalOrigChars = 0;
      for (const sp of origSpans) {
        const w = Math.max(1, sp.text.replace(/\s+/g, '').length + 0.6);
        spanPts.push({ start: sp.start, end: sp.end, c0: totalOrigChars, c1: totalOrigChars + w });
        totalOrigChars += w;
      }
      const timeAtFraction = (f) => {
        const clampedF = Math.max(0, Math.min(1, f));
        const targetC = clampedF * totalOrigChars;
        for (let i = 0; i < spanPts.length; i++) {
          const sp = spanPts[i];
          if (targetC <= sp.c1 || i === spanPts.length - 1) {
            const localF = (targetC - sp.c0) / Math.max(0.0001, sp.c1 - sp.c0);
            return Math.round(sp.start + (sp.end - sp.start) * Math.max(0, Math.min(1, localF)));
          }
        }
        return lineEnd;
      };

      const weights = tokens.map((t) => Math.max(1, t.replace(/[^a-zA-Z0-9]/g, '').length + 0.8));
      const totalW = weights.reduce((a, b) => a + b, 0);
      let acc = 0;
      let prevEnd = lineStart;
      return tokens.map((tok, idx) => {
        const f0 = acc / totalW;
        acc += weights[idx];
        const f1 = acc / totalW;
        const rawS = idx === 0 ? spanPts[0].start : timeAtFraction(f0);
        const rawE = idx === tokens.length - 1 ? spanPts[spanPts.length - 1].end : timeAtFraction(f1);
        const s = Math.max(prevEnd, Math.min(rawS, lineEnd));
        const e = Math.max(s + 30, Math.min(rawE, lineEnd));
        prevEnd = idx === tokens.length - 1 ? lineEnd : e;
        return { text: tok, start: s, end: idx === tokens.length - 1 ? Math.max(s + 30, lineEnd) : e };
      });
    }

    // Simple proportional fallback when only line start/end are available (e.g. LRCLIB)
    const dur = Math.max(100, lineEnd - lineStart);
    const weights = tokens.map((t) => Math.max(1, t.length + 0.6));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let t = lineStart;
    return tokens.map((tok, i) => {
      const nxt = i === tokens.length - 1 ? lineEnd : Math.round(t + dur * (weights[i] / totalW));
      const out = { text: tok, start: Math.round(t), end: Math.max(Math.round(t) + 30, nxt) };
      t = out.end;
      return out;
    });
  }

  /**
   * Parses Apple Music / lrc.red TTML XML verbatim:
   * - Exact syllable/word timings for original language
   * - Exact official <translations><translation xml:lang="en..."> text
   * - Exact songPart section labels & vocal agents (v1 / v2 / v1000)
   */
  function parseTTML(xmlText, track, sourceName, sourceUrl) {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) {
      throw new Error('Invalid TTML XML');
    }

    const singerNames = Object.assign(
      { v1: 'Lead', v2: 'Feature', v1000: 'Together' },
      track.singerNames || {}
    );

    // 1. Extract official embedded English translation (type="subtitle", lang en*)
    const translationMap = new Map();
    const translationNodes = allByLocal(doc, 'translation');
    let translationLang = null;

    const chosenTrans = translationNodes.find((tr) => {
      const lang = (getAttrAny(tr, ['lang']) || '').toLowerCase();
      return lang.startsWith('en');
    }) || null;

    if (chosenTrans) {
      translationLang = getAttrAny(chosenTrans, ['lang']) || 'en';
      for (const tx of childrenByLocal(chosenTrans, 'text')) {
        const key = getAttrAny(tx, ['for']);
        const value = (tx.textContent || '').trim();
        if (key && value) translationMap.set(key, value);
      }
    }

    // 2. Parse body <div> sections and <p> lines
    const bodies = allByLocal(doc, 'body');
    const body = bodies[0];
    if (!body) throw new Error('TTML missing body');

    const rootLang = (getAttrAny(doc.documentElement, ['lang']) || '').toLowerCase();
    const divs = childrenByLocal(body, 'div');
    const lines = [];
    const chapters = [{ label: 'Intro', time: 0, singer: 'v1000' }];
    const partCounts = {};

    divs.forEach((div, divIndex) => {
      const rawPart = getAttrAny(div, ['songPart']) || 'Section';
      const divAgent = getAttrAny(div, ['agent']) || 'v1';
      const ps = childrenByLocal(div, 'p');
      if (!ps.length) return;

      // Label repeated sections cleanly (e.g. Verse 1, Verse 2, Chorus, Outro)
      const partKey = rawPart.toLowerCase();
      partCounts[partKey] = (partCounts[partKey] || 0) + 1;
      const sectionLabel = rawPart;
      const firstBegin = parseTimestampMs(getAttrAny(ps[0], ['begin']) || getAttrAny(div, ['begin']));

      // Avoid duplicate consecutive chapter markers for same part back-to-back
      const prevChap = chapters[chapters.length - 1];
      if (!prevChap || prevChap.label.toLowerCase() !== rawPart.toLowerCase()) {
        chapters.push({
          label: sectionLabel,
          time: firstBegin,
          singer: getAttrAny(ps[0], ['agent']) || divAgent,
        });
      }

      ps.forEach((p) => {
        const key = getAttrAny(p, ['key']) || `L${lines.length + 1}`;
        const agent = getAttrAny(p, ['agent']) || divAgent || 'v1';
        const pBegin = parseTimestampMs(getAttrAny(p, ['begin']));
        const pEnd = parseTimestampMs(getAttrAny(p, ['end']));

        // Collect raw syllable spans AND merge adjacent spans with no whitespace tail into full words
        const rawSpans = [];
        const mergedWords = [];
        for (let i = 0; i < p.childNodes.length; i++) {
          const node = p.childNodes[i];
          if (node.nodeType === 1 && (node.localName === 'span' || node.nodeName.split(':').pop() === 'span')) {
            const role = (getAttrAny(node, ['role']) || '').toLowerCase();
            if (role === 'x-bg') continue; // skip separate background ad-lib block if present
            const txt = node.textContent || '';
            const s = parseTimestampMs(getAttrAny(node, ['begin']));
            const e = parseTimestampMs(getAttrAny(node, ['end']));
            if (!txt.trim()) continue;
            rawSpans.push({ text: txt, start: s, end: e });

            // Peek whether next sibling is a whitespace text node
            const nextNode = node.nextSibling;
            const hasTrailingSpace = !nextNode || (nextNode.nodeType === 3 && /\s/.test(nextNode.nodeValue || ''));
            const prev = mergedWords[mergedWords.length - 1];
            if (prev && !prev._closed) {
              prev.text += txt;
              prev.end = e;
              prev._closed = hasTrailingSpace;
            } else {
              mergedWords.push({ text: txt, start: s, end: e, _closed: hasTrailingSpace });
            }
          }
        }

        const origWords = mergedWords
          .map((w) => ({ text: w.text.trim(), start: w.start, end: w.end }))
          .filter((w) => w.text.length > 0);

        const origText = origWords.map((w) => w.text).join(' ').trim() || (p.textContent || '').trim();
        const transText = translationMap.get(key) || '';
        const hasTranslation = Boolean(transText) && !rootLang.startsWith('en') && norm(transText) !== norm(origText);

        // If the provider gave an official English translation, show it BIG with the original small underneath.
        // Otherwise show the original lyrics BIG with no duplicate second line!
        const primaryWords = hasTranslation
          ? projectTranslationWords(transText, rawSpans.length ? rawSpans : origWords, pBegin, pEnd)
          : (origWords.length ? origWords : projectTranslationWords(origText, null, pBegin, pEnd));

        const primaryText = hasTranslation ? transText : origText;
        const isVocalise = /^[\s,\-–—·…!?()oOhHuUaAeE]+$/.test(origText.replace(/[0-9]/g, 'x')) && origText.length <= 36;

        lines.push({
          id: key,
          index: lines.length,
          start: pBegin,
          end: pEnd,
          singer: agent,
          singerName: singerNames[agent] || 'Artist',
          section: sectionLabel,
          divIndex,
          isVocalise,
          text: primaryText,
          words: primaryWords,
          esText: hasTranslation ? origText : '',
          esWords: hasTranslation ? origWords : [],
        });
      });
    });

    if (!lines.length) throw new Error('TTML contained zero lyric lines');

    // Extract songwriters automatically when embedded in TTML <songwriters>
    const songwriters = allByLocal(doc, 'songwriter')
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean);

    return {
      source: sourceName,
      sourceUrl,
      timing: 'word',
      originalLang: rootLang || 'unknown',
      translationLang,
      hasTranslation: Boolean(translationLang),
      songwriters,
      chapters,
      lines,
    };
  }

  function parseLyricsPlusJson(json, track, sourceUrl) {
    const rawLines = Array.isArray(json.lyrics) ? json.lyrics : [];
    if (!rawLines.length) throw new Error('LyricsPlus returned empty lyrics');

    const singerNames = Object.assign(
      { v1: 'Lead', v2: 'Feature', v1000: 'Together' },
      track.singerNames || {}
    );
    const parts = (json.metadata && Array.isArray(json.metadata.songParts)) ? json.metadata.songParts : [];
    const chapters = [{ label: 'Intro', time: 0, singer: 'v1000' }];
    parts.forEach((pt) => {
      const prev = chapters[chapters.length - 1];
      if (!prev || prev.label.toLowerCase() !== String(pt.name || '').toLowerCase()) {
        chapters.push({ label: pt.name || 'Section', time: pt.time || 0, singer: 'v1000' });
      }
    });

    const lines = rawLines.map((ln, idx) => {
      const elem = ln.element || {};
      const singer = elem.singer || 'v1';
      const partIdx = typeof elem.songPartIndex === 'number' ? elem.songPartIndex : -1;
      const section = (partIdx >= 0 && parts[partIdx]) ? parts[partIdx].name : 'Lyrics';
      const start = ln.time || 0;
      const end = start + (ln.duration || 2000);

      // Merge syllabus fragments into whole words
      const syls = Array.isArray(ln.syllabus) ? ln.syllabus : [];
      const merged = [];
      syls.forEach((s) => {
        const rawTxt = s.text || '';
        const st = s.time || start;
        const en = st + (s.duration || 120);
        const endsSpace = /\s$/.test(rawTxt);
        const prev = merged[merged.length - 1];
        if (prev && !prev._closed) {
          prev.text += rawTxt.trim();
          prev.end = en;
          prev._closed = endsSpace;
        } else {
          merged.push({ text: rawTxt.trim(), start: st, end: en, _closed: endsSpace });
        }
      });

      const words = merged.filter((w) => w.text).map((w) => ({ text: w.text, start: w.start, end: w.end }));
      const text = (ln.text || '').trim() || words.map((w) => w.text).join(' ');

      return {
        id: `L${idx + 1}`,
        index: idx,
        start,
        end,
        singer,
        singerName: singerNames[singer] || 'Artist',
        section,
        divIndex: partIdx,
        isVocalise: false,
        text,
        words: words.length ? words : projectTranslationWords(text, null, start, end),
        esText: '',
        esWords: [],
      };
    });

    return {
      source: PROVIDERS.LYRICSPLUS,
      sourceUrl,
      timing: json.type === 'Word' ? 'word' : 'line',
      originalLang: (json.metadata && json.metadata.language) || 'unknown',
      translationLang: null,
      hasTranslation: false,
      chapters,
      lines,
    };
  }

  function parseEnhancedOrStandardLRC(lrcText, track, sourceName, sourceUrl) {
    const lineRx = /^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/;
    const wordTagRx = /<(\d{1,2}):(\d{2}(?:\.\d{1,3})?)>\s*([^<]*)/g;
    const raw = [];
    let hasWordTags = false;

    for (const ln of String(lrcText || '').split(/\r?\n/)) {
      const m = ln.match(lineRx);
      if (!m) continue;
      const start = Math.round((parseInt(m[1], 10) * 60 + parseFloat(m[2])) * 1000);
      const body = m[3].trim();
      if (!body) continue;

      const taggedWords = [];
      let wm;
      wordTagRx.lastIndex = 0;
      while ((wm = wordTagRx.exec(body)) !== null) {
        const wt = Math.round((parseInt(wm[1], 10) * 60 + parseFloat(wm[2])) * 1000);
        const wordStr = wm[3].trim();
        if (wordStr) taggedWords.push({ start: wt, text: wordStr });
      }
      if (taggedWords.length) {
        hasWordTags = true;
        raw.push({
          start,
          text: taggedWords.map((w) => w.text).join(' '),
          taggedWords,
        });
      } else {
        raw.push({ start, text: body, taggedWords: null });
      }
    }

    if (!raw.length) throw new Error('No timed LRC lines');

    const artistLabel = (track.artists || 'Artist').split(/[&,]/)[0].trim();
    const lines = raw.map((item, i) => {
      const nextStart = i + 1 < raw.length ? raw[i + 1].start : (track.durationMs || item.start + 4000);
      const end = Math.max(item.start + 500, Math.min(nextStart - 100, item.start + 5500));
      let words;
      if (item.taggedWords && item.taggedWords.length) {
        words = item.taggedWords.map((tw, wi) => ({
          text: tw.text,
          start: tw.start,
          end: wi + 1 < item.taggedWords.length
            ? Math.max(tw.start + 40, item.taggedWords[wi + 1].start)
            : Math.max(tw.start + 120, end),
        }));
      } else {
        words = projectTranslationWords(item.text, null, item.start, end);
      }

      return {
        id: `L${i + 1}`,
        index: i,
        start: item.start,
        end,
        singer: 'v1',
        singerName: artistLabel,
        section: 'Lyrics',
        divIndex: 0,
        isVocalise: false,
        text: item.text,
        words,
        esText: '',
        esWords: [],
      };
    });

    return {
      source: sourceName,
      sourceUrl,
      timing: hasWordTags ? 'word' : 'line',
      originalLang: 'unknown',
      translationLang: null,
      hasTranslation: false,
      chapters: [{ label: 'Intro', time: 0, singer: 'v1' }, { label: 'Song', time: lines[0].start, singer: 'v1' }],
      lines,
    };
  }

  function parsePlainLyrics(plainText, track, sourceName, sourceUrl) {
    const rawLines = String(plainText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!rawLines.length) throw new Error('Plain lyrics empty');

    const totalMs = track.durationMs || rawLines.length * 3600;
    const step = totalMs / Math.max(1, rawLines.length);
    const artistLabel = (track.artists || 'Artist').split(/[&,]/)[0].trim();

    const lines = rawLines.map((text, i) => {
      const start = Math.round(i * step);
      const end = Math.round(Math.min(totalMs, (i + 1) * step - 120));
      return {
        id: `L${i + 1}`,
        index: i,
        start,
        end: Math.max(start + 400, end),
        singer: 'v1',
        singerName: artistLabel,
        section: 'Lyrics',
        divIndex: 0,
        isVocalise: false,
        text,
        words: projectTranslationWords(text, null, start, Math.max(start + 400, end)),
        esText: '',
        esWords: [],
      };
    });

    return {
      source: sourceName,
      sourceUrl,
      timing: 'plain',
      originalLang: 'unknown',
      translationLang: null,
      hasTranslation: false,
      chapters: [{ label: 'Song', time: 0, singer: 'v1' }],
      lines,
    };
  }

  function parseLrcLibJson(json, track, sourceUrl) {
    if (json.syncedLyrics && json.syncedLyrics.trim()) {
      return parseEnhancedOrStandardLRC(json.syncedLyrics, track, PROVIDERS.LRCLIB, sourceUrl);
    }
    if (json.plainLyrics && json.plainLyrics.trim()) {
      return parsePlainLyrics(json.plainLyrics, track, PROVIDERS.LRCLIB, sourceUrl);
    }
    throw new Error('LRCLIB had no lyrics');
  }

  async function fetchTextWithTimeout(url, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { mode: 'cors', signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(t);
    }
  }

  async function fetchFromLrcRed(track) {
    if (!track.isrc) throw new Error('No ISRC');
    const url = `https://lrc.red/s/${encodeURIComponent(track.isrc)}.ttml`;
    const xml = await fetchTextWithTimeout(url);
    return parseTTML(xml, track, PROVIDERS.LRC_RED, url);
  }

  async function fetchFromBiniLyrics(track) {
    const primaryArtist = (track.artists || '').split(/[&,]/)[0].trim();
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const searchUrl =
      `https://lyrics-api.binimum.org/?title=${encodeURIComponent(track.title)}` +
      `&artist=${encodeURIComponent(primaryArtist)}` +
      (durSec ? `&duration=${durSec}` : '');

    const raw = await fetchTextWithTimeout(searchUrl);
    const data = JSON.parse(raw);
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) throw new Error('No BiniLyrics matches');

    const targetTitle = norm(track.title);
    const targetArtist = norm(primaryArtist);
    const scored = results
      .filter((r) => r && r.lyricsUrl)
      .map((r) => {
        let score = 0;
        const rt = norm(r.track_name);
        const ra = norm(r.artist_name);
        if (track.isrc && r.isrc === track.isrc) score += 1000;
        if (rt === targetTitle) score += 40;
        else if (rt.includes(targetTitle) || targetTitle.includes(rt)) score += 18;
        if (targetArtist && (ra === targetArtist || ra.includes(targetArtist))) score += 40;
        if (r.timing_type === 'word') score += 20;
        if (durSec && typeof r.duration === 'number') {
          const d = Math.abs(r.duration - durSec);
          if (d <= 2) score += 16;
          else if (d <= 5) score += 8;
          else score -= Math.min(20, d);
        }
        return { r, score };
      })
      .sort((a, b) => b.score - a.score);

    const match = scored[0] ? scored[0].r : null;
    if (!match || !match.lyricsUrl) throw new Error('No matching BiniLyrics TTML');
    const xml = await fetchTextWithTimeout(match.lyricsUrl);
    return parseTTML(xml, track, PROVIDERS.BINI, match.lyricsUrl);
  }

  async function fetchFromLyricsPlus(track) {
    const primaryArtist = (track.artists || '').split(/[&,]/)[0].trim();
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const url =
      `https://lyricsplus.binimum.org/v2/lyrics/get?title=${encodeURIComponent(track.title)}` +
      `&artist=${encodeURIComponent(primaryArtist)}` +
      (track.album ? `&album=${encodeURIComponent(track.album)}` : '') +
      (durSec ? `&duration=${durSec}` : '');

    const raw = await fetchTextWithTimeout(url);
    return parseLyricsPlusJson(JSON.parse(raw), track, url);
  }

  async function fetchFromUnison(track) {
    const primaryArtist = (track.artists || '').split(/[&,]/)[0].trim();
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const urls = [];
    if (track.youtubeId) {
      urls.push(`https://unison.boidu.dev/lyrics?v=${encodeURIComponent(track.youtubeId)}`);
    }
    urls.push(
      `https://unison.boidu.dev/lyrics?song=${encodeURIComponent(track.title)}` +
      `&artist=${encodeURIComponent(primaryArtist)}` +
      (track.album ? `&album=${encodeURIComponent(track.album)}` : '') +
      (durSec ? `&duration=${durSec}` : '')
    );

    for (const url of urls) {
      try {
        const raw = await fetchTextWithTimeout(url);
        const json = JSON.parse(raw);
        if (!json || !json.success || !json.data || !json.data.lyrics) continue;
        const { lyrics, format, syncType } = json.data;
        if (String(format || '').toLowerCase() === 'ttml') {
          return parseTTML(lyrics, track, PROVIDERS.UNISON, url);
        }
        if (String(syncType || '').toLowerCase() === 'plain') {
          return parsePlainLyrics(lyrics, track, PROVIDERS.UNISON, url);
        }
        return parseEnhancedOrStandardLRC(lyrics, track, PROVIDERS.UNISON, url);
      } catch (_) {}
    }
    throw new Error('Not found on Unison');
  }

  async function fetchFromLrcLib(track) {
    const primaryArtist = (track.artists || '').split(/[&,]/)[0].trim();
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const getUrl =
      `https://lrclib.net/api/get?track_name=${encodeURIComponent(track.title)}` +
      `&artist_name=${encodeURIComponent(primaryArtist)}` +
      (durSec ? `&duration=${durSec}` : '');

    try {
      const raw = await fetchTextWithTimeout(getUrl);
      return parseLrcLibJson(JSON.parse(raw), track, getUrl);
    } catch (_) {}

    // Fallback to LRCLIB fuzzy search (prefers synced lyrics over plain text)
    const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${track.title} ${primaryArtist}`)}`;
    const rawList = await fetchTextWithTimeout(searchUrl);
    const list = JSON.parse(rawList);
    if (!Array.isArray(list) || !list.length) throw new Error('No LRCLIB matches');
    const targetTitle = norm(track.title);
    const match =
      list.find((r) => norm(r.trackName) === targetTitle && r.syncedLyrics && (!durSec || Math.abs((r.duration || 0) - durSec) <= 3)) ||
      list.find((r) => r.syncedLyrics) ||
      list.find((r) => r.plainLyrics);
    if (!match) throw new Error('No usable LRCLIB match');
    return parseLrcLibJson(match, track, searchUrl);
  }

  /**
   * Fetches live lyrics & official translations using BitChord's provider order.
   * Falls back cleanly from word-timed TTML -> word JSON -> Unison -> line LRC / plain text.
   */
  async function fetchLiveLyrics(track) {
    const chain = [
      { name: PROVIDERS.LRC_RED, fn: () => fetchFromLrcRed(track) },
      { name: PROVIDERS.BINI, fn: () => fetchFromBiniLyrics(track) },
      { name: PROVIDERS.LYRICSPLUS, fn: () => fetchFromLyricsPlus(track) },
      { name: PROVIDERS.UNISON, fn: () => fetchFromUnison(track) },
      { name: PROVIDERS.LRCLIB, fn: () => fetchFromLrcLib(track) },
    ];

    const errors = [];
    for (const provider of chain) {
      try {
        const result = await provider.fn();
        if (result && result.lines && result.lines.length > 0) {
          return result;
        }
      } catch (err) {
        errors.push(`${provider.name}: ${err.message}`);
      }
    }

    throw new Error(`All lyric providers failed (${errors.join(' | ')})`);
  }

  /**
   * Auto-fetches official track metadata (title, artist, album, releaseDate,
   * durationMs, hi-res artwork, Apple Music URL) from iTunes Search API (CORS *).
   * Scores results by query token match (title + artist) and penalizes unrequested
   * remix/cover/sad/live/acoustic variants so e.g. "cliche mgk" picks mgk's original.
   */
  async function fetchTrackMetadata(query) {
    const q = String(query || '').trim();
    if (!q) return null;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=10`;
    const raw = await fetchTextWithTimeout(url, 7000);
    const json = JSON.parse(raw);
    const results = Array.isArray(json.results) ? json.results : [];
    if (!results.length) return null;

    const qNorm = norm(q);
    const qTokens = qNorm.split(' ').filter(Boolean);
    const variantWords = ['remix', 'cover', 'karaoke', 'instrumental', 'acoustic', 'live', 'sped', 'slowed', 'reverb', 'sad', 'version', 'edit', 'demo', 'tribute'];

    let best = results[0];
    let bestScore = -Infinity;

    for (const r of results) {
      const tNorm = norm(r.trackName);
      const aNorm = norm(r.artistName);
      const combined = `${tNorm} ${aNorm}`;
      let score = 0;

      // Reward every query token matching title or artist (heavier weight for artist match!)
      let matchedTokens = 0;
      for (const tok of qTokens) {
        const inTitle = tNorm.includes(tok);
        const inArtist = aNorm.includes(tok);
        if (inTitle || inArtist) matchedTokens += 1;
        if (inArtist) score += 28;
        if (inTitle) score += 20;
      }
      if (matchedTokens === qTokens.length) score += 35;

      // Penalize unrequested alternate versions (e.g. "(sad version)", "(remix)", "(cover)")
      for (const vw of variantWords) {
        if (tNorm.includes(vw) && !qNorm.includes(vw)) {
          score -= 22;
        }
      }

      // Slight preference for clean exact original title (shorter length without parentheses)
      if (!/[(\[]/.test(r.trackName || '')) score += 10;
      score -= Math.max(0, (r.trackName || '').length - 12) * 0.25;

      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }

    const cover1200 = best.artworkUrl100
      ? best.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1200x1200bb.')
      : '';
    const relYear = best.releaseDate ? new Date(best.releaseDate).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }) : '';
    return {
      title: best.trackName || '',
      artists: best.artistName || '',
      album: best.collectionName || '',
      collectionId: best.collectionId || null,
      storefront: best.country ? String(best.country).toLowerCase().slice(0, 2) : 'us',
      trackNumber: best.trackNumber || null,
      releaseDate: relYear,
      durationMs: best.trackTimeMillis || 180000,
      genre: best.primaryGenreName || '',
      appleMusicUrl: best.trackViewUrl || '',
      artwork: cover1200
        ? { albumCover: cover1200, squarePoster: cover1200, tallPoster: cover1200 }
        : null,
    };
  }

  /**
   * Fetches official Apple Music HLS animated artwork (`motionDetailSquare` &
   * `motionDetailTall`) through our Vercel edge-cached `/api/artwork` endpoint.
   */
  async function fetchAnimatedArtwork(albumId, storefront = 'us') {
    if (!albumId) return null;
    try {
      const apiBase = (window.UNSAID_CONFIG && window.UNSAID_CONFIG.artworkApi) || '/api/artwork';
      const url = `${apiBase}?albumId=${encodeURIComponent(albumId)}&storefront=${encodeURIComponent(storefront || 'us')}`;
      const raw = await fetchTextWithTimeout(url, 8000);
      const data = JSON.parse(raw);
      return data && data.found ? data : null;
    } catch (_) {
      return null;
    }
  }

  function extractYouTubeId(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    const patterns = [
      /[?&]v=([A-Za-z0-9_-]{11})/,
      /youtu\.be\/([A-Za-z0-9_-]{11})/,
      /youtube\.com\/shorts\/([A-Za-z0-9_-]{11})/,
      /youtube\.com\/embed\/([A-Za-z0-9_-]{11})/,
      /youtube\.com\/live\/([A-Za-z0-9_-]{11})/,
    ];
    for (const rx of patterns) {
      const m = s.match(rx);
      if (m) return m[1];
    }
    return '';
  }

  function extractSpotifyId(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    const m = s.match(/track\/([A-Za-z0-9]{22})/);
    if (m) return m[1];
    if (/^[A-Za-z0-9]{22}$/.test(s)) return s;
    return '';
  }

  function cleanSongQuery(rawTitle, authorName) {
    let t = String(rawTitle || '')
      .replace(/\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|visualizer|lyric\s*video|hd|4k|mv)|pseudo\s*audio|lyrics?|audio|visualizer|music\s*video|hd|4k|explicit|clean|m\/v|topic)\s*[\)\]]/gi, '')
      .replace(/\s*\|.*$/, '')
      .replace(/\s+/g, ' ')
      .trim();

    let a = String(authorName || '')
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/VEVO$/i, '')
      .trim();

    if (t.includes(' - ')) {
      return t.replace(' - ', ' ');
    }
    return a && !norm(t).includes(norm(a)) ? `${t} ${a}` : t;
  }

  async function resolveYouTubeTitle(videoId) {
    if (!videoId) return null;
    try {
      const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
      const raw = await fetchTextWithTimeout(url, 6000);
      const json = JSON.parse(raw);
      return {
        rawTitle: json.title || '',
        authorName: json.author_name || '',
        query: cleanSongQuery(json.title || '', json.author_name || ''),
        thumbnail: json.thumbnail_url || '',
      };
    } catch (_) {
      return null;
    }
  }

  window.LyricsProviders = {
    fetchLiveLyrics,
    fetchTrackMetadata,
    fetchAnimatedArtwork,
    resolveYouTubeTitle,
    extractYouTubeId,
    extractSpotifyId,
    cleanSongQuery,
    parseTTML,
  };
})();
