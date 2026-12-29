/* ==========================================================================
   Vercel Serverless Function: /api/yt
   Same-origin proxy for YouTube oEmbed so browsers with strict tracking
   blockers (Brave Shields, Firefox ETP, Safari ITP) reliably resolve titles.
   GET /api/yt?id=VIDEO_ID
   ========================================================================== */

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');

  const rawId = String((req.query && req.query.id) || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(rawId)) {
    return res.status(400).json({ ok: false, error: 'Invalid YouTube video ID' });
  }

  const target = `https://www.youtube.com/watch?v=${encodeURIComponent(rawId)}`;
  const sources = [
    `https://www.youtube.com/oembed?url=${encodeURIComponent(target)}&format=json`,
    `https://noembed.com/embed?url=${encodeURIComponent(target)}`,
  ];

  for (const url of sources) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const resp = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data && data.title) {
        return res.status(200).json({
          ok: true,
          id: rawId,
          title: data.title,
          author_name: data.author_name || '',
          thumbnail_url: data.thumbnail_url || `https://i.ytimg.com/vi/${rawId}/hqdefault.jpg`,
        });
      }
    } catch (_) {}
  }

  return res.status(502).json({ ok: false, error: 'Unable to resolve YouTube metadata' });
};
