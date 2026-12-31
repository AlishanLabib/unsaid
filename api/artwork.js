/* ==========================================================================
   Vercel Serverless Function: GET /api/artwork?albumId=...&storefront=us
   Fetches official Apple Music album page server-side (bypassing browser CORS),
   extracts `motionDetailSquare` & `motionDetailTall` HLS video streams, and
   resolves H.264 (avc1) single-variant playlists for cross-browser playback.

   When a specific edition (e.g. clean / edited / regional duplicate) lacks
   motion artwork, automatically extracts sibling edition IDs directly from
   the Apple Music page HTML (e.g. `/album/<slug>/<siblingId>`) — plus an
   iTunes song-search fallback — so every supported album animates reliably.
   ========================================================================== */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*[\(\[]\s*(?:deluxe|expanded|bonus\s*track|explicit|clean|cleaned|edited|special|collector'?s|international|anniversary)(?:\s+edition|\s+version)?\s*[\)\]]/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function pickBlock(html, key) {
  const needle = `"${key}":`;
  const idx = html.indexOf(needle);
  if (idx === -1) return null;
  const slice = html.slice(idx, idx + 2200);
  const videoMatch = slice.match(/"video":"(https:\/\/[^"]+\.m3u8[^"]*)"/);
  if (!videoMatch) return null;
  const previewMatch = slice.match(/"url":"(https:\/\/is\d-ssl\.mzstatic\.com\/[^"]+)"/);
  const bgMatch = slice.match(/"bgColor":"([0-9a-fA-F]{6})"/);
  let poster = null;
  if (previewMatch) {
    poster = previewMatch[1]
      .replace('{w}', '1080')
      .replace('{h}', key === 'tallVideoArtwork' ? '1440' : '1080')
      .replace('{f}', 'jpg');
  }
  return {
    master: videoMatch[1].replace(/\\u002F/g, '/'),
    poster,
    bgColor: bgMatch ? `#${bgMatch[1]}` : null,
  };
}

function extractSameAlbumSiblingsFromHtml(html, currentAlbumId) {
  const canonMatch = html.match(/<link[^>]+rel="canonical"[^>]+href="https:\/\/music\.apple\.com\/([a-z]{2})\/album\/([^/"?]+)\/\d+"/i)
    || html.match(/property="og:url"\s+content="https:\/\/music\.apple\.com\/([a-z]{2})\/album\/([^/"?]+)\/\d+"/i);
  if (!canonMatch) return [];

  const sf = canonMatch[1].toLowerCase();
  const slug = canonMatch[2];
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`/album/${escaped}/(\\d+)`, 'g');
  const seen = new Set([String(currentAlbumId || '')]);
  const ids = [];
  let m;
  while ((m = rx.exec(html)) !== null) {
    const id = m[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push({ id, sf });
    if (ids.length >= 6) break;
  }
  return ids;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, Object.assign({}, opts, { signal: ctrl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function resolveAvcVariant(masterUrl) {
  try {
    const res = await fetchWithTimeout(masterUrl, { headers: { 'User-Agent': UA } }, 5000);
    if (!res.ok) return null;
    const text = await res.text();
    const lines = text.split(/\r?\n/);
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (!ln.startsWith('#EXT-X-STREAM-INF:')) continue;
      if (!/CODECS="[^"]*avc1/i.test(ln)) continue;
      const resMatch = ln.match(/RESOLUTION=(\d+)x(\d+)/);
      const width = resMatch ? parseInt(resMatch[1], 10) : 0;
      const uri = (lines[i + 1] || '').trim();
      if (!uri || uri.startsWith('#')) continue;
      const fullUri = /^https?:\/\//i.test(uri)
        ? uri
        : new URL(uri, masterUrl).toString();
      if (!best || (width >= 720 && width <= 1440 && (best.width < 720 || width > best.width)) || (best.width < 720 && width > best.width)) {
        best = { width, url: fullUri };
      }
    }
    return best ? best.url : null;
  } catch (_) {
    return null;
  }
}

async function parseMotionFromHtml(html) {
  const sq = pickBlock(html, 'videoArtwork');
  const tl = pickBlock(html, 'tallVideoArtwork');
  if (!sq && !tl) return { found: false };

  const [sqAvc, tlAvc] = await Promise.all([
    sq ? resolveAvcVariant(sq.master) : Promise.resolve(null),
    tl ? resolveAvcVariant(tl.master) : Promise.resolve(null),
  ]);

  return {
    found: true,
    squareHls: sq ? sq.master : null,
    squareHlsAvc: sqAvc || (sq ? sq.master : null),
    squarePoster: sq ? sq.poster : null,
    tallHls: tl ? tl.master : null,
    tallHlsAvc: tlAvc || (tl ? tl.master : null),
    tallPoster: tl ? tl.poster : null,
    bgColor: (sq && sq.bgColor) || (tl && tl.bgColor) || null,
  };
}

async function fetchAlbumHtml(url) {
  const pageRes = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'en-US,en;q=0.9',
    },
  }, 6500);
  if (!pageRes.ok) return { status: pageRes.status, html: '' };
  return { status: 200, html: await pageRes.text() };
}

async function findSiblingAlbumsViaItunes(albumId, storefront) {
  try {
    const lookupUrl = `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song&country=${encodeURIComponent(storefront.toUpperCase())}`;
    const lookupRes = await fetchWithTimeout(lookupUrl, { headers: { 'User-Agent': UA } }, 5000);
    if (!lookupRes.ok) return [];
    const lookupJson = await lookupRes.json();
    const col = (lookupJson.results || []).find((r) => r.wrapperType === 'collection');
    const firstSong = (lookupJson.results || []).find((r) => r.wrapperType === 'track' && r.kind === 'song');
    if (!col || !col.collectionName || !col.artistName) return [];

    const targetAlbum = normalizeText(col.collectionName);
    const targetArtist = normalizeText(col.artistName);
    const term = firstSong ? `${firstSong.trackName} ${col.artistName}` : `${col.collectionName} ${col.artistName}`;
    const sUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=20&country=${encodeURIComponent(storefront.toUpperCase())}`;
    const sRes = await fetchWithTimeout(sUrl, { headers: { 'User-Agent': UA } }, 5000);
    if (!sRes.ok) return [];
    const sJson = await sRes.json();

    const seen = new Set([String(albumId)]);
    const out = [];
    for (const r of (sJson.results || [])) {
      const cid = String(r.collectionId || '');
      if (!cid || seen.has(cid)) continue;
      if (normalizeText(r.collectionName) !== targetAlbum) continue;
      const rArtist = normalizeText(r.artistName);
      if (rArtist !== targetArtist && !rArtist.includes(targetArtist) && !targetArtist.includes(rArtist)) continue;
      seen.add(cid);
      const priority = r.collectionExplicitness === 'explicit' ? 30 : r.collectionExplicitness === 'cleaned' ? -20 : 0;
      out.push({ id: cid, sf: storefront.toLowerCase(), priority });
    }
    out.sort((a, b) => b.priority - a.priority);
    return out.slice(0, 4);
  } catch (_) {
    return [];
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawAlbumId = String((req.query && req.query.albumId) || '').replace(/[^0-9]/g, '');
  const storefront = String((req.query && req.query.storefront) || 'us').toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || 'us';
  const rawUrl = String((req.query && req.query.url) || '').trim();

  let targetUrl = null;
  if (rawAlbumId) {
    targetUrl = `https://music.apple.com/${storefront}/album/${rawAlbumId}`;
  } else if (/^https:\/\/music\.apple\.com\/[a-z]{2}\/album\//i.test(rawUrl)) {
    targetUrl = rawUrl;
  } else {
    return res.status(400).json({ error: 'Provide albumId or a valid music.apple.com album URL' });
  }

  try {
    // 1. Fetch exact requested album edition
    const primaryPage = await fetchAlbumHtml(targetUrl);
    if (primaryPage.status === 200 && primaryPage.html) {
      const primary = await parseMotionFromHtml(primaryPage.html);
      if (primary.found) {
        return res.status(200).json(Object.assign({
          found: true,
          albumId: rawAlbumId || null,
          matchedAlbumId: rawAlbumId || null,
        }, primary));
      }

      // 2. Check sibling editions linked right inside Apple Music's album HTML (e.g. explicit vs cleaned)
      const htmlSiblings = extractSameAlbumSiblingsFromHtml(primaryPage.html, rawAlbumId);
      const siblings = htmlSiblings.length
        ? htmlSiblings
        : (rawAlbumId ? await findSiblingAlbumsViaItunes(rawAlbumId, storefront) : []);

      if (siblings.length) {
        const results = await Promise.all(
          siblings.map(async (sib) => {
            try {
              const p = await fetchAlbumHtml(`https://music.apple.com/${sib.sf}/album/${sib.id}`);
              if (p.status !== 200 || !p.html) return null;
              const m = await parseMotionFromHtml(p.html);
              return m.found ? { sib, m } : null;
            } catch (_) {
              return null;
            }
          })
        );
        const hit = results.find(Boolean);
        if (hit) {
          return res.status(200).json(Object.assign({
            found: true,
            albumId: rawAlbumId || null,
            matchedAlbumId: hit.sib.id,
          }, hit.m));
        }
      }
    }

    return res.status(200).json({
      found: false,
      albumId: rawAlbumId || null,
      matchedAlbumId: null,
      squareHls: null,
      squareHlsAvc: null,
      squarePoster: null,
      tallHls: null,
      tallHlsAvc: null,
      tallPoster: null,
      bgColor: null,
    });
  } catch (_) {
    return res.status(502).json({ error: 'Failed to fetch Apple Music artwork' });
  }
};
