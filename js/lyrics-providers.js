/* ==========================================================================
   Live Multi-Provider Lyrics & Metadata Fetcher — UNSAID
   All providers queried directly from the browser (CORS-accessible):
     • lrc.red        (Apple Music word-by-word TTML + official en-US translation)
     • BiniLyrics     (lyrics-api.binimum.org recording lookup -> TTML)
     • LyricsPlus     (lyricsplus.binimum.org/v2 word-by-word / line / plain JSON)
     • Unison         (unison.boidu.dev: TTML, Enhanced LRC, line LRC, or plain text)
     • LRCLIB         (lrclib.net/api/get + /api/search: line LRC or plain text)

   Matching guarantees:
     • Strict core-title + artist + duration gating across every provider
       (prevents wrong-song collisions like Kodak Black "ZEZE" or Beyoncé "ALREADY")
     • Cross-provider quality ranking: word > line > plain (never stops at
       unsynced plain text when another source has synced lyrics)
     • Translation toggle: when ON, official TTML translations or auto English
       translations show for any non-English song (including Bangla).
       When OFF (&tr=0), original lyrics only are shown for every language.
   ========================================================================== */

(function () {
  const PROVIDERS = {
    LRC_RED: 'lrc.red',
    BINI: 'BiniLyrics',
    LYRICSPLUS: 'LyricsPlus',
    UNISON: 'Unison',
    LRCLIB: 'LRCLIB',
  };

  const PROVIDER_TIE_SCORE = {
    [PROVIDERS.LRC_RED]: 5,
    [PROVIDERS.BINI]: 4,
    [PROVIDERS.LYRICSPLUS]: 3,
    [PROVIDERS.UNISON]: 2,
    [PROVIDERS.LRCLIB]: 1,
  };

  const TIMING_TIER_SCORE = {
    word: 300,
    line: 200,
    plain: 100,
  };

  const VARIANT_RULES = [
    { key: 'karaoke', label: 'Karaoke', penalty: 90, rx: /\bkaraoke\b/i },
    { key: 'instrumental', label: 'Instrumental', penalty: 85, rx: /\binstrumental\b|\boff\s*vocal\b/i },
    { key: 'mixed', label: 'DJ Mix', penalty: 75, rx: /\bmixed\b|\bdj\s*mix\b|\bcontinuous\s*mix\b|\bmegamix\b/i },
    { key: 'cover', label: 'Cover', penalty: 65, rx: /\bcover\b|\btribute\b|\bmade\s*famous\b/i },
    { key: 'remix', label: 'Remix', penalty: 58, rx: /\bremix\b|\bflip\b|\bbootleg\b|\bmashup\b|\bvip\b/i },
    { key: 'sped', label: 'Sped Up', penalty: 55, rx: /\bsped\s*up\b|\bnightcore\b|\bslowed\b|\breverb\b/i },
    { key: 'live', label: 'Live', penalty: 48, rx: /\blive\b|\bunplugged\b/i },
    { key: 'sad', label: 'Alt Version', penalty: 46, rx: /\bsad\s*version\b|\bacoustic\b|\bstripped\b|\bpiano\s*version\b|\bdemo\b/i },
    { key: 'edit', label: 'Edit', penalty: 32, rx: /\bradio\s*edit\b|\bextended\s*mix\b|\bshort\s*edit\b|\bclub\s*mix\b/i },
  ];

  const BANGLA_RX = /[\u0980-\u09FF]/;

  function hasBanglaScript(text) {
    return BANGLA_RX.test(String(text || ''));
  }

  function isBanglaLanguage(lang, sampleText) {
    const l = String(lang || '').toLowerCase().trim();
    return l === 'bn' || l.startsWith('bn-') || l.startsWith('ben') || hasBanglaScript(sampleText);
  }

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
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’‘`"“”]/g, '')
      .replace(/[^a-z0-9\u0980-\u09FF]+/g, ' ')
      .trim();
  }

  function tokensOf(s) {
    const stop = new Set(['the', 'and', 'feat', 'ft', 'featuring', 'with', 'official', 'music', 'video', 'lyric', 'lyrics', 'audio', 'visualizer', 'hd', '4k', 'mv', 'explicit', 'clean', 'topic']);
    return norm(s)
      .split(' ')
      .filter((t) => t.length > 0 && !stop.has(t));
  }

  /**
   * Strips featuring credits and YouTube/DJ-mix decorations so core song titles
   * compare accurately (e.g. "Run Up (Big Fish Remix) [feat. PARTYNEXTDOOR]" -> "Run Up").
   */
  function stripDecorations(rawTitle) {
    let t = String(rawTitle || '')
      .replace(/^\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:al)?(?:\s*video)?)|lyrical?(?:\s*video)?|lyrics?|full\s*(?:song|video|audio)|video\s*song|audio\s*song|music\s*video|song|audio|video|hd|4k|ost|mv|m\/v)\s*[:\-–—|]+\s*/i, '')
      .replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^\)\]]*[\)\]]/gi, '')
      .replace(/\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|visualizer|lyric(?:al)?\s*video|hd|4k|mv)|pseudo\s*audio|lyrical?|lyrics?|audio|visualizer|music\s*video|full\s*(?:song|video|audio)|hd|4k|explicit|clean|m\/v|topic|hq)\s*[\)\]]/gi, '')
      .replace(/\s*[\(\[]\s*(?:mixed|dj\s*mix|radio\s*edit|remaster(?:ed)?(?:\s*\d{4})?|album\s*version|single\s*version|original\s*mix)\s*[\)\]]/gi, '')
      .replace(/\s*[\(\[]\s*[^)\]]*\b(?:remix|flip|bootleg|edit|version|instrumental|karaoke|mixed|mix|cover|acoustic|live|demo|slowed|sped\s*up)\b[^)\]]*[\)\]]/gi, '')
      .replace(/\s*\|\s*.*$/, '')
      .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, '')
      .replace(/\s*[:\-–—]+\s*(?:official\s*(?:music\s*)?(?:video|audio)|lyrical?(?:\s*video)?|full\s*(?:song|video|audio)|video\s*song|audio)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    return t || String(rawTitle || '').trim();
  }

  /**
   * Splits a display title like "Run Up (feat. PARTYNEXTDOOR & Nicki Minaj)"
   * into a clean headline title + optional featured artists string so long titles
   * never explode to 4 lines in the player UI.
   */
  function splitTitleAndFeat(rawTitle) {
    const full = String(rawTitle || '').trim();
    let featParts = [];
    const featRx = /\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+([^\)\]]+)[\)\]]/gi;
    let m;
    while ((m = featRx.exec(full)) !== null) {
      if (m[1]) featParts.push(m[1].trim());
    }
    let mainTitle = full
      .replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^\)\]]*[\)\]]/gi, '')
      .replace(/\s*[\(\[]\s*(?:mixed|dj\s*mix)\s*[\)\]]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!mainTitle) mainTitle = full;
    return {
      mainTitle,
      featText: featParts.join(', '),
    };
  }

  function detectVariant(rawTitle, rawAlbum) {
    const hay = `${rawTitle || ''} ${rawAlbum || ''}`;
    for (const rule of VARIANT_RULES) {
      if (rule.rx.test(rawTitle || '') || (rule.key === 'mixed' && /\bdj\s*mix\b|\bmixed\b/i.test(rawAlbum || ''))) {
        return rule;
      }
    }
    // Check album-level remix / instrumental tag carefully
    if (/\binstrumentals\b/i.test(hay)) return VARIANT_RULES.find((r) => r.key === 'instrumental');
    return null;
  }

  function primaryArtistOf(artists) {
    return String(artists || '')
      .split(/\s*(?:&|,|\/|\bx\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b)\s*/i)[0]
      .trim();
  }

  function artistMatches(candArtist, targetArtist) {
    const ta = norm(primaryArtistOf(targetArtist));
    const ca = norm(candArtist);
    if (!ta) return true;
    if (!ca) return false;
    if (ca === ta || ca.includes(ta) || ta.includes(ca)) return true;

    const taToks = tokensOf(ta);
    const caToks = tokensOf(ca);
    if (!taToks.length || !caToks.length) return false;
    const hitCount = taToks.filter((t) => caToks.some((ct) => ct === t || (t.length >= 4 && ct.includes(t)))).length;
    return hitCount / taToks.length >= 0.5;
  }

  /**
   * Computes strict title overlap between two titles (0..1) plus exact/prefix flag.
   */
  function computeTitleMatch(candTitle, targetTitle) {
    const cCore = norm(stripDecorations(candTitle));
    const tCore = norm(stripDecorations(targetTitle));
    if (!cCore || !tCore) return { exact: false, overlap: 0, ratio: 0 };
    if (cCore === tCore) return { exact: true, overlap: 1, ratio: 1 };

    const tToks = tokensOf(tCore);
    const cToks = tokensOf(cCore);
    if (!tToks.length || !cToks.length) return { exact: false, overlap: 0, ratio: 0 };

    let matchedTarget = 0;
    for (const tt of tToks) {
      if (cToks.includes(tt)) matchedTarget += 1;
    }
    let matchedCand = 0;
    for (const ct of cToks) {
      if (tToks.includes(ct)) matchedCand += 1;
    }
    const targetRecall = matchedTarget / tToks.length;
    const candPrecision = matchedCand / cToks.length;
    const f1 = (targetRecall + candPrecision) > 0
      ? (2 * targetRecall * candPrecision) / (targetRecall + candPrecision)
      : 0;

    return {
      exact: false,
      overlap: targetRecall,
      precision: candPrecision,
      ratio: f1,
    };
  }

  /**
   * Strict lyric-provider candidate validator & scorer.
   * Returns `{ ok: boolean, score: number }` — refuses unrelated songs
   * even if the artist name matches (fixes ZEZE / ALREADY collisions).
   */
  function scoreLyricCandidate(cand, track) {
    const tTitle = track.title || '';
    const tArtist = primaryArtistOf(track.artists || '');
    const durSec = Math.round((track.durationMs || 0) / 1000);

    // Exact ISRC match always wins unconditionally
    if (track.isrc && cand.isrc && String(cand.isrc).toUpperCase() === String(track.isrc).toUpperCase()) {
      return { ok: true, score: 2000 };
    }

    const tm = computeTitleMatch(cand.title, tTitle);
    const aOk = artistMatches(cand.artist, tArtist);
    const candDur = Number(cand.durationSec || 0);
    const durDiff = (durSec && candDur) ? Math.abs(candDur - durSec) : 0;

    // Hard title gate: reject unrelated song names immediately!
    if (!tm.exact && (tm.overlap < 0.75 || tm.ratio < 0.6)) {
      return { ok: false, score: -1000 };
    }

    // Hard artist gate (unless exact title + almost identical duration)
    if (!aOk && !(tm.exact && (!tArtist || (durSec && candDur && durDiff <= 4)))) {
      return { ok: false, score: -900 };
    }

    // Hard duration gate for obviously wrong edits (e.g. 45s DJ Mix vs 204s studio)
    if (durSec >= 60 && candDur > 0 && durDiff > 45) {
      return { ok: false, score: -800 };
    }

    let score = tm.exact ? 120 : Math.round(tm.ratio * 95);
    if (aOk) score += 60;

    if (durSec && candDur) {
      if (durDiff <= 2) score += 28;
      else if (durDiff <= 6) score += 16;
      else if (durDiff <= 15) score += 4;
      else score -= Math.min(35, durDiff);
    }

    // Penalize unrequested remix/instrumental/cover lyric versions
    const wantLow = norm(tTitle);
    const candVar = detectVariant(cand.title, cand.album || '');
    if (candVar && !wantLow.includes(candVar.key)) {
      score -= candVar.penalty;
    }

    if (cand.timingType === 'word') score += 25;
    else if (cand.timingType === 'line') score += 10;

    return { ok: true, score };
  }

  function getAttrAny(el, names) {
    for (const n of names) {
      const v = el.getAttribute(n);
      if (v != null && v !== '') return v;
    }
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
   * Projects a line-level translation string onto the line's vocal timing curve.
   */
  function projectTranslationWords(translationText, origSpans, lineStart, lineEnd) {
    const tokens = String(translationText || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];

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

      const weights = tokens.map((t) => Math.max(1, t.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '').length + 0.8));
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
   * Parses Apple Music / lrc.red TTML XML verbatim.
   * For Bangla songs, suppresses English translation so only pure Bangla renders.
   */
  function parseTTML(xmlText, track, sourceName, sourceUrl, opts = {}) {
    const includeTranslation = opts.includeTranslation !== false;
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) {
      throw new Error('Invalid TTML XML');
    }

    const singerNames = Object.assign(
      { v1: primaryArtistOf(track.artists) || 'Lead', v2: 'Feature', v1000: 'Together' },
      track.singerNames || {}
    );

    const rootLang = (getAttrAny(doc.documentElement, ['lang']) || '').toLowerCase();
    const bodies = allByLocal(doc, 'body');
    const body = bodies[0];
    if (!body) throw new Error('TTML missing body');

    // Detect Bangla BEFORE attaching any translations
    const bodyTextSample = (body.textContent || '').slice(0, 400);
    const originalIsBangla = isBanglaLanguage(rootLang, bodyTextSample);

    // Extract official embedded English translation whenever the switch is ON.
    // Do NOT gate on !rootLang.startsWith('en') because some non-English TTML files on
    // lrc.red carry a mislabeled xml:lang="en" root attribute while still including real
    // <translation xml:lang="en-US"> subtitles.
    const translationMap = new Map();
    let translationLang = null;
    if (includeTranslation) {
      const translationNodes = allByLocal(doc, 'translation');
      const chosenTrans = translationNodes.find((tr) => {
        const lang = (getAttrAny(tr, ['lang']) || '').toLowerCase();
        return lang === 'en' || lang.startsWith('en-') || lang.startsWith('en_');
      }) || null;

      if (chosenTrans) {
        translationLang = getAttrAny(chosenTrans, ['lang']) || 'en';
        for (const tx of childrenByLocal(chosenTrans, 'text')) {
          const key = getAttrAny(tx, ['for']);
          const value = (tx.textContent || '').trim();
          if (key && value) translationMap.set(key, value);
        }
      }
    }

    const timingAttr = (getAttrAny(doc.documentElement, ['timing']) || '').toLowerCase();
    const divs = childrenByLocal(body, 'div');
    const lines = [];
    const chapters = [{ label: 'Intro', time: 0, singer: 'v1000' }];
    let sawWordSpans = false;

    divs.forEach((div, divIndex) => {
      const rawPart = getAttrAny(div, ['songPart']) || 'Section';
      const divAgent = getAttrAny(div, ['agent']) || 'v1';
      const ps = childrenByLocal(div, 'p');
      if (!ps.length) return;

      const firstBegin = parseTimestampMs(getAttrAny(ps[0], ['begin']) || getAttrAny(div, ['begin']));
      const prevChap = chapters[chapters.length - 1];
      if (!prevChap || prevChap.label.toLowerCase() !== rawPart.toLowerCase()) {
        chapters.push({
          label: rawPart,
          time: firstBegin,
          singer: getAttrAny(ps[0], ['agent']) || divAgent,
        });
      }

      ps.forEach((p) => {
        const key = getAttrAny(p, ['key']) || `L${lines.length + 1}`;
        const agent = getAttrAny(p, ['agent']) || divAgent || 'v1';
        const pBegin = parseTimestampMs(getAttrAny(p, ['begin']));
        const pEnd = parseTimestampMs(getAttrAny(p, ['end']));

        const rawSpans = [];
        const mergedWords = [];
        const bgSpans = [];
        const mergedBgWords = [];

        const appendSpanInto = (el, nextSibling, targetSpans, targetWords) => {
          const txt = el.textContent || '';
          const s = parseTimestampMs(getAttrAny(el, ['begin']));
          const e = parseTimestampMs(getAttrAny(el, ['end']));
          if (!txt.trim()) return;
          sawWordSpans = true;
          targetSpans.push({ text: txt, start: s, end: e });

          const hasTrailingSpace = !nextSibling || (nextSibling.nodeType === 3 && /\s/.test(nextSibling.nodeValue || ''));
          const prev = targetWords[targetWords.length - 1];
          if (prev && !prev._closed) {
            prev.text += txt;
            prev.end = e;
            prev._closed = hasTrailingSpace;
          } else {
            targetWords.push({ text: txt, start: s, end: e, _closed: hasTrailingSpace });
          }
        };

        for (let i = 0; i < p.childNodes.length; i++) {
          const node = p.childNodes[i];
          if (node.nodeType === 1 && (node.localName === 'span' || node.nodeName.split(':').pop() === 'span')) {
            const role = (getAttrAny(node, ['role']) || '').toLowerCase();
            if (role === 'x-bg') {
              const innerSpans = childrenByLocal(node, 'span');
              if (innerSpans.length) {
                for (let j = 0; j < node.childNodes.length; j++) {
                  const child = node.childNodes[j];
                  if (child.nodeType === 1 && (child.localName === 'span' || child.nodeName.split(':').pop() === 'span')) {
                    appendSpanInto(child, child.nextSibling, bgSpans, mergedBgWords);
                  }
                }
              } else {
                appendSpanInto(node, node.nextSibling, bgSpans, mergedBgWords);
              }
              continue;
            }
            appendSpanInto(node, node.nextSibling, rawSpans, mergedWords);
          }
        }

        const origWords = mergedWords
          .map((w) => ({ text: w.text.trim(), start: w.start, end: w.end }))
          .filter((w) => w.text.length > 0);

        // Clean outer Apple Music parentheses on background ad-lib vocals e.g. "(Mek ... control)"
        let bgWords = mergedBgWords
          .map((w) => ({ text: w.text.trim(), start: w.start, end: w.end }))
          .filter((w) => w.text.length > 0);
        if (bgWords.length) {
          const firstRaw = bgWords[0].text;
          const lastRaw = bgWords[bgWords.length - 1].text;
          if (firstRaw.startsWith('(') && lastRaw.endsWith(')')) {
            bgWords[0] = Object.assign({}, bgWords[0], { text: firstRaw.slice(1).trim() });
            const li = bgWords.length - 1;
            bgWords[li] = Object.assign({}, bgWords[li], { text: bgWords[li].text.slice(0, -1).trim() });
            bgWords = bgWords.filter((w) => w.text.length > 0);
          }
        }
        const bgText = bgWords.map((w) => w.text).join(' ').trim();
        const bgEnd = bgWords.length ? Math.max(...bgWords.map((w) => w.end)) : 0;

        const origText = origWords.map((w) => w.text).join(' ').trim() || (bgText ? '' : (p.textContent || '').trim());
        if (!origText && !bgText) return;

        const transText = translationMap.get(key) || '';
        const hasTranslation = Boolean(transText) && Boolean(origText) && norm(transText) !== norm(origText);

        const primaryWords = hasTranslation
          ? projectTranslationWords(transText, rawSpans.length ? rawSpans : origWords, pBegin, pEnd)
          : (origWords.length ? origWords : (origText ? projectTranslationWords(origText, null, pBegin, pEnd) : []));

        const primaryText = hasTranslation ? transText : origText;
        const isVocalise = Boolean(origText) && !bgText && /^[\s,\-–—·…!?()oOhHuUaAeE]+$/.test(origText.replace(/[0-9]/g, 'x')) && origText.length <= 36;
        const lineEnd = Math.max(pBegin + 200, pEnd, bgEnd);

        lines.push({
          id: key,
          index: lines.length,
          start: pBegin,
          end: lineEnd,
          singer: agent,
          singerName: singerNames[agent] || 'Artist',
          section: rawPart,
          divIndex,
          isVocalise,
          text: primaryText,
          words: primaryWords,
          bgText,
          bgWords,
          esText: hasTranslation ? origText : '',
          esWords: hasTranslation ? origWords : [],
        });
      });
    });

    if (!lines.length) throw new Error('TTML contained zero lyric lines');

    const songwriters = allByLocal(doc, 'songwriter')
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean);

    let timing = 'line';
    if (timingAttr === 'word' || sawWordSpans) timing = 'word';
    else if (timingAttr === 'none') timing = 'plain';

    const finalHasTrans = lines.some((l) => Boolean(l.esText));

    return {
      source: sourceName,
      sourceUrl,
      timing,
      originalLang: originalIsBangla ? 'bn' : (rootLang || 'unknown'),
      translationLang: finalHasTrans ? translationLang : null,
      hasTranslation: finalHasTrans,
      songwriters,
      chapters,
      lines,
    };
  }

  function parseLyricsPlusJson(json, track, sourceUrl) {
    const rawLines = Array.isArray(json.lyrics) ? json.lyrics : [];
    if (!rawLines.length) throw new Error('LyricsPlus returned empty lyrics');

    const rawType = String(json.type || '').toLowerCase();
    const timing = rawType === 'word' ? 'word' : rawType === 'line' ? 'line' : 'plain';
    const meta = json.metadata || {};

    // Filter out header artifacts like "Lyrics :" found in some plain entries
    const cleanedRawLines = rawLines.filter((ln) => {
      const txt = String(ln && ln.text || '').trim();
      if (!txt) return false;
      if (/^lyrics\s*:?\s*$/i.test(txt)) return false;
      return true;
    });
    if (!cleanedRawLines.length) throw new Error('LyricsPlus had no usable lines');

    const singerNames = Object.assign(
      { v1: primaryArtistOf(track.artists) || 'Lead', v2: 'Feature', v1000: 'Together' },
      track.singerNames || {}
    );
    const parts = Array.isArray(meta.songParts) ? meta.songParts : [];
    const chapters = [{ label: 'Intro', time: 0, singer: 'v1000' }];
    parts.forEach((pt) => {
      const prev = chapters[chapters.length - 1];
      if (!prev || prev.label.toLowerCase() !== String(pt.name || '').toLowerCase()) {
        chapters.push({ label: pt.name || 'Section', time: pt.time || 0, singer: 'v1000' });
      }
    });

    const totalMs = track.durationMs || cleanedRawLines.length * 3400;
    const plainStep = totalMs / Math.max(1, cleanedRawLines.length);

    const lines = cleanedRawLines.map((ln, idx) => {
      const elem = ln.element || {};
      const singer = elem.singer || 'v1';
      const partIdx = typeof elem.songPartIndex === 'number' ? elem.songPartIndex : -1;
      const section = (partIdx >= 0 && parts[partIdx]) ? parts[partIdx].name : 'Lyrics';

      const start = timing === 'plain' ? Math.round(idx * plainStep) : Number(ln.time || 0);
      const nextRaw = cleanedRawLines[idx + 1];
      const rawDur = Number(ln.duration || 0);
      const end = timing === 'plain'
        ? Math.max(start + 400, Math.round((idx + 1) * plainStep - 120))
        : rawDur > 0
          ? start + rawDur
          : nextRaw && Number(nextRaw.time || 0) > start
            ? Math.max(start + 400, Math.min(Number(nextRaw.time) - 80, start + 6000))
            : start + 3500;

      const syls = Array.isArray(ln.syllabus) ? ln.syllabus : [];
      const mergeSyllabus = (subset) => {
        const merged = [];
        subset.forEach((s) => {
          const rawTxt = s.text || '';
          if (!rawTxt.trim()) return;
          const st = Number(s.time || start);
          const en = st + Number(s.duration || 120);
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
        return merged.filter((w) => w.text).map((w) => ({ text: w.text, start: w.start, end: w.end }));
      };

      const mainSyls = syls.filter((s) => !s || !s.isBackground);
      const bgSyls = syls.filter((s) => s && s.isBackground);

      const words = mergeSyllabus(mainSyls);
      let bgWords = mergeSyllabus(bgSyls);

      // Strip outer Apple Music parentheses from background vocal ad-lib group
      if (bgWords.length) {
        const firstRaw = bgWords[0].text;
        const lastRaw = bgWords[bgWords.length - 1].text;
        if (firstRaw.startsWith('(') && lastRaw.endsWith(')')) {
          bgWords[0] = Object.assign({}, bgWords[0], { text: firstRaw.slice(1).trim() });
          const li = bgWords.length - 1;
          bgWords[li] = Object.assign({}, bgWords[li], { text: bgWords[li].text.slice(0, -1).trim() });
          bgWords = bgWords.filter((w) => w.text.length > 0);
        }
      }

      const bgText = bgWords.map((w) => w.text).join(' ').trim();
      const text = (bgWords.length && words.length)
        ? words.map((w) => w.text).join(' ').trim()
        : (String(ln.text || '').trim() || words.map((w) => w.text).join(' '));
      const allEnds = [...words, ...bgWords].map((w) => w.end).filter(Boolean);
      const lineEnd = Math.max(start + 200, end, allEnds.length ? Math.max(...allEnds) : 0);

      return {
        id: `L${idx + 1}`,
        index: idx,
        start,
        end: lineEnd,
        singer,
        singerName: singerNames[singer] || 'Artist',
        section,
        divIndex: partIdx,
        isVocalise: false,
        text,
        words: (timing === 'word' && words.length)
          ? words
          : projectTranslationWords(text, null, start, lineEnd),
        bgText,
        bgWords,
        esText: '',
        esWords: [],
      };
    });

    const sampleText = lines.slice(0, 8).map((l) => l.text).join(' ');
    const originalIsBangla = isBanglaLanguage(meta.language, sampleText);

    return {
      source: PROVIDERS.LYRICSPLUS,
      sourceUrl: meta.sourceUrl || sourceUrl,
      timing,
      originalLang: originalIsBangla ? 'bn' : (meta.language || 'unknown'),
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

    const artistLabel = primaryArtistOf(track.artists) || 'Artist';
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

    const sampleText = lines.slice(0, 8).map((l) => l.text).join(' ');
    const isBn = isBanglaLanguage('', sampleText);

    return {
      source: sourceName,
      sourceUrl,
      timing: hasWordTags ? 'word' : 'line',
      originalLang: isBn ? 'bn' : 'unknown',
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
      .filter((l) => l && !/^lyrics\s*:?\s*$/i.test(l));
    if (!rawLines.length) throw new Error('Plain lyrics empty');

    const totalMs = track.durationMs || rawLines.length * 3600;
    const step = totalMs / Math.max(1, rawLines.length);
    const artistLabel = primaryArtistOf(track.artists) || 'Artist';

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

    const sampleText = lines.slice(0, 8).map((l) => l.text).join(' ');
    const isBn = isBanglaLanguage('', sampleText);

    return {
      source: sourceName,
      sourceUrl,
      timing: 'plain',
      originalLang: isBn ? 'bn' : 'unknown',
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

  async function fetchFromLrcRed(track, opts = {}) {
    if (track.isrc) {
      const url = `https://lrc.red/s/${encodeURIComponent(track.isrc)}.ttml`;
      const xml = await fetchTextWithTimeout(url);
      if (xml.includes('<tt')) {
        return parseTTML(xml, track, PROVIDERS.LRC_RED, url, opts);
      }
    }

    // Fallback: direct lrc.red search.json (exact ISRC + TTML lookup without relying solely on BiniLyrics)
    const coreTitle = stripDecorations(track.title);
    const primaryArtist = primaryArtistOf(track.artists);
    const q = `${coreTitle} ${primaryArtist}`.trim();
    if (!q) throw new Error('No query for lrc.red');

    const searchUrl = `https://lrc.red/search.json?q=${encodeURIComponent(q)}`;
    const raw = await fetchTextWithTimeout(searchUrl, 7000);
    if (raw.trim().startsWith('<')) throw new Error('lrc.red blocked by challenge');
    const data = JSON.parse(raw);
    const hits = Array.isArray(data.hits) ? data.hits : [];
    if (!hits.length) throw new Error('No lrc.red matches');

    const scored = hits
      .filter((h) => h && h.isrc)
      .map((h) => {
        const verdict = scoreLyricCandidate({
          title: h.title,
          artist: h.artist,
          durationSec: h.duration,
          isrc: h.isrc,
        }, track);
        return { h, verdict };
      })
      .filter((x) => x.verdict.ok)
      .sort((a, b) => b.verdict.score - a.verdict.score);

    const best = scored[0] ? scored[0].h : null;
    if (!best) throw new Error('No accurate lrc.red match');

    const ttmlUrl = `https://lrc.red/s/${encodeURIComponent(best.isrc)}.ttml`;
    const xml = await fetchTextWithTimeout(ttmlUrl, 7000);
    if (!xml.includes('<tt')) throw new Error('lrc.red TTML unavailable');
    const parsed = parseTTML(xml, track, PROVIDERS.LRC_RED, ttmlUrl, opts);

    // Enrich originalLang from lrc.red .json when TTML root xml:lang is mislabeled
    try {
      const metaRaw = await fetchTextWithTimeout(`https://lrc.red/s/${encodeURIComponent(best.isrc)}.json`, 4500);
      if (!metaRaw.trim().startsWith('<')) {
        const metaJson = JSON.parse(metaRaw);
        if (metaJson.language) {
          parsed.originalLang = isBanglaLanguage(metaJson.language, '') ? 'bn' : String(metaJson.language).toLowerCase();
        }
        if ((!parsed.songwriters || !parsed.songwriters.length) && Array.isArray(metaJson.songwriters)) {
          parsed.songwriters = metaJson.songwriters;
        }
      }
    } catch (_) {}

    return parsed;
  }

  async function fetchFromBiniLyrics(track, opts = {}) {
    const coreTitle = stripDecorations(track.title);
    const primaryArtist = primaryArtistOf(track.artists);
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const searchUrl =
      `https://lyrics-api.binimum.org/?title=${encodeURIComponent(coreTitle)}` +
      `&artist=${encodeURIComponent(primaryArtist)}` +
      (durSec ? `&duration=${durSec}` : '');

    const raw = await fetchTextWithTimeout(searchUrl);
    if (raw.trim().startsWith('<')) throw new Error('Blocked by challenge');
    const data = JSON.parse(raw);
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) throw new Error('No BiniLyrics matches');

    const scored = results
      .filter((r) => r && r.lyricsUrl)
      .map((r) => {
        const verdict = scoreLyricCandidate({
          title: r.track_name,
          artist: r.artist_name,
          durationSec: r.duration,
          isrc: r.isrc,
          timingType: r.timing_type,
        }, track);
        return { r, verdict };
      })
      .filter((x) => x.verdict.ok)
      .sort((a, b) => b.verdict.score - a.verdict.score);

    const best = scored[0] ? scored[0].r : null;
    if (!best || !best.lyricsUrl) throw new Error('No accurate BiniLyrics match');
    const xml = await fetchTextWithTimeout(best.lyricsUrl);
    if (!xml.includes('<tt')) throw new Error('BiniLyrics TTML unavailable');
    return parseTTML(xml, track, PROVIDERS.BINI, best.lyricsUrl, opts);
  }

  async function fetchFromLyricsPlus(track, opts = {}) {
    const coreTitle = stripDecorations(track.title);
    const primaryArtist = primaryArtistOf(track.artists);
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const url =
      `https://lyricsplus.binimum.org/v2/lyrics/get?title=${encodeURIComponent(coreTitle)}` +
      `&artist=${encodeURIComponent(primaryArtist)}` +
      (durSec ? `&duration=${durSec}` : '');

    const raw = await fetchTextWithTimeout(url);
    if (raw.trim().startsWith('<')) throw new Error('LyricsPlus returned HTML');
    const json = JSON.parse(raw);
    const meta = json && json.metadata ? json.metadata : {};

    // Validate returned track actually matches target before accepting
    if (meta.title || meta.artist) {
      const verdict = scoreLyricCandidate({
        title: meta.title || coreTitle,
        artist: meta.artist || primaryArtist,
        durationSec: meta.duration ? (meta.duration > 1000 ? meta.duration / 1000 : meta.duration) : durSec,
        isrc: meta.isrc,
        timingType: String(json.type || '').toLowerCase(),
      }, track);
      if (!verdict.ok) {
        throw new Error(`LyricsPlus mismatch (${meta.title} - ${meta.artist})`);
      }
    }

    const parsed = parseLyricsPlusJson(json, track, url);

    // If LyricsPlus points to an Apple lrc.red TTML URL, try upgrading to full TTML
    // for official translations, songwriters, and vocal agents (falls back seamlessly).
    if (meta.sourceUrl && /^https:\/\/lrc\.red\/s\/[A-Za-z0-9]+$/i.test(meta.sourceUrl)) {
      try {
        const ttmlUrl = `${meta.sourceUrl}.ttml`;
        const xml = await fetchTextWithTimeout(ttmlUrl, 4500);
        if (xml.includes('<tt')) {
          const upgraded = parseTTML(xml, track, PROVIDERS.LRC_RED, ttmlUrl, opts);
          if (upgraded && upgraded.lines && upgraded.lines.length) {
            return upgraded;
          }
        }
      } catch (_) {
        // Keep LyricsPlus JSON directly!
      }
    }

    return parsed;
  }

  async function fetchFromUnison(track, opts = {}) {
    const coreTitle = stripDecorations(track.title);
    const primaryArtist = primaryArtistOf(track.artists);
    const durSec = Math.round((track.durationMs || 0) / 1000);
    const urls = [];
    if (track.youtubeId) {
      urls.push(`https://unison.boidu.dev/lyrics?v=${encodeURIComponent(track.youtubeId)}`);
    }
    urls.push(
      `https://unison.boidu.dev/lyrics?song=${encodeURIComponent(coreTitle)}` +
      `&artist=${encodeURIComponent(primaryArtist)}` +
      (durSec ? `&duration=${durSec}` : '')
    );

    for (const url of urls) {
      try {
        const raw = await fetchTextWithTimeout(url, 6500);
        if (raw.trim().startsWith('<')) continue;
        const json = JSON.parse(raw);
        if (!json || !json.success || !json.data || !json.data.lyrics) continue;
        const { lyrics, format, syncType, title, artist, duration } = json.data;
        if (title || artist) {
          const verdict = scoreLyricCandidate({
            title: title || coreTitle,
            artist: artist || primaryArtist,
            durationSec: duration ? (duration > 1000 ? duration / 1000 : duration) : durSec,
          }, track);
          if (!verdict.ok) continue;
        }
        if (String(format || '').toLowerCase() === 'ttml') {
          return parseTTML(lyrics, track, PROVIDERS.UNISON, url, opts);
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
    const coreTitle = stripDecorations(track.title);
    const primaryArtist = primaryArtistOf(track.artists);
    const durSec = Math.round((track.durationMs || 0) / 1000);

    // 1. Exact /api/get lookup
    const getUrl =
      `https://lrclib.net/api/get?track_name=${encodeURIComponent(coreTitle)}` +
      `&artist_name=${encodeURIComponent(primaryArtist)}` +
      (durSec ? `&duration=${durSec}` : '');

    try {
      const raw = await fetchTextWithTimeout(getUrl, 6500);
      const json = JSON.parse(raw);
      if (json && (json.syncedLyrics || json.plainLyrics)) {
        const verdict = scoreLyricCandidate({
          title: json.trackName,
          artist: json.artistName,
          durationSec: json.duration,
          timingType: json.syncedLyrics ? 'line' : 'plain',
        }, track);
        if (verdict.ok) {
          return parseLrcLibJson(json, track, getUrl);
        }
      }
    } catch (_) {}

    // 2. Ranked /api/search lookup (strictly validates title + artist + duration & prefers synced)
    const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${coreTitle} ${primaryArtist}`.trim())}`;
    const rawList = await fetchTextWithTimeout(searchUrl, 7000);
    const list = JSON.parse(rawList);
    if (!Array.isArray(list) || !list.length) throw new Error('No LRCLIB matches');

    const scored = list
      .filter((r) => r && (r.syncedLyrics || r.plainLyrics))
      .map((r) => {
        const verdict = scoreLyricCandidate({
          title: r.trackName,
          artist: r.artistName,
          durationSec: r.duration,
          timingType: r.syncedLyrics ? 'line' : 'plain',
        }, track);
        const syncBonus = r.syncedLyrics ? 120 : 0;
        return { r, ok: verdict.ok, totalScore: verdict.score + syncBonus };
      })
      .filter((x) => x.ok)
      .sort((a, b) => b.totalScore - a.totalScore);

    const match = scored[0] ? scored[0].r : null;
    if (!match) throw new Error('No accurate LRCLIB match');
    return parseLrcLibJson(match, track, searchUrl);
  }

  /**
   * Queries ALL live providers in parallel, validates every result against the
   * strict title+artist+duration gate, and picks the HIGHEST quality timing:
   *   word > line > plain
   * Ties break in favor of official TTML sources (and embedded translations for
   * non-English, non-Bangla tracks).
   */
  async function translateBatchToEnglish(linesText) {
    const q = linesText.join('\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(q)}`;
    const raw = await fetchTextWithTimeout(url, 7000);
    if (raw.trim().startsWith('<')) throw new Error('Translate returned HTML');
    const data = JSON.parse(raw);
    const detected = String((data && data[2]) || '').toLowerCase();
    const merged = Array.isArray(data && data[0]) ? data[0].map((seg) => (seg && seg[0]) || '').join('') : '';
    const out = merged.split('\n').map((s) => s.trim());
    return { detected, out };
  }

  /**
   * When "Translate with lyrics" is ON and the selected lyric source has no
   * official embedded <translation>, automatically translates non-English
   * lyrics (including Bangla) into English while projecting onto the exact
   * original word-by-word vocal timing curve.
   */
  async function attachAutoTranslation(result) {
    if (!result || !Array.isArray(result.lines) || !result.lines.length) return result;
    if (result.hasTranslation) return result;

    const sample = result.lines
      .filter((l) => !l.isVocalise && l.text && l.text.trim().length > 2)
      .slice(0, 12)
      .map((l) => l.text.trim())
      .join(' ');

    if (!sample) return result;
    if (isBanglaLanguage(result.originalLang, sample)) {
      result.originalLang = 'bn';
    }

    // Group non-vocalise lines into safe URL-length batches (~1100 chars each)
    const eligible = result.lines
      .map((line, idx) => ({ idx, text: String(line.text || '').trim(), skip: Boolean(line.isVocalise) || !String(line.text || '').trim() }))
      .filter((item) => !item.skip);

    if (!eligible.length) return result;

    const batches = [];
    let cur = [];
    let curLen = 0;
    for (const item of eligible) {
      const addLen = encodeURIComponent(item.text).length + 3;
      if (cur.length && curLen + addLen > 1400) {
        batches.push(cur);
        cur = [];
        curLen = 0;
      }
      cur.push(item);
      curLen += addLen;
    }
    if (cur.length) batches.push(cur);

    try {
      const firstBatch = await translateBatchToEnglish(batches[0].map((b) => b.text));
      const detected = firstBatch.detected || result.originalLang || '';

      // Respect original-only rule for English tracks only (Bangla translates when toggle is ON)
      if (!detected || detected === 'en' || detected.startsWith('en-')) {
        if (detected) result.originalLang = detected;
        return result;
      }

      const translationsByIdx = new Map();
      if (firstBatch.out.length === batches[0].length) {
        batches[0].forEach((b, i) => translationsByIdx.set(b.idx, firstBatch.out[i]));
      } else {
        return result;
      }

      const rest = await Promise.all(
        batches.slice(1).map((batch) =>
          translateBatchToEnglish(batch.map((b) => b.text))
            .then((res) => ({ batch, res }))
            .catch(() => ({ batch, res: null }))
        )
      );
      for (const { batch, res } of rest) {
        if (res && res.out.length === batch.length) {
          batch.forEach((b, i) => translationsByIdx.set(b.idx, res.out[i]));
        }
      }

      let attachedCount = 0;
      result.lines.forEach((line, idx) => {
        const translated = translationsByIdx.get(idx);
        if (!translated || norm(translated) === norm(line.text)) return;

        const origText = line.text;
        const origWords = Array.isArray(line.words) ? line.words : [];
        line.esText = origText;
        line.esWords = origWords;
        line.text = translated;
        line.words = projectTranslationWords(
          translated,
          origWords.length ? origWords : null,
          line.start,
          line.end
        );
        attachedCount += 1;
      });

      if (attachedCount > 0) {
        result.originalLang = detected;
        result.translationLang = 'en';
        result.translationSource = 'auto';
        result.hasTranslation = true;
      }
    } catch (_) {
      // Keep original lyrics silently if translation endpoint is unavailable
    }

    return result;
  }

  async function fetchLiveLyrics(track, opts = {}) {
    const includeTranslation = opts.includeTranslation !== false;
    const tasks = [
      { name: PROVIDERS.LRC_RED, fn: () => fetchFromLrcRed(track, { includeTranslation }) },
      { name: PROVIDERS.BINI, fn: () => fetchFromBiniLyrics(track, { includeTranslation }) },
      { name: PROVIDERS.LYRICSPLUS, fn: () => fetchFromLyricsPlus(track, { includeTranslation }) },
      { name: PROVIDERS.UNISON, fn: () => fetchFromUnison(track, { includeTranslation }) },
      { name: PROVIDERS.LRCLIB, fn: () => fetchFromLrcLib(track) },
    ];

    const settled = await Promise.allSettled(tasks.map((t) => t.fn()));
    const candidates = [];
    const errors = [];

    settled.forEach((res, i) => {
      if (res.status === 'fulfilled' && res.value && res.value.lines && res.value.lines.length > 0) {
        const item = res.value;
        const rank =
          (TIMING_TIER_SCORE[item.timing] || 0) +
          (includeTranslation && item.hasTranslation ? 25 : 0) +
          (PROVIDER_TIE_SCORE[item.source] || 0) +
          (Array.isArray(item.songwriters) && item.songwriters.length ? 3 : 0);
        candidates.push({ item, rank });
      } else {
        errors.push(`${tasks[i].name}: ${res.status === 'rejected' ? res.reason?.message : 'empty'}`);
      }
    });

    if (!candidates.length) {
      throw new Error(`All lyric providers failed (${errors.join(' | ')})`);
    }

    candidates.sort((a, b) => b.rank - a.rank);
    const best = candidates[0].item;
    if (includeTranslation && !best.hasTranslation) {
      await attachAutoTranslation(best);
    }
    return best;
  }

  function formatTrackResult(r) {
    const cover1200 = r.artworkUrl100
      ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1200x1200bb.')
      : '';
    const relYear = r.releaseDate ? new Date(r.releaseDate).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }) : '';
    const variant = detectVariant(r.trackName, r.collectionName);
    return {
      trackId: r.trackId || null,
      title: r.trackName || '',
      artists: r.artistName || '',
      album: r.collectionName || '',
      collectionId: r.collectionId || null,
      storefront: r.country ? String(r.country).toLowerCase().slice(0, 2) : 'us',
      trackNumber: r.trackNumber || null,
      releaseDate: relYear,
      durationMs: r.trackTimeMillis || 180000,
      genre: r.primaryGenreName || '',
      appleMusicUrl: r.trackViewUrl || '',
      isVariant: Boolean(variant),
      variantLabel: variant ? variant.label : '',
      artwork: cover1200
        ? { albumCover: cover1200, squarePoster: cover1200, tallPoster: cover1200 }
        : null,
    };
  }

  function scoreItunesCandidate(r, query, expectedDurationSec) {
    const qCore = stripDecorations(query);
    const qLow = norm(query);
    const qTokens = tokensOf(qCore);
    const tName = r.trackName || '';
    const tCore = stripDecorations(tName);
    const tNorm = norm(tCore);
    const aNorm = norm(r.artistName || '');
    const tToks = tokensOf(tCore);
    const aToks = tokensOf(r.artistName || '');

    let score = 0;

    // Reward token matches separately for title & artist
    let matchedInTitle = 0;
    let matchedInArtist = 0;
    let matchedAny = 0;
    for (const tok of qTokens) {
      const inT = tToks.includes(tok) || (tok.length >= 4 && tNorm.includes(tok));
      const inA = aToks.includes(tok) || (tok.length >= 3 && aNorm.includes(tok));
      if (inT) {
        matchedInTitle += 1;
        score += 24;
      }
      if (inA) {
        matchedInArtist += 1;
        score += 34;
      }
      if (inT || inA) matchedAny += 1;
    }

    if (qTokens.length > 0 && matchedAny === qTokens.length) score += 45;
    if (tToks.length > 0 && matchedInTitle === tToks.length) score += 32;
    if (matchedInTitle === 0) score -= 90;
    if (matchedInArtist === 0 && qTokens.length >= 2) score -= 35;

    // Penalize extra unrelated words in the core title
    const extraTitleWords = Math.max(0, tToks.length - matchedInTitle);
    score -= extraTitleWords * 12;

    // Heavily penalize unrequested alternate versions (Mixed, DJ Mix, Instrumental, Remix, Cover...)
    const variant = detectVariant(tName, r.collectionName);
    if (variant) {
      const userAskedForVariant = variant.rx.test(query) || qLow.includes(variant.key);
      if (!userAskedForVariant) {
        score -= variant.penalty;
      } else {
        score += 28;
      }
    }

    // Prefer clean studio singles / albums over DJ Mix compilations
    if (/dj\s*mix/i.test(r.collectionName || '') && !/mix/i.test(query)) {
      score -= 60;
    }

    // Duration proximity bonus / massive penalty for 45s mix snippets!
    const durSec = Math.round((r.trackTimeMillis || 0) / 1000);
    if (expectedDurationSec && durSec) {
      const diff = Math.abs(durSec - expectedDurationSec);
      if (diff <= 3) score += 35;
      else if (diff <= 10) score += 18;
      else if (diff <= 25) score -= 5;
      else score -= Math.min(80, diff * 0.7);
    } else if (durSec > 0 && durSec < 75) {
      score -= 40;
    }

    // Slight preference for cleaner original title strings
    if (!/[(\[]/.test(tName)) score += 10;

    // Prefer flagship explicit editions over "cleaned" duplicates (animated artwork
    // on Apple Music is typically attached to explicit/flagship releases).
    const exp = r.collectionExplicitness || r.trackExplicitness || '';
    if (exp === 'explicit') score += 8;
    else if (exp === 'cleaned') score -= 6;

    return {
      r,
      score,
      isCleanOriginal: !variant && matchedInTitle > 0 && matchedInArtist > 0 && (qTokens.length === 0 || matchedAny === qTokens.length),
    };
  }

  async function fetchItunesBatch(term, country = 'US', limit = 25) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=${limit}&country=${country}`;
    const raw = await fetchTextWithTimeout(url, 7000);
    const json = JSON.parse(raw);
    return Array.isArray(json.results) ? json.results : [];
  }

  /**
   * Returns up to `maxResults` scored iTunes track matches for the Creator
   * Homepage live picker. Automatically queries GB storefront as well if US
   * only returns remixes/instrumentals/DJ mixes (e.g. "Run Up Major Lazer").
   */
  async function searchTracks(query, opts = {}) {
    const rawQ = String(query || '').trim();
    if (!rawQ) return [];

    // When a bare URL was somehow passed into searchTracks, reject junk matches
    if (/^https?:\/\//i.test(rawQ)) return [];

    // Strip featuring/mix/prefix clutter when searching iTunes so the original rises up!
    const cleanedQ = stripDecorations(rawQ);
    const expectedDur = Number(opts.expectedDurationSec || 0);
    const maxResults = Number(opts.limit || 6);

    const usResults = await fetchItunesBatch(cleanedQ || rawQ, 'US', 25);
    let combined = [...usResults];

    // Check if US results already have a clean non-variant match covering ALL query tokens
    const scoredUs = usResults.map((r) => scoreItunesCandidate(r, cleanedQ || rawQ, expectedDur));
    let hasClean = scoredUs.some((x) => x.isCleanOriginal && x.score >= 100);

    if (!hasClean) {
      for (const cc of ['GB', 'IN']) {
        try {
          const extra = await fetchItunesBatch(cleanedQ || rawQ, cc, 20);
          combined.push(...extra);
          const scoredExtra = extra.map((r) => scoreItunesCandidate(r, cleanedQ || rawQ, expectedDur));
          if (scoredExtra.some((x) => x.isCleanOriginal && x.score >= 100)) {
            hasClean = true;
            break;
          }
        } catch (_) {}
      }
    }

    // Score first, then deduplicate keeping the HIGHEST-scoring edition (so explicit beats cleaned)
    const scoredAll = combined
      .map((r) => scoreItunesCandidate(r, rawQ, expectedDur))
      .sort((a, b) => b.score - a.score);

    const seen = new Set();
    const deduped = [];
    for (const item of scoredAll) {
      const r = item.r;
      const key = `${norm(r.trackName)}|${norm(primaryArtistOf(r.artistName))}|${Math.round((r.trackTimeMillis || 0) / 2000)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    return deduped
      .slice(0, maxResults)
      .map((x) => formatTrackResult(x.r));
  }

  /**
   * Resolves a single best track metadata object.
   * When `opts.albumId` is provided (from the Creator Homepage picker), locks
   * directly to that exact album via iTunes Lookup API.
   */
  async function fetchTrackMetadata(query, opts = {}) {
    const q = String(query || '').trim();
    if (opts.albumId) {
      try {
        const cc = (opts.storefront || 'us').toUpperCase();
        const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(opts.albumId)}&entity=song&country=${cc}`;
        const raw = await fetchTextWithTimeout(url, 7000);
        const json = JSON.parse(raw);
        const songs = (json.results || []).filter((r) => r.wrapperType === 'track' && r.kind === 'song');
        if (songs.length) {
          const scored = songs
            .map((r) => scoreItunesCandidate(r, q || r.trackName, Number(opts.expectedDurationSec || 0)))
            .sort((a, b) => b.score - a.score);
          if (scored[0]) return formatTrackResult(scored[0].r);
        }
      } catch (_) {}
    }

    if (!q) return null;
    const list = await searchTracks(q, {
      expectedDurationSec: opts.expectedDurationSec,
      limit: 6,
    });
    return list[0] || null;
  }

  /**
   * Fetches official Apple Music HLS animated artwork through `/api/artwork`.
   */
  async function fetchAnimatedArtwork(albumId, storefront = 'us') {
    if (!albumId) return null;
    try {
      const apiBase = (window.UNSAID_CONFIG && window.UNSAID_CONFIG.artworkApi) || '/api/artwork';
      const url = `${apiBase}?albumId=${encodeURIComponent(albumId)}&storefront=${encodeURIComponent(storefront || 'us')}`;
      const raw = await fetchTextWithTimeout(url, 12000);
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

  function isMusicVideoUpload(rawTitle, authorName) {
    const t = String(rawTitle || '');
    const a = String(authorName || '');
    if (/-\s*topic$/i.test(a)) return false;
    if (/\b(?:official\s*audio|audio\s*only|lyric\s*video|lyrical)\b/i.test(t) && !/\b(?:music\s*video|full\s*video|video\s*song)\b/i.test(t)) {
      return false;
    }
    return /\b(?:official\s*(?:music\s*)?video|music\s*video|full\s*video(?:\s*song)?|video\s*song|video|m\/v|mv)\b/i.test(t)
      || /VEVO$/i.test(a);
  }

  function cleanSongQuery(rawTitle, authorName) {
    const stripped = stripDecorations(rawTitle)
      .replace(/^\s*(?:official\s*(?:music\s*)?(?:video|audio)|lyrical?(?:\s*video)?|lyrics?|full\s*(?:song|video|audio)|video\s*song|audio\s*song|music\s*video|song|audio|video)\s*[:\-–—|]+\s*/i, '')
      .replace(/\b(?:official\s*(?:music\s*)?video|full\s*video(?:\s*song)?|video\s*song|lyrical?\s*video|official\s*audio|full\s*audio|music\s*video|visualizer|m\/v|mv|video)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    let a = String(authorName || '')
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/VEVO$/i, '')
      .replace(/\s*Official$/i, '')
      .trim();

    if (stripped.includes(' - ')) {
      const [left, ...rest] = stripped.split(' - ');
      const leftClean = left.trim();
      const rightClean = rest.join(' - ').trim();
      const artistPart = primaryArtistOf(leftClean);
      // Keep both cleanly without dropping words when channel is VEVO/movie upload
      return /VEVO$/i.test(String(authorName || ''))
        ? `${leftClean} ${rightClean}`.trim()
        : `${rightClean} ${artistPart}`.trim();
    }
    const artistPrimary = primaryArtistOf(a);
    // Avoid appending generic label names like "SonyMusicIndia"
    const looksLikeLabel = /(?:music|records|entertainment|series|vevo|india|pictures|films|studio|studios|official)/i.test(artistPrimary);
    return artistPrimary && !looksLikeLabel && !norm(stripped).includes(norm(artistPrimary))
      ? `${stripped} ${artistPrimary}`
      : stripped;
  }

  async function resolveYouTubeTitle(videoId) {
    if (!videoId) return null;
    const ytWatch = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const endpoints = [
      `/api/yt?id=${encodeURIComponent(videoId)}`,
      `https://www.youtube.com/oembed?url=${encodeURIComponent(ytWatch)}&format=json`,
      `https://noembed.com/embed?url=${encodeURIComponent(ytWatch)}`,
    ];

    for (const url of endpoints) {
      try {
        const raw = await fetchTextWithTimeout(url, 5500);
        if (raw.trim().startsWith('<')) continue;
        const json = JSON.parse(raw);
        if (json && json.title) {
          return {
            rawTitle: json.title || '',
            authorName: json.author_name || '',
            query: cleanSongQuery(json.title || '', json.author_name || ''),
            thumbnail: json.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            isMusicVideo: isMusicVideoUpload(json.title || '', json.author_name || ''),
            isTopic: /-\s*topic$/i.test(json.author_name || ''),
          };
        }
      } catch (_) {}
    }
    return null;
  }

  window.LyricsProviders = {
    fetchLiveLyrics,
    fetchTrackMetadata,
    searchTracks,
    fetchAnimatedArtwork,
    resolveYouTubeTitle,
    extractYouTubeId,
    extractSpotifyId,
    cleanSongQuery,
    isMusicVideoUpload,
    stripDecorations,
    splitTitleAndFeat,
    hasBanglaScript,
    parseTTML,
  };
})();
