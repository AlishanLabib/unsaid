/* ==========================================================================
   Main Application Orchestrator — UNSAID
   • `/` (no song params)   -> Creator Homepage (paste YT link or search song)
   • `/?q=...&yt=...`       -> Live Animated Player + Word-by-Word Lyrics
   ========================================================================== */

(function () {
  const cfg = window.UNSAID_CONFIG || {};
  const data = window.SONG_DATA;
  const track = data.track;
  const urlParams = new URLSearchParams(window.location.search);

  const queryParam = (urlParams.get('q') || '').trim();
  const customYtRaw = (urlParams.get('yt') || urlParams.get('v') || '').trim();
  const customYt = window.LyricsProviders?.extractYouTubeId(customYtRaw) || customYtRaw;
  const customYt2Raw = (urlParams.get('yt2') || '').trim();
  const customYt2 = window.LyricsProviders?.extractYouTubeId(customYt2Raw) || customYt2Raw;
  const customSpRaw = (urlParams.get('sp') || '').trim();
  const customSp = window.LyricsProviders?.extractSpotifyId(customSpRaw) || customSpRaw;
  const customIsrc = (urlParams.get('isrc') || '').trim();
  const customGloss = (urlParams.get('gloss') || '').trim();
  const customAlbumId = (urlParams.get('albumId') || '').trim();
  const customStorefront = (urlParams.get('sf') || '').trim().toLowerCase().slice(0, 2);
  const customDurSec = Number(urlParams.get('dur') || 0) || 0;
  const trRaw = (urlParams.get('tr') || '').trim().toLowerCase();
  const showTranslation = !['0', 'false', 'off'].includes(trRaw);

  const isPlayerMode = Boolean(queryParam || customYt || customIsrc);
  document.body.dataset.page = isPlayerMode ? 'player' : 'home';

  // Toast helper (shared by both home & player)
  let toastTimer = null;
  const toastEl = document.getElementById('toast');
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2600);
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  // Shared Story / Manifesto Modal
  const storyModal = document.getElementById('storyModal');
  const storyBackdrop = document.getElementById('storyModalBackdrop');
  const btnOpenStory = document.getElementById('btnOpenStory');
  const btnStoryPill = document.getElementById('btnStoryPill');
  let onStoryCloseCallback = null;

  function openStoryModal() {
    const drawer = document.getElementById('sourceDrawer');
    if (drawer && !drawer.hidden) {
      drawer.classList.remove('is-open');
      document.getElementById('drawerBackdrop')?.classList.remove('is-open');
      drawer.hidden = true;
      const db = document.getElementById('drawerBackdrop');
      if (db) db.hidden = true;
    }
    document.body.classList.remove('controls-hidden');
    storyModal.hidden = false;
    storyBackdrop.hidden = false;
    btnOpenStory?.setAttribute('aria-expanded', 'true');
    btnStoryPill?.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => {
      storyModal.classList.add('is-open');
      storyBackdrop.classList.add('is-open');
    });
  }

  function closeStoryModal() {
    storyModal.classList.remove('is-open');
    storyBackdrop.classList.remove('is-open');
    btnOpenStory?.setAttribute('aria-expanded', 'false');
    btnStoryPill?.setAttribute('aria-expanded', 'false');
    setTimeout(() => {
      storyModal.hidden = true;
      storyBackdrop.hidden = true;
      onStoryCloseCallback?.();
    }, 280);
  }

  btnOpenStory?.addEventListener('click', openStoryModal);
  btnStoryPill?.addEventListener('click', openStoryModal);
  document.getElementById('btnDrawerStory')?.addEventListener('click', openStoryModal);
  document.getElementById('btnCloseStory')?.addEventListener('click', closeStoryModal);
  document.getElementById('btnStoryListen')?.addEventListener('click', closeStoryModal);
  storyBackdrop?.addEventListener('click', closeStoryModal);

  // ========================================================================
  // MODE 1: CREATOR HOMEPAGE (`/`)
  // ========================================================================
  if (!isPlayerMode) {
    const form = document.getElementById('creatorForm');
    const input = document.getElementById('creatorInput');
    const btnLookup = document.getElementById('btnCreatorLookup');
    const btnToggleAdv = document.getElementById('btnToggleAdv');
    const advPanel = document.getElementById('creatorAdv');
    const advGloss = document.getElementById('advGloss');
    const advSpotify = document.getElementById('advSpotify');
    const advYtOverride = document.getElementById('advYtOverride');
    const advYtBackup = document.getElementById('advYtBackup');
    const advIsrc = document.getElementById('advIsrc');
    const toggleTranslation = document.getElementById('toggleTranslation');

    const preview = document.getElementById('creatorPreview');
    const previewArt = document.getElementById('previewArt');
    const previewMotionTag = document.getElementById('previewMotionTag');
    const previewTitle = document.getElementById('previewTitle');
    const previewArtist = document.getElementById('previewArtist');
    const previewBadges = document.getElementById('previewBadges');
    const resultsWrap = document.getElementById('creatorResults');
    const resultsList = document.getElementById('creatorResultsList');
    const suggestWrap = document.getElementById('creatorSuggest');
    const suggestNote = document.getElementById('creatorSuggestNote');
    const ytListEl = document.getElementById('creatorYtList');
    const suggestTopicLink = document.getElementById('suggestTopicLink');
    const suggestOfficialLink = document.getElementById('suggestOfficialLink');
    const suggestLyricLink = document.getElementById('suggestLyricLink');
    const btnSwapYtLink = document.getElementById('btnSwapYtLink');

    const output = document.getElementById('creatorOutput');
    const generatedUrlInput = document.getElementById('generatedUrlInput');
    const btnCopyGenerated = document.getElementById('btnCopyGenerated');
    const btnOpenGenerated = document.getElementById('btnOpenGenerated');
    const ambientA = document.getElementById('ambientPosterA');

    let lastResolved = null;
    let lastCandidates = [];
    let ytSuggestToken = 0;

    async function loadYouTubeSuggestions(searchText, artistName, durSec, activeYtId) {
      if (!ytListEl || !searchText) return;
      const token = ++ytSuggestToken;
      ytListEl.innerHTML = '<div class="creator-yt-loading">Finding Topic / Audio &amp; Lyrics on YouTube…</div>';
      try {
        const url = `/api/yt?q=${encodeURIComponent(searchText)}${artistName ? `&artist=${encodeURIComponent(artistName)}` : ''}${durSec ? `&dur=${Math.round(durSec)}` : ''}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (token !== ytSuggestToken) return;
        const items = Array.isArray(json.results) ? json.results : [];
        if (!items.length) {
          ytListEl.innerHTML = '';
          return;
        }
        ytListEl.innerHTML = items.map((v) => {
          const isSel = v.id === activeYtId;
          const badgeCls = v.kind === 'topic'
            ? 'creator-yt-badge--topic'
            : v.kind === 'lyrics'
              ? 'creator-yt-badge--lyrics'
              : 'creator-yt-badge--audio';
          return (
            `<button type="button" class="creator-yt-item${isSel ? ' is-active' : ''}" role="option" aria-selected="${isSel}" data-yt-id="${escapeHtml(v.id)}" data-yt-kind="${escapeHtml(v.kind)}">` +
            `<img class="creator-yt-thumb" src="${escapeHtml(v.thumbnail)}" alt="" loading="lazy" />` +
            `<span class="creator-yt-info">` +
            `<span class="creator-yt-title">${escapeHtml(v.title)}</span>` +
            `<span class="creator-yt-sub">${escapeHtml(v.channel)} · ${escapeHtml(v.duration)}</span>` +
            `</span>` +
            `<span class="creator-yt-badge ${badgeCls}">${escapeHtml(v.label)}</span>` +
            `</button>`
          );
        }).join('');

        ytListEl.querySelectorAll('.creator-yt-item').forEach((btn) => {
          btn.addEventListener('click', () => {
            const chosenId = btn.dataset.ytId;
            const chosenKind = btn.dataset.ytKind;
            if (!chosenId || !lastResolved) return;
            lastResolved.ytId = chosenId;
            lastResolved.isTopic = chosenKind === 'topic';
            lastResolved.isMusicVideo = chosenKind === 'video';
            if (advYtOverride) advYtOverride.value = `https://www.youtube.com/watch?v=${chosenId}`;
            ytListEl.querySelectorAll('.creator-yt-item').forEach((el) => {
              const on = el.dataset.ytId === chosenId;
              el.classList.toggle('is-active', on);
              el.setAttribute('aria-selected', String(on));
            });
            refreshGeneratedUrl();
            showToast(`Switched YouTube source (${btn.querySelector('.creator-yt-badge')?.textContent || 'Audio'})`);
          });
        });
      } catch (_) {
        if (token === ytSuggestToken) ytListEl.innerHTML = '';
      }
    }
    function fmtDurSec(ms) {
      const s = Math.max(0, Math.round((ms || 0) / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    btnToggleAdv?.addEventListener('click', () => {
      const open = advPanel.hidden;
      advPanel.hidden = !open;
      btnToggleAdv.setAttribute('aria-expanded', String(open));
    });

    btnSwapYtLink?.addEventListener('click', () => {
      if (advPanel) advPanel.hidden = false;
      btnToggleAdv?.setAttribute('aria-expanded', 'true');
      advYtOverride?.focus();
      advYtOverride?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    function buildShareUrl() {
      if (!lastResolved) return '';
      const params = new URLSearchParams();
      if (lastResolved.query) params.set('q', lastResolved.query);
      const ytVal = window.LyricsProviders.extractYouTubeId(advYtOverride.value) || lastResolved.ytId;
      if (ytVal) params.set('yt', ytVal);
      const yt2Val = window.LyricsProviders.extractYouTubeId(advYtBackup?.value || '');
      if (yt2Val && yt2Val !== ytVal) params.set('yt2', yt2Val);
      if (lastResolved.meta?.collectionId) params.set('albumId', String(lastResolved.meta.collectionId));
      if (lastResolved.meta?.storefront) params.set('sf', lastResolved.meta.storefront);
      if (lastResolved.meta?.durationMs) params.set('dur', String(Math.round(lastResolved.meta.durationMs / 1000)));
      const spVal = window.LyricsProviders.extractSpotifyId(advSpotify.value);
      if (spVal) params.set('sp', spVal);
      const isrcVal = advIsrc.value.trim();
      if (isrcVal) params.set('isrc', isrcVal);
      const glossVal = advGloss.value.trim();
      if (glossVal) params.set('gloss', glossVal);
      if (toggleTranslation && !toggleTranslation.checked) params.set('tr', '0');
      return `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    }

    function refreshGeneratedUrl() {
      const url = buildShareUrl();
      if (!url) return;
      generatedUrlInput.value = url;
      btnOpenGenerated.href = url;
    }

    function selectCandidate(meta, ytId, fallbackQuery, activeIndex) {
      const LP = window.LyricsProviders;
      const safeFallback = /^https?:\/\//i.test(String(fallbackQuery || '')) ? '' : String(fallbackQuery || '');
      const title = meta?.title || safeFallback || (ytId ? 'YouTube Video' : 'Selected Track');
      const artists = meta?.artists || '';
      const coreTitle = meta ? LP.stripDecorations(meta.title) : LP.stripDecorations(safeFallback);
      const primaryArtist = meta ? meta.artists.split(/\s*(?:&|,|\/)\s*/)[0].trim() : '';
      const cleanQ = meta ? `${coreTitle} ${primaryArtist}`.trim() : safeFallback;

      lastResolved = {
        query: cleanQ,
        ytId: ytId || (lastResolved && lastResolved.ytId) || '',
        isTopic: Boolean(lastResolved && lastResolved.isTopic),
        isMusicVideo: Boolean(lastResolved && lastResolved.isMusicVideo),
        meta,
      };

      previewTitle.textContent = title;
      previewArtist.textContent = artists || (lastResolved.ytId ? `YouTube ID: ${lastResolved.ytId}` : '');
      const artUrl = meta?.artwork?.albumCover || (lastResolved.ytId ? `https://i.ytimg.com/vi/${lastResolved.ytId}/hqdefault.jpg` : '');
      if (artUrl) {
        previewArt.src = artUrl;
        ambientA.style.backgroundImage = `url('${artUrl}')`;
        ambientA.classList.add('is-visible');
      }
      previewMotionTag.hidden = true;

      const chips = [];
      if (meta?.album) chips.push(`<span class="creator-chip">${escapeHtml(meta.album)}</span>`);
      if (meta?.durationMs) chips.push(`<span class="creator-chip">${fmtDurSec(meta.durationMs)}</span>`);
      if (meta?.isVariant && meta.variantLabel) {
        chips.push(`<span class="creator-chip creator-chip--warn">${escapeHtml(meta.variantLabel)}</span>`);
      }
      if (lastResolved.ytId) {
        chips.push('<span class="creator-chip creator-chip--live">YouTube Audio</span>');
        if (lastResolved.isTopic) {
          chips.push('<span class="creator-chip creator-chip--live">Topic · Best Sync</span>');
        } else if (lastResolved.isMusicVideo) {
          chips.push('<span class="creator-chip creator-chip--warn">Music Video</span>');
        }
      }
      if (toggleTranslation && !toggleTranslation.checked) {
        chips.push('<span class="creator-chip">Original Lyrics Only</span>');
      }
      previewBadges.innerHTML = chips.join('');

      if (suggestWrap && cleanQ) {
        const ytSearch = (suffix) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${cleanQ} ${suffix}`.trim())}`;
        if (suggestTopicLink) suggestTopicLink.href = ytSearch('topic');
        if (suggestOfficialLink) suggestOfficialLink.href = ytSearch('official audio');
        if (suggestLyricLink) suggestLyricLink.href = ytSearch('lyrics');
        if (suggestNote) {
          suggestNote.textContent = lastResolved.isMusicVideo
            ? 'Music video detected — click a Topic / Audio or Lyrics suggestion below for best sync:'
            : 'Suggested YouTube audio (Topic / Audio → Official Audio → Lyrics)';
        }
        suggestWrap.hidden = false;
        loadYouTubeSuggestions(cleanQ, primaryArtist, meta?.durationMs ? meta.durationMs / 1000 : 0, lastResolved.ytId);
      }

      preview.hidden = false;
      refreshGeneratedUrl();
      output.hidden = false;

      if (resultsList) {
        resultsList.querySelectorAll('.creator-result-item').forEach((el, idx) => {
          const on = idx === activeIndex;
          el.classList.toggle('is-active', on);
          el.setAttribute('aria-selected', String(on));
        });
      }

      if (meta?.collectionId) {
        const expectedColId = meta.collectionId;
        LP.fetchAnimatedArtwork(expectedColId, meta.storefront).then((motion) => {
          if (motion && motion.found && lastResolved?.meta?.collectionId === expectedColId) {
            previewMotionTag.hidden = false;
            if (!previewBadges.textContent.includes('Animated Cover')) {
              previewBadges.insertAdjacentHTML('afterbegin', '<span class="creator-chip creator-chip--live">Animated Cover</span>');
            }
          }
        });
      }
    }

    function renderCandidates(list, ytId, fallbackQuery) {
      lastCandidates = list || [];
      if (!resultsWrap || !resultsList) return;
      if (lastCandidates.length <= 1) {
        resultsWrap.hidden = true;
        resultsList.innerHTML = '';
        return;
      }

      resultsList.innerHTML = lastCandidates.map((item, idx) => {
        const thumb = item.artwork?.albumCover || '';
        const dur = fmtDurSec(item.durationMs);
        const tag = item.isVariant && item.variantLabel
          ? `<span class="creator-result-tag">${escapeHtml(item.variantLabel)}</span>`
          : '<span class="creator-result-tag creator-result-tag--orig">Original</span>';
        return (
          `<button type="button" class="creator-result-item${idx === 0 ? ' is-active' : ''}" role="option" aria-selected="${idx === 0}" data-cand-idx="${idx}">` +
          (thumb ? `<img class="creator-result-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" />` : '<span class="creator-result-thumb"></span>') +
          `<span class="creator-result-info">` +
          `<span class="creator-result-title">${escapeHtml(item.title)}</span>` +
          `<span class="creator-result-sub">${escapeHtml(item.artists)}${item.album ? ` · ${escapeHtml(item.album)}` : ''}</span>` +
          `</span>` +
          `<span class="creator-result-meta">${tag}<span class="creator-result-dur">${dur}</span></span>` +
          `</button>`
        );
      }).join('');

      resultsList.querySelectorAll('.creator-result-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.candIdx);
          if (lastCandidates[idx]) {
            selectCandidate(lastCandidates[idx], ytId, fallbackQuery, idx);
          }
        });
      });
      resultsWrap.hidden = false;
      resultsList.scrollTop = 0;
    }

    function parseUnsaidShareUrl(raw) {
      if (!/^https?:\/\//i.test(raw) || /youtube\.com|youtu\.be/i.test(raw)) return null;
      try {
        const u = new URL(raw);
        const q = (u.searchParams.get('q') || '').trim();
        const yt = (u.searchParams.get('yt') || u.searchParams.get('v') || '').trim();
        if (!q && !yt) return null;
        return {
          q,
          yt,
          yt2: (u.searchParams.get('yt2') || '').trim(),
          sp: (u.searchParams.get('sp') || '').trim(),
          isrc: (u.searchParams.get('isrc') || '').trim(),
          gloss: (u.searchParams.get('gloss') || '').trim(),
          tr: (u.searchParams.get('tr') || '').trim().toLowerCase(),
        };
      } catch (_) {
        return null;
      }
    }

    [advGloss, advSpotify, advYtOverride, advYtBackup, advIsrc].forEach((el) => {
      el?.addEventListener('input', refreshGeneratedUrl);
    });
    toggleTranslation?.addEventListener('change', () => {
      refreshGeneratedUrl();
      if (lastResolved) {
        const idx = lastCandidates.findIndex((c) => c === lastResolved.meta);
        selectCandidate(lastResolved.meta, lastResolved.ytId, lastResolved.query, idx);
      }
      showToast(
        toggleTranslation.checked
          ? 'Translation ON — shows translation with original'
          : 'Translation OFF — shows original lyrics only'
      );
    });

    form?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const raw = input.value.trim();
      if (!raw) return;

      btnLookup.disabled = true;
      btnLookup.querySelector('span').textContent = 'Finding…';
      preview.hidden = true;
      output.hidden = true;
      if (resultsWrap) resultsWrap.hidden = true;
      if (suggestWrap) suggestWrap.hidden = true;

      try {
        const LP = window.LyricsProviders;
        const parsedShare = parseUnsaidShareUrl(raw);
        const directYtId = LP.extractYouTubeId(raw);
        const rawIsUrl = /^https?:\/\//i.test(raw);
        let ytId = parsedShare
          ? (LP.extractYouTubeId(parsedShare.yt) || parsedShare.yt)
          : directYtId;
        // CRITICAL: Never send a YouTube or web URL as the song search query!
        let searchQuery = parsedShare
          ? (parsedShare.q || '')
          : (directYtId || rawIsUrl ? '' : raw);
        let isTopic = false;
        let isMusicVideo = false;

        if (parsedShare) {
          if (parsedShare.yt && advYtOverride) advYtOverride.value = parsedShare.yt;
          if (parsedShare.yt2 && advYtBackup) advYtBackup.value = parsedShare.yt2;
          if (parsedShare.sp && advSpotify) advSpotify.value = parsedShare.sp;
          if (parsedShare.isrc && advIsrc) advIsrc.value = parsedShare.isrc;
          if (parsedShare.gloss && advGloss) advGloss.value = parsedShare.gloss;
          if (toggleTranslation) {
            toggleTranslation.checked = !['0', 'false', 'off'].includes(parsedShare.tr);
          }
        }

        if (ytId) {
          const ytInfo = await LP.resolveYouTubeTitle(ytId);
          if (ytInfo && ytInfo.query && !searchQuery) {
            searchQuery = ytInfo.query;
          }
          if (ytInfo) {
            isTopic = Boolean(ytInfo.isTopic);
            isMusicVideo = Boolean(ytInfo.isMusicVideo);
          }
        }

        searchQuery = /^https?:\/\//i.test(searchQuery)
          ? ''
          : (LP.stripDecorations ? LP.stripDecorations(searchQuery) : searchQuery);

        const list = searchQuery ? await LP.searchTracks(searchQuery, { limit: 6 }) : [];
        if (!list.length && !ytId) {
          showToast('Could not find that song — try "Title Artist" or paste a YouTube link');
          return;
        }
        if (!list.length && ytId && !searchQuery) {
          showToast('Could not read that YouTube title — type the song name & paste the YT link in optional details');
        }

        lastResolved = { query: '', ytId, isTopic, isMusicVideo, meta: null };
        renderCandidates(list, ytId, searchQuery);
        selectCandidate(list[0] || null, ytId, searchQuery, 0);
        if (isMusicVideo) {
          showToast('Music video detected — check Topic Audio below for better sync');
        } else if (isTopic) {
          showToast('Topic upload selected (best sync) — add Backup if embed blocks');
        } else {
          showToast(list.length > 1 ? 'Pick the exact version or open the top match' : 'Link ready — copy or open your song page');
        }
      } catch (_) {
        showToast('Lookup failed — check connection and try again');
      } finally {
        btnLookup.disabled = false;
        btnLookup.querySelector('span').textContent = 'Find Song';
      }
    });

    btnCopyGenerated?.addEventListener('click', async () => {
      const val = generatedUrlInput.value;
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        btnCopyGenerated.textContent = 'Copied!';
        showToast('Shareable link copied');
        setTimeout(() => { btnCopyGenerated.textContent = 'Copy'; }, 1800);
      } catch (_) {
        generatedUrlInput.select();
        showToast('Press Ctrl+C to copy link');
      }
    });

    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !storyModal.hidden) closeStoryModal();
    });
    return;
  }

  // ========================================================================
  // MODE 2: LIVE SONG PLAYER (`/?q=...&yt=...`)
  // ========================================================================
  // Self-heal broken URLs where a raw YouTube URL was accidentally passed inside `?q=`
  const rawQIsUrl = /^https?:\/\//i.test(queryParam);
  const recoveredYtFromQ = rawQIsUrl ? (window.LyricsProviders?.extractYouTubeId(queryParam) || '') : '';
  const effectiveYt = customYt || recoveredYtFromQ;
  const effectiveQuery = rawQIsUrl ? '' : queryParam;

  track.title = effectiveQuery || 'Loading…';
  track.artists = '';
  track.gloss = customGloss;
  track.album = '';
  track.trackNumber = null;
  track.releaseDate = '';
  track.isrc = customIsrc;
  track.collectionId = null;
  track.songwriters = [];
  track.singerNames = { v1: 'Lead', v2: 'Feature', v1000: 'Together' };
  track.youtubeId = effectiveYt || '';
  track.youtubeFallbackIds = (customYt2 && customYt2 !== effectiveYt) ? [customYt2] : [];
  track.youtubeUrl = effectiveYt ? `https://www.youtube.com/watch?v=${encodeURIComponent(effectiveYt)}` : '';
  track.youtubeMusicUrl = '';
  track.spotifyTrackId = customSp || '';
  track.spotifyUrl = customSp ? `https://open.spotify.com/track/${encodeURIComponent(customSp)}` : '';
  track.appleMusicUrl = '';
  track.artwork = {
    squareHls: '',
    squareHlsAvc: '',
    squareMp4: '',
    tallHls: '',
    tallHlsAvc: '',
    tallMp4: '',
    squarePoster: '',
    tallPoster: '',
    albumCover: '',
  };

  function hydrateTrackUI(t, lyricMeta) {
    document.title = t.title ? `${t.title} — UNSAID` : 'UNSAID';
    const titleEl = document.getElementById('trackTitle');
    const subEl = document.getElementById('trackSubtitle');
    const glossWrap = document.getElementById('trackGloss');
    const glossText = document.getElementById('trackGlossText');
    const drawerTitle = document.getElementById('drawerTitle');
    const favicon = document.getElementById('siteFavicon');
    const blockedPill = document.getElementById('ytBlockedPill');
    const madeByFooter = document.getElementById('madeByFooter');
    const madeByName = document.getElementById('madeByName');

    const LP = window.LyricsProviders;
    const split = LP?.splitTitleAndFeat ? LP.splitTitleAndFeat(t.title || '') : { mainTitle: t.title || '', featText: '' };
    const displayTitle = split.mainTitle || t.title || 'UNSAID';
    const displayArtists = split.featText
      ? (t.artists ? `${t.artists} (feat. ${split.featText})` : `feat. ${split.featText}`)
      : (t.artists || '');

    if (titleEl) {
      titleEl.textContent = displayTitle;
      titleEl.classList.toggle('is-long', displayTitle.length > 22 && displayTitle.length <= 36);
      titleEl.classList.toggle('is-xlong', displayTitle.length > 36);
      titleEl.title = t.title || '';
    }
    if (subEl) subEl.textContent = displayArtists;
    if (glossWrap && glossText) {
      if (t.gloss) {
        glossText.textContent = t.gloss;
        glossWrap.hidden = false;
      } else {
        glossText.textContent = '';
        glossWrap.hidden = true;
      }
    }
    if (drawerTitle) drawerTitle.textContent = t.title || 'Now Playing';
    if (favicon && t.artwork?.albumCover) favicon.href = t.artwork.albumCover;
    if (blockedPill) {
      if (t.youtubeUrl) {
        blockedPill.href = t.youtubeUrl;
      } else {
        const searchQ = [t.title, t.artists].filter(Boolean).join(' ').trim();
        blockedPill.href = searchQ
          ? `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQ)}`
          : 'https://www.youtube.com/';
      }
    }

    const author = t.author || cfg.author || 'AlishanLabib';
    const authorUrl = t.authorUrl || cfg.authorUrl || 'https://github.com/AlishanLabib';
    if (madeByFooter) madeByFooter.href = authorUrl;
    if (madeByName) madeByName.textContent = author;

    // Dynamic Listen & References links
    const extBox = document.getElementById('extLinksContainer');
    const linksSection = document.getElementById('drawerLinksSection');
    if (extBox) {
      const links = [];
      if (t.spotifyUrl) links.push({ name: 'Spotify', sub: 'Track', url: t.spotifyUrl });
      if (t.youtubeUrl) {
        links.push({ name: 'YouTube', sub: 'Watch', url: t.youtubeUrl });
      } else if (t.title) {
        links.push({
          name: 'YouTube',
          sub: 'Search',
          url: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${t.title} ${t.artists || ''}`.trim())}`,
        });
      }
      if (t.appleMusicUrl) {
        links.push({ name: 'Apple Music', sub: t.album || 'Album', url: t.appleMusicUrl });
      }
      extBox.innerHTML = links.map((lnk) => (
        `<a class="ext-link" href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer">` +
        `<span>${escapeHtml(lnk.name)}</span>` +
        `<span class="ext-link__sub">${escapeHtml(lnk.sub)}</span>` +
        `</a>`
      )).join('');
      if (linksSection) linksSection.hidden = links.length === 0 && !t.spotifyTrackId;
    }

    // Dynamic Spotify embed
    const spWrap = document.getElementById('spotifyEmbedWrap');
    const spFrame = document.getElementById('spotifyEmbedFrame');
    if (spWrap && spFrame) {
      if (t.spotifyTrackId) {
        const nextSrc = `https://open.spotify.com/embed/track/${encodeURIComponent(t.spotifyTrackId)}?utm_source=generator&theme=0`;
        if (spFrame.getAttribute('src') !== nextSrc) spFrame.setAttribute('src', nextSrc);
        spFrame.title = `Spotify preview for ${t.title || 'track'}`;
        spWrap.hidden = false;
      } else {
        spWrap.hidden = true;
      }
    }

    // Dynamic vocal legend
    const legendEl = document.getElementById('vocalLegend');
    if (legendEl) {
      const names = t.singerNames || {};
      const items = [];
      if (names.v1 && names.v1 !== 'Lead') items.push(`<span><i class="swatch swatch--v1"></i>${escapeHtml(names.v1)}</span>`);
      if (names.v2 && names.v2 !== 'Feature') items.push(`<span><i class="swatch swatch--v2"></i>${escapeHtml(names.v2)}</span>`);
      if (names.v1000 && items.length >= 2) items.push(`<span><i class="swatch swatch--v1000"></i>${escapeHtml(names.v1000)}</span>`);
      legendEl.innerHTML = items.join('');
      legendEl.hidden = items.length === 0;
    }

    // Dynamic Credits block
    const creditsEl = document.getElementById('drawerCredits');
    if (creditsEl) {
      const rows = [];
      if (Array.isArray(t.songwriters) && t.songwriters.length) {
        rows.push(`<strong>Songwriters:</strong> ${escapeHtml(t.songwriters.join(', '))}`);
      }
      const albumParts = [t.album, t.trackNumber ? `Track ${t.trackNumber}` : '', t.releaseDate].filter(Boolean);
      if (albumParts.length) {
        rows.push(`<strong>Album:</strong> ${escapeHtml(albumParts.join(' · '))}`);
      }
      const srcHtml = lyricMeta
        ? `<a class="drawer__credit-link" href="${escapeHtml(lyricMeta.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(lyricMeta.source)}</a> (${escapeHtml(lyricMeta.timingTag)}${escapeHtml(lyricMeta.transTag)})`
        : '<span id="lyricSourceReadout">Fetching live…</span>';
      rows.push(`<strong>Lyrics Source:</strong> ${srcHtml}`);
      const hasMotion = Boolean(t.artwork?.squareHls || t.artwork?.tallHls);
      rows.push(`<strong>Artwork:</strong> ${hasMotion ? 'Apple Music Motion HLS' : 'Apple Music HD Cover'}`);
      rows.push('<strong>Artist Signatures:</strong> <a class="drawer__credit-link" href="https://artistsignature.velixir.run/" target="_blank" rel="noopener noreferrer">velixir.run</a>');
      rows.push(`<strong>Made by:</strong> <a class="drawer__credit-link" href="${escapeHtml(authorUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(author)}</a>`);
      creditsEl.innerHTML = rows.join('<br />');
    }
  }

  hydrateTrackUI(track, null);

  function fmtTime(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  const prefs = {
    artMode: localStorage.getItem('sq_art_mode') || 'square',
    volume: Number(localStorage.getItem('sq_volume') ?? 0.85),
  };

  const artwork = new window.ArtworkController(track.artwork);
  const signatures = window.ArtistSignatureController
    ? new window.ArtistSignatureController(cfg.signatureApi || 'https://artistsignature.velixir.run')
    : null;
  let uniqueSingers = [];
  const shareCard = new window.ShareCardGenerator(track);

  const singerLabel = document.getElementById('singerLabel');
  const chapterNow = document.getElementById('chapterNow');

  const player = new window.PlaybackEngine(track, {
    onToast: showToast,
    onStateChange: ({ playing }) => {
      document.getElementById('btnPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    },
    onSeek: () => {
      lyrics.resumeFollow();
    },
  });
  player.setVolume(prefs.volume);

  const lyrics = new window.LyricsEngine(data, {
    onSeekMs: (ms, { autoPlay } = {}) => {
      player.seek(ms);
      if (autoPlay && !player.isPlaying) player.play();
    },
    onActiveChange: ({ line, singer, singerName }) => {
      document.body.dataset.singer = singer;
      singerLabel.textContent = line ? singerName : 'Instrumental';
      if (signatures) {
        signatures.show(line ? singerName : (uniqueSingers[0] || ''));
      }
    },
    onShareLine: (line) => openShareModal(line),
  });

  // Scrubber & chapters
  const scrubber = document.getElementById('scrubber');
  const scrubberFill = document.getElementById('scrubberFill');
  const scrubberBuffered = document.getElementById('scrubberBuffered');
  const scrubberThumb = document.getElementById('scrubberThumb');
  const scrubberTooltip = document.getElementById('scrubberTooltip');
  const scrubberChapters = document.getElementById('scrubberChapters');
  const timeCurrent = document.getElementById('timeCurrent');
  const timeRemaining = document.getElementById('timeRemaining');

  function renderChapters() {
    scrubberChapters.innerHTML = '';
    data.chapters.forEach((ch) => {
      if (ch.time <= 0) return;
      const tick = document.createElement('span');
      tick.className = 'scrubber__tick';
      tick.style.left = `${(ch.time / track.durationMs) * 100}%`;
      scrubberChapters.appendChild(tick);
    });
  }
  renderChapters();

  function chapterAt(ms) {
    let cur = data.chapters[0];
    for (const ch of data.chapters) {
      if (ms >= ch.time) cur = ch;
    }
    return cur;
  }

  let isDragging = false;
  function ratioFromPointer(ev) {
    const rect = scrubber.getBoundingClientRect();
    return Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
  }

  scrubber.addEventListener('pointerdown', (ev) => {
    isDragging = true;
    scrubber.classList.add('is-dragging');
    scrubber.setPointerCapture(ev.pointerId);
    const ratio = ratioFromPointer(ev);
    const targetMs = ratio * player.getDurationMs();
    scrubberFill.style.width = `${ratio * 100}%`;
    scrubberThumb.style.left = `${ratio * 100}%`;
    player.seek(targetMs);
  });

  scrubber.addEventListener('pointermove', (ev) => {
    const ratio = ratioFromPointer(ev);
    const hoverMs = ratio * player.getDurationMs();
    const ch = chapterAt(hoverMs);
    scrubberTooltip.style.left = `${ratio * 100}%`;
    scrubberTooltip.textContent = `${fmtTime(hoverMs)} · ${ch.label}`;
    if (isDragging) {
      scrubberFill.style.width = `${ratio * 100}%`;
      scrubberThumb.style.left = `${ratio * 100}%`;
      player.seek(hoverMs);
    }
  });

  const endDrag = () => {
    isDragging = false;
    scrubber.classList.remove('is-dragging');
  };
  scrubber.addEventListener('pointerup', endDrag);
  scrubber.addEventListener('pointercancel', endDrag);

  scrubber.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      player.seek(player.getCurrentTimeMs() + 5000);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      player.seek(player.getCurrentTimeMs() - 5000);
    }
  });

  // Artwork switcher
  document.querySelectorAll('[data-art]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.art;
      artwork.setMode(m);
      localStorage.setItem('sq_art_mode', m);
    });
  });

  function cycleArtMode() {
    const order = ['square', 'tall', 'cover'];
    const cur = order.indexOf(document.body.dataset.artMode || 'square');
    const nxt = order[(cur + 1) % order.length];
    artwork.setMode(nxt);
    localStorage.setItem('sq_art_mode', nxt);
  }

  // Transport controls
  document.getElementById('btnPlay').addEventListener('click', () => player.togglePlay());
  document.getElementById('btnPrevLine').addEventListener('click', () => {
    player.seek(lyrics.jumpRelative(-1, player.getCurrentTimeMs()));
  });
  document.getElementById('btnNextLine').addEventListener('click', () => {
    player.seek(lyrics.jumpRelative(1, player.getCurrentTimeMs()));
  });

  const btnLoop = document.getElementById('btnLoop');
  btnLoop.addEventListener('click', () => {
    const on = player.toggleLoop();
    btnLoop.setAttribute('aria-pressed', String(on));
    showToast(on ? 'Loop enabled' : 'Loop disabled');
  });

  // Volume
  const volumeSlider = document.getElementById('volumeSlider');
  const volControl = document.querySelector('.volume-control');
  volumeSlider.value = String(Math.round(prefs.volume * 100));
  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value) / 100;
    prefs.volume = v;
    localStorage.setItem('sq_volume', String(v));
    player.setVolume(v);
    volControl.classList.toggle('is-muted', v === 0);
  });

  document.getElementById('btnMute').addEventListener('click', () => {
    const muted = player.toggleMute();
    volControl.classList.toggle('is-muted', muted);
  });

  // Auto-minimizing top options
  let controlsTimer = null;
  const btnRevealControls = document.getElementById('btnRevealControls');
  const topbarActions = document.getElementById('topbarActions');

  function showControls(autoHideMs = 3800) {
    document.body.classList.remove('controls-hidden');
    clearTimeout(controlsTimer);
    if (autoHideMs > 0) {
      controlsTimer = setTimeout(() => {
        const dr = document.getElementById('sourceDrawer');
        const sm = document.getElementById('shareModal');
        const st = document.getElementById('storyModal');
        if ((!dr || dr.hidden) && (!sm || sm.hidden) && (!st || st.hidden)) {
          document.body.classList.add('controls-hidden');
        }
      }, autoHideMs);
    }
  }
  onStoryCloseCallback = () => showControls(2800);

  btnRevealControls?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    showControls(4500);
  });
  topbarActions?.addEventListener('pointerdown', () => showControls(5000), { passive: true });
  topbarActions?.addEventListener('pointerenter', () => clearTimeout(controlsTimer), { passive: true });
  topbarActions?.addEventListener('pointerleave', () => showControls(2600), { passive: true });
  window.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'mouse' && ev.clientY < 86) showControls(3200);
  }, { passive: true });
  document.getElementById('artworkFrame')?.addEventListener('click', () => {
    if (document.body.classList.contains('controls-hidden')) showControls(4200);
  });
  showControls(3200);

  // Track Info Drawer
  const drawer = document.getElementById('sourceDrawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const btnSourcePanel = document.getElementById('btnSourcePanel');

  function openDrawer() {
    clearTimeout(controlsTimer);
    document.body.classList.remove('controls-hidden');
    drawer.hidden = false;
    drawerBackdrop.hidden = false;
    btnSourcePanel.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => {
      drawer.classList.add('is-open');
      drawerBackdrop.classList.add('is-open');
    });
  }

  function closeDrawer() {
    drawer.classList.remove('is-open');
    drawerBackdrop.classList.remove('is-open');
    btnSourcePanel.setAttribute('aria-expanded', 'false');
    setTimeout(() => {
      drawer.hidden = true;
      drawerBackdrop.hidden = true;
      showControls(2800);
    }, 320);
  }

  btnSourcePanel.addEventListener('click', openDrawer);
  document.getElementById('btnCloseDrawer').addEventListener('click', closeDrawer);
  drawerBackdrop.addEventListener('click', closeDrawer);

  // Share Lyric Card Modal (Single & Multi-line up to 5 + ORIG toggle)
  const shareModal = document.getElementById('shareModal');
  const shareBackdrop = document.getElementById('shareModalBackdrop');
  const sharePicker = document.getElementById('sharePicker');
  const shareCount = document.getElementById('shareCount');
  const btnToggleShareEs = document.getElementById('btnToggleShareEs');
  const MAX_SHARE_LINES = 5;

  let shareMode = 'single';
  let shareIncludeEs = true;
  let shareSelectedIds = [];

  function getSelectedShareLines() {
    return data.lines.filter((l) => shareSelectedIds.includes(l.id));
  }

  function renderShareCardAndUI() {
    const selected = getSelectedShareLines();
    if (!selected.length && data.lines[0]) {
      shareSelectedIds = [data.lines[0].id];
    }
    const finalLines = getSelectedShareLines();

    shareCard.render(finalLines, { includeEs: shareIncludeEs });
    shareCount.textContent = finalLines.length === 1 ? '1 line' : `${finalLines.length} lines`;

    document.querySelectorAll('[data-share-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.shareMode === shareMode);
    });
    btnToggleShareEs.classList.toggle('is-active', shareIncludeEs);
    btnToggleShareEs.setAttribute('aria-pressed', String(shareIncludeEs));

    sharePicker.querySelectorAll('.share-picker-row').forEach((row) => {
      const on = shareSelectedIds.includes(row.dataset.lineId);
      row.classList.toggle('is-selected', on);
      row.setAttribute('aria-pressed', String(on));
    });
  }

  function buildSharePicker() {
    sharePicker.innerHTML = '';
    data.lines.forEach((ln) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'share-picker-row';
      btn.dataset.lineId = ln.id;
      btn.dataset.singer = ln.singer;
      btn.innerHTML = `<span class="share-picker-row__check" aria-hidden="true">✓</span><span class="share-picker-row__text">${escapeHtml(ln.text)}</span>`;
      btn.addEventListener('click', () => {
        if (shareMode === 'single') {
          shareSelectedIds = [ln.id];
        } else if (shareSelectedIds.includes(ln.id)) {
          if (shareSelectedIds.length === 1) {
            showToast('Keep at least 1 line selected');
            return;
          }
          shareSelectedIds = shareSelectedIds.filter((id) => id !== ln.id);
        } else {
          if (shareSelectedIds.length >= MAX_SHARE_LINES) {
            showToast(`Up to ${MAX_SHARE_LINES} lines at a time`);
            return;
          }
          shareSelectedIds.push(ln.id);
        }
        renderShareCardAndUI();
      });
      sharePicker.appendChild(btn);
    });
  }
  buildSharePicker();

  document.querySelectorAll('[data-share-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.shareMode;
      if (next === shareMode) return;
      shareMode = next;
      if (shareMode === 'single' && shareSelectedIds.length > 1) {
        shareSelectedIds = [shareSelectedIds[0]];
      } else if (shareMode === 'multi' && shareSelectedIds.length === 1) {
        const idx = data.lines.findIndex((l) => l.id === shareSelectedIds[0]);
        if (idx >= 0 && idx + 1 < data.lines.length) shareSelectedIds.push(data.lines[idx + 1].id);
      }
      renderShareCardAndUI();
    });
  });

  btnToggleShareEs.addEventListener('click', () => {
    shareIncludeEs = !shareIncludeEs;
    renderShareCardAndUI();
  });

  function openShareModal(line) {
    clearTimeout(controlsTimer);
    document.body.classList.remove('controls-hidden');
    shareSelectedIds = [line.id];
    if (shareMode === 'multi') {
      const idx = data.lines.findIndex((l) => l.id === line.id);
      if (idx >= 0 && idx + 1 < data.lines.length) shareSelectedIds.push(data.lines[idx + 1].id);
    }
    renderShareCardAndUI();

    shareModal.hidden = false;
    shareBackdrop.hidden = false;
    requestAnimationFrame(() => {
      shareModal.classList.add('is-open');
      shareBackdrop.classList.add('is-open');
      const activeRow = sharePicker.querySelector(`[data-line-id="${line.id}"]`);
      if (activeRow) sharePicker.scrollTop = Math.max(0, activeRow.offsetTop - 44);
    });
  }

  function closeShareModal() {
    shareModal.classList.remove('is-open');
    shareBackdrop.classList.remove('is-open');
    setTimeout(() => {
      shareModal.hidden = true;
      shareBackdrop.hidden = true;
      showControls(2800);
    }, 260);
  }

  document.getElementById('btnShareCurrent').addEventListener('click', () => {
    if (!data.lines.length) {
      showToast('Lyrics are still loading…');
      return;
    }
    openShareModal(lyrics.getCurrentOrNearestLine(player.getCurrentTimeMs()));
  });
  document.getElementById('btnCloseShare').addEventListener('click', closeShareModal);
  shareBackdrop.addEventListener('click', closeShareModal);

  document.getElementById('btnDownloadCard').addEventListener('click', () => {
    const selected = getSelectedShareLines();
    if (!selected.length) return;
    shareCard.download(selected);
    showToast(selected.length === 1 ? 'Lyric card downloaded' : `${selected.length}-line card downloaded`);
  });

  document.getElementById('btnCopyLyricText').addEventListener('click', async () => {
    const selected = getSelectedShareLines();
    if (!selected.length) return;
    const formatted = selected
      .map((l) => (shareIncludeEs && l.esText ? `${l.text}\n(${l.esText})` : l.text))
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(`${formatted}\n\n— ${track.artists} (${track.title})\nUNSAID`);
      showToast(selected.length === 1 ? 'Copied lyric line' : `Copied ${selected.length} lines`);
    } catch (_) {
      showToast('Select text manually to copy');
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA') return;
    if (ev.key === 'Escape') {
      if (!storyModal.hidden) closeStoryModal();
      else if (!shareModal.hidden) closeShareModal();
      else if (!drawer.hidden) closeDrawer();
      return;
    }
    switch (ev.key) {
      case ' ':
        ev.preventDefault();
        player.togglePlay();
        break;
      case 'ArrowLeft':
        ev.preventDefault();
        player.seek(player.getCurrentTimeMs() - 5000);
        break;
      case 'ArrowRight':
        ev.preventDefault();
        player.seek(player.getCurrentTimeMs() + 5000);
        break;
      case 'ArrowUp':
        ev.preventDefault();
        player.seek(lyrics.jumpRelative(-1, player.getCurrentTimeMs()));
        break;
      case 'ArrowDown':
        ev.preventDefault();
        player.seek(lyrics.jumpRelative(1, player.getCurrentTimeMs()));
        break;
      case 'm':
      case 'M': {
        const muted = player.toggleMute();
        volControl.classList.toggle('is-muted', muted);
        break;
      }
      case 'u':
      case 'U':
        openStoryModal();
        break;
      case 'a':
      case 'A':
        cycleArtMode();
        showControls(3200);
        break;
      case 'l':
      case 'L':
        btnLoop.click();
        break;
    }
  });

  // Master 60fps render loop
  let lastEnergySet = 0;
  let lastChapterLabel = '';
  let lastSecCurrent = -1;
  const eqBars = [...document.querySelectorAll('.brand-mark__bar')];
  const eqIdleHeights = [0.48, 0.95, 0.62];

  function frame(now) {
    const mediaMs = player.getCurrentTimeMs();
    const durMs = player.getDurationMs();

    lyrics.update(mediaMs);

    // Drive the logo equalizer smoothly from playback time + active lyric energy
    // (works identically on Brave, Chrome, Edge, Firefox, Android, and iOS Safari).
    if (eqBars.length === 3) {
      if (player.isPlaying) {
        const t = mediaMs / 1000;
        const hasVocal = lyrics.activeIndex >= 0;
        const amp = hasVocal ? 0.96 : 0.66;
        // Rhythmic multi-harmonic pulse synced to song position (pauses cleanly when paused)
        const b1 = 0.28 + amp * (0.34 + 0.34 * Math.abs(Math.sin(t * 4.35 + 0.2)));
        const b2 = 0.32 + amp * (0.36 + 0.32 * Math.abs(Math.sin(t * 5.8 + 1.15)));
        const b3 = 0.26 + amp * (0.32 + 0.34 * Math.abs(Math.sin(t * 4.95 + 2.4)));
        eqBars[0].style.transform = `scaleY(${Math.min(1.06, b1).toFixed(3)})`;
        eqBars[1].style.transform = `scaleY(${Math.min(1.08, b2).toFixed(3)})`;
        eqBars[2].style.transform = `scaleY(${Math.min(1.04, b3).toFixed(3)})`;
      } else {
        for (let i = 0; i < 3; i++) {
          eqBars[i].style.transform = `scaleY(${eqIdleHeights[i]})`;
        }
      }
    }

    if (!isDragging && durMs > 0) {
      const pct = Math.max(0, Math.min(100, (mediaMs / durMs) * 100));
      scrubberFill.style.width = `${pct.toFixed(3)}%`;
      scrubberThumb.style.left = `${pct.toFixed(3)}%`;
      scrubberBuffered.style.width = `${(player.getBufferedRatio() * 100).toFixed(2)}%`;
    }

    const secCur = Math.floor(mediaMs / 1000);
    if (secCur !== lastSecCurrent) {
      lastSecCurrent = secCur;
      timeCurrent.textContent = fmtTime(mediaMs);
      timeRemaining.textContent = `−${fmtTime(Math.max(0, durMs - mediaMs))}`;
      scrubber.setAttribute('aria-valuemax', String(Math.floor(durMs / 1000)));
      scrubber.setAttribute('aria-valuenow', String(secCur));
    }

    const ch = chapterAt(mediaMs);
    if (ch && ch.label !== lastChapterLabel) {
      lastChapterLabel = ch.label;
      chapterNow.textContent = ch.label;
    }

    if (now - lastEnergySet > 45) {
      lastEnergySet = now;
      document.documentElement.style.setProperty('--energy', player.getAudioEnergy().toFixed(3));
    }

    requestAnimationFrame(frame);
  }

  // Bootstrap metadata -> Apple Music animated artwork -> artist signature -> live lyrics!
  let lastLyricMeta = null;

  async function bootstrapPlayer() {
    const LP = window.LyricsProviders;
    if (!LP) return;

    let searchQuery = LP.stripDecorations ? LP.stripDecorations(effectiveQuery) : effectiveQuery;
    if (effectiveYt && !track.artwork.albumCover) {
      const ytThumb = `https://i.ytimg.com/vi/${encodeURIComponent(effectiveYt)}/hqdefault.jpg`;
      track.artwork = Object.assign({}, track.artwork, {
        albumCover: ytThumb,
        squarePoster: ytThumb,
        tallPoster: ytThumb,
      });
      artwork.config = track.artwork;
      artwork.mode = null;
      artwork.setMode('cover');
      shareCard.setCover(ytThumb);
    }
    if (!searchQuery && effectiveYt) {
      const ytInfo = await LP.resolveYouTubeTitle(effectiveYt);
      if (ytInfo && ytInfo.query) {
        searchQuery = LP.stripDecorations(ytInfo.query);
        track.title = searchQuery;
        hydrateTrackUI(track, lastLyricMeta);
      }
    }
    if (searchQuery && LP.stripDecorations(track.title) !== track.title) {
      track.title = searchQuery;
      hydrateTrackUI(track, lastLyricMeta);
    }

    // 1. Fetch official track metadata from iTunes Search API
    let meta = null;
    if (searchQuery || customAlbumId) {
      try {
        meta = await LP.fetchTrackMetadata(searchQuery, {
          albumId: customAlbumId,
          storefront: customStorefront || 'us',
          expectedDurationSec: customDurSec,
        });
      } catch (_) {}
    }

    if (meta) {
      track.title = meta.title || track.title;
      track.artists = meta.artists || track.artists;
      track.album = meta.album || track.album;
      track.collectionId = meta.collectionId || null;
      track.trackNumber = meta.trackNumber || null;
      track.releaseDate = meta.releaseDate || '';
      track.durationMs = meta.durationMs || track.durationMs;
      track.appleMusicUrl = meta.appleMusicUrl || '';
      if (meta.artwork) {
        track.artwork = Object.assign({}, track.artwork, meta.artwork);
        artwork.config = track.artwork;
        artwork.mode = null;
        artwork.setMode('cover');
        shareCard.setCover(track.artwork.albumCover);
      }
      player.durationMs = track.durationMs;

      const primaryArtist = (track.artists || '').split(/[&,]/)[0].trim();
      track.singerNames = { v1: primaryArtist || 'Lead', v2: 'Feature', v1000: 'Together' };
      uniqueSingers = primaryArtist ? [primaryArtist] : [];
      if (primaryArtist) {
        signatures?.show(primaryArtist);
      }
      hydrateTrackUI(track, lastLyricMeta);
    }

    // 2. Fetch Apple Music ANIMATED motion artwork AND live lyrics IN PARALLEL!
    const motionPromise = (meta && meta.collectionId)
      ? LP.fetchAnimatedArtwork(meta.collectionId, meta.storefront).then((motion) => {
          if (motion && motion.found) {
            track.artwork = Object.assign({}, track.artwork, {
              squareHls: motion.squareHls || '',
              squareHlsAvc: motion.squareHlsAvc || '',
              squarePoster: motion.squarePoster || track.artwork.albumCover,
              tallHls: motion.tallHls || '',
              tallHlsAvc: motion.tallHlsAvc || '',
              tallPoster: motion.tallPoster || track.artwork.albumCover,
            });
            artwork.config = track.artwork;
            artwork.mode = null;
            const preferred = ['square', 'tall', 'cover'].includes(prefs.artMode) ? prefs.artMode : 'square';
            artwork.setMode(preferred);
            hydrateTrackUI(track, lastLyricMeta);
          }
        })
      : Promise.resolve();

    const lyricsPromise = LP.fetchLiveLyrics(track, { includeTranslation: showTranslation })
      .then((result) => {
        data.lines = result.lines;
        data.chapters = result.chapters && result.chapters.length ? result.chapters : data.chapters;
        if (Array.isArray(result.songwriters) && result.songwriters.length) {
          track.songwriters = result.songwriters;
        }
        const timingTag = result.timing === 'word'
          ? 'word-timed'
          : result.timing === 'line'
            ? 'line-synced'
            : 'plain text';
        const transTag = result.hasTranslation
          ? ` + ${result.translationLang}${result.translationSource === 'auto' ? ' auto' : ''} translation`
          : (showTranslation && result.originalLang !== 'en' && result.originalLang !== 'unknown'
            ? ' (no official translation)'
            : '');
        lastLyricMeta = {
          source: result.source,
          sourceUrl: result.sourceUrl,
          timingTag,
          transTag,
          songwriters: Array.isArray(result.songwriters) ? result.songwriters : [],
        };
        renderChapters();
        lyrics.setLines(result.lines, lastLyricMeta);
        buildSharePicker();

        btnToggleShareEs.hidden = !result.hasTranslation;
        shareIncludeEs = Boolean(result.hasTranslation);

        const discovered = [...new Set(result.lines.map((l) => l.singerName).filter((n) => n && n !== 'Together' && n !== 'Instrumental' && n !== 'Lead' && n !== 'Feature'))];
        if (discovered.length) {
          uniqueSingers = discovered;
          signatures?.preload(discovered);
          signatures?.show(discovered[0]);
        }

        hydrateTrackUI(track, lastLyricMeta);
      })
      .catch(() => {
        lyrics.showError('Could not fetch live lyrics right now.');
        const readout = document.getElementById('lyricSourceReadout');
        if (readout) readout.textContent = 'Unavailable';
      });

    await Promise.allSettled([motionPromise, lyricsPromise]);
  }

  bootstrapPlayer();
  lyrics.update(0);
  requestAnimationFrame(frame);
})();
