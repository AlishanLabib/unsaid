# UNSAID.

> *Somewhere between the lyrics, we find reflections of ourselves.*

**Live:** [unsaidbyalishan.vercel.app](https://unsaidbyalishan.vercel.app)

## Why UNSAID exists
Every day, we share songs, lyrics, and little pieces of ourselves across social media, Discord profiles, and Messenger notes. Behind every shared song, there can be an untold story, an unspoken thought, or an emotion too heavy to put into words.

**UNSAID** is a space for everything we're thinking, feeling, and going through but struggle to express — where you can choose your music and share the link on every platform as a moment worth sharing.

## Features
- **Creator Homepage (`/`)**
  - Paste any **YouTube link**, an existing **UNSAID share link** (to edit or update it), or search by **song name & artist**.
  - **Live YouTube Audio Suggestions:** Finds real clickable YouTube uploads via `/api/yt` and ranks them for best lyric sync: **`Topic / Audio`** → **`Official Audio`** → **`Lyrics`**.
  - **Exact Metadata Picker:** Displays matching studio tracks with cover art, album, duration, and `Original` vs `Remix` / `DJ Mix` / `Instrumental` badges.
  - **`Translate with lyrics` Switch:** Defaults **ON** (shows translation with original underneath); toggle **OFF** (`&tr=0`) for original lyrics only.
- **Player (`/?q=...&yt=...`)**
  - **Apple Music Animated Artwork:** Edge-cached `/api/artwork` proxy loads `1:1` and `3:4` HLS motion covers for supported albums, with HD cover and YouTube thumbnail fallback.
  - **Ranked Multi-Provider Lyrics:** Queries **`lrc.red`** (direct ISRC + `search.json`), **`BiniLyrics`**, **`LyricsPlus`**, **`Unison`**, and **`LRCLIB`** in parallel with strict title/artist/duration gating (`word` > `line` > `plain`).
  - **Smart Translation:** Uses official embedded TTML `<translations>` first and falls back to automatic English translation for any non-English track (including Bangla, rendered with `Noto Sans Bengali`) when **`Translate with lyrics`** is **ON**. Turn it **OFF** (`&tr=0`) for original lyrics only.
  - **Lyrics Source Credit:** Displays a clickable source credit, sync mode, translation mode, and songwriters right after the final lyric line.
  - **Artist Signatures:** Fetches exact-matched autographs from [`artistsignature.velixir.run`](https://artistsignature.velixir.run/) and renders clean white ink.
  - **YouTube Playback & Failover:** Official YouTube IFrame API mounted in-viewport for reliable startup on PC, iOS Safari, and Android Chrome, with optional `&yt2=` backup video failover.
  - **Shareable Lyric Cards:** Export 1–5 line `1080 × 1350` PNG lyric cards with an optional `ORIG` toggle for bilingual tracks.

## URL Parameters
```text
https://unsaidbyalishan.vercel.app/?q=Song+Name+Artist&yt=YOUTUBE_VIDEO_ID
```

| Param | Description |
| --- | --- |
| `q` | Song title and artist query |
| `yt` | Primary YouTube video ID |
| `yt2` | Optional backup YouTube video ID (used if `yt` blocks embedding) |
| `albumId` | Locks exact Apple Music / iTunes album metadata and motion artwork |
| `sf` | Two-letter storefront code (`us`, `gb`, `in`, etc.) |
| `dur` | Expected track duration in seconds for accurate lyric matching |
| `tr` | `0` for original lyrics only (omit or `1` to translate when available) |
| `sp` | Spotify track ID (adds Spotify link and preview embed in Info) |
| `isrc` | Recording ISRC for direct `lrc.red` TTML lookup |
| `gloss` | Optional italic subtitle line under the artist name |

## Keyboard Shortcuts
| Key | Action |
| --- | --- |
| `Space` | Play / Pause |
| `←` / `→` | Seek −5s / +5s |
| `↑` / `↓` | Previous / Next lyric line |
| `M` | Mute / Unmute |
| `A` | Cycle artwork mode (`1:1` → `3:4` → `Cover`) |
| `U` | Open *Why UNSAID exists.* |
| `L` | Toggle Loop |

## Project Structure
```text
├── api/
│   ├── artwork.js          # Vercel proxy for Apple Music HLS motion artwork
│   └── yt.js               # Vercel proxy for YouTube oEmbed & ranked suggestions
├── css/styles.css          # Responsive design system, creator & player layouts
├── js/
│   ├── app.js              # Creator homepage & player orchestrator
│   ├── artist-signature.js # Exact-match signature fetcher & ink cleaner
│   ├── artwork.js          # HLS animated artwork controller
│   ├── lyrics-data.js      # Song-agnostic runtime config
│   ├── lyrics-engine.js    # GPU-composited lyrics scroller & source credit footer
│   ├── lyrics-providers.js # Multi-provider lyrics, metadata & translation engine
│   ├── player.js           # YouTube IFrame playback engine + backup failover
│   └── share-card.js       # 1080×1350 PNG lyric card generator
├── vendor/hls.min.js       # Bundled hls.js for cross-browser HLS playback
├── index.html              # Single-page app shell
└── vercel.json             # Clean URLs & cache headers
```

## Local Development
Serve statically for UI testing, or run with Vercel CLI to enable `/api/artwork` and `/api/yt`:
```bash
npx vercel dev
```

---

Made by **[AlishanLabib](https://github.com/AlishanLabib)**
