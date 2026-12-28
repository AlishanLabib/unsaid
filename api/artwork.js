/* ==========================================================================
   Vercel Serverless Function: GET /api/artwork?albumId=...&storefront=us
   Fetches official Apple Music album page server-side (bypassing browser CORS),
   extracts `motionDetailSquare` & `motionDetailTall` HLS video streams, and
   resolves H.264 (avc1) single-variant playlists for cross-browser playback.
   ========================================================================== */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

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
      .replace('{w}', key === 'tallVideoArtwork' ? '1080' : '1080')
      .replace('{h}', key === 'tallVideoArtwork' ? '1440' : '1080')
      .replace('{f}', 'jpg');
  }
  return {
    master: videoMatch[1].replace(/\\u002F/g, '/'),
    poster,
    bgColor: bgMatch ? `#${bgMatch[1]}` : null,
  };
}

async function resolveAvcVariant(masterUrl) {
  try {
    const res = await fetch(masterUrl, { headers: { 'User-Agent': UA } });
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
      // Prefer crisp 1080p-class H.264 stream (not oversized 4K HEVC)
      if (!best || (width >= 720 && width <= 1440 && (best.width < 720 || width > best.width)) || (best.width < 720 && width > best.width)) {
        best = { width, url: fullUri };
      }
    }
    return best ? best.url : null;
  } catch (_) {
    return null;
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawAlbumId = String(req.query.albumId || '').replace(/[^0-9]/g, '');
  const storefront = String(req.query.storefront || 'us').toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || 'us';
  const rawUrl = String(req.query.url || '').trim();

  let targetUrl = null;
  if (rawAlbumId) {
    targetUrl = `https://music.apple.com/${storefront}/album/${rawAlbumId}`;
  } else if (/^https:\/\/music\.apple\.com\/[a-z]{2}\/album\//i.test(rawUrl)) {
    targetUrl = rawUrl;
  } else {
    return res.status(400).json({ error: 'Provide albumId or a valid music.apple.com album URL' });
  }

  try {
    const pageRes = await fetch(targetUrl, {
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!pageRes.ok) {
      return res.status(pageRes.status).json({ error: `Apple Music returned ${pageRes.status}` });
    }
    const html = await pageRes.text();

    const sq = pickBlock(html, 'videoArtwork');
    const tl = pickBlock(html, 'tallVideoArtwork');

    const [sqAvc, tlAvc] = await Promise.all([
      sq ? resolveAvcVariant(sq.master) : Promise.resolve(null),
      tl ? resolveAvcVariant(tl.master) : Promise.resolve(null),
    ]);

    return res.status(200).json({
      found: Boolean(sq || tl),
      albumId: rawAlbumId || null,
      squareHls: sq ? sq.master : null,
      squareHlsAvc: sqAvc || (sq ? sq.master : null),
      squarePoster: sq ? sq.poster : null,
      tallHls: tl ? tl.master : null,
      tallHlsAvc: tlAvc || (tl ? tl.master : null),
      tallPoster: tl ? tl.poster : null,
      bgColor: (sq && sq.bgColor) || (tl && tl.bgColor) || null,
    });
  } catch (err) {
    return res.status(502).json({ error: 'Failed to fetch Apple Music artwork' });
  }
};
