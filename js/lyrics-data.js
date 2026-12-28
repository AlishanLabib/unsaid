/* ==========================================================================
   UNSAID Platform Default Config (Zero hardcoded song!)
   When opened at `/` with no URL parameters, UNSAID shows the Creator homepage
   so anyone can paste a YouTube / YT Music link or search any song to generate
   a shareable player link (`/?q=...&yt=...`).
   ========================================================================== */

window.UNSAID_CONFIG = {
  brand: 'UNSAID',
  tagline: 'Somewhere between the lyrics, we find reflections of ourselves.',
  author: 'AlishanLabib',
  authorUrl: 'https://github.com/AlishanLabib',
  signatureApi: 'https://artistsignature.velixir.run',
  artworkApi: '/api/artwork',
};

window.SONG_DATA = {
  track: {
    title: '',
    artists: '',
    gloss: '',
    album: '',
    trackNumber: null,
    releaseDate: '',
    durationMs: 180000,
    genre: '',
    isrc: '',
    collectionId: null,
    songwriters: [],
    singerNames: {
      v1: 'Lead',
      v2: 'Feature',
      v1000: 'Together',
    },
    youtubeId: '',
    youtubeFallbackIds: [],
    youtubeMusicUrl: '',
    youtubeUrl: '',
    spotifyUrl: '',
    spotifyTrackId: '',
    appleMusicUrl: '',
    author: window.UNSAID_CONFIG.author,
    authorUrl: window.UNSAID_CONFIG.authorUrl,
    artwork: {
      squareHls: '',
      squareHlsAvc: '',
      squareMp4: '',
      tallHls: '',
      tallHlsAvc: '',
      tallMp4: '',
      squarePoster: '',
      tallPoster: '',
      albumCover: '',
    },
  },
  chapters: [{ label: 'Intro', time: 0, singer: 'v1000' }],
  lines: [],
};
