# UNSAID.

> *Somewhere between the lyrics, we find reflections of ourselves.*

**Live:** [unsaidbyalishan.vercel.app](https://unsaidbyalishan.vercel.app)

## Why UNSAID exists.
Every day, we share songs, lyrics, and little pieces of ourselves across social media, Discord profiles, and Messenger notes. But behind every shared song, there can be an untold story, an unspoken thought, or an emotion too heavy to put into words.

**UNSAID** is a space for everything we're thinking, feeling, and going through but struggle to express. A place where songs mean more than just music, where stories find a voice, and where you can choose your music and share the link on every platform as a moment worth sharing.

## Features
- **Creator Homepage (`/`)**
  - Paste any **YouTube link**, an existing **UNSAID share link** (to edit/update it), or search by **song name & artist**.
  - **Live Version Picker:** Shows matching studio tracks with cover art, album, duration, and `Original` vs `Remix` / `DJ Mix` / `Instrumental` badges so you always lock the exact recording.
  - **Best-Sync Audio Suggestions:** Detects Music Videos vs `- Topic` uploads and provides 1-click **`Topic Audio ↗`**, **`Official Audio ↗`**, and **`Lyric Video ↗`** search links plus a **`Swap YT link`** button.
  - **Full Scroll Support:** Smooth scrolling across desktop, laptop, iOS Safari, and Android Chrome even when results, previews, and optional fields are open.
- **Player (`/?q=...&yt=...`)**
  - **Smart Metadata & Multi-Storefront Lookup:** Automatically strips noisy prefixes/tags (`Lyrical:`, `Full Song:`, `(feat. ...)`, `(Mixed)`, `[Official Video]`, etc.) and searches iTunes `US` → `GB` → `IN` storefronts, with YouTube thumbnail fallback if metadata is unavailable.
  - **Dynamic Apple Music Animated Artwork:** Edge-cached serverless route (`/api/artwork`) pulls `motionDetailSquare` (`1:1`) & `motionDetailTall` (`3:4`) HLS motion streams for supported albums.
  - **Ranked Multi-Provider Lyrics:** Queries **`lrc.red`**, **`BiniLyrics`**, **`LyricsPlus`**, **`Unison`**, and **`LRCLIB`** in parallel with strict title/artist/duration gating and picks the highest timing quality (**`word` > `line` > `plain`**).
  - **Original-Script Bangla Mode:** Automatically detects Bangla songs (`lang=bn` or Bengali Unicode script) and displays pure original Bangla lyrics using `Noto Sans Bengali` with no English translation clutter.
  - **Artist Signatures:** Fetches exact-matched handwritten autographs from [`artistsignature.velixir.run`](https://artistsignature.velixir.run/), trims empty/paper margins on canvas, and scales dynamically.
  - **Fast YouTube Audio Playback:** Official YouTube IFrame API kept mounted in-viewport for reliable startup on PC, iOS Safari, and Android Chrome, with optional `&yt2=` backup video failover and clean fallback link to YouTube if an uploader blocks embedding.
  - **Shareable Lyric Cards:** Export single or multi-line (up to 5 lines) `1080 × 1350` PNG lyric cards with an optional `ORIG` toggle for bilingual tracks.

## URL Parameters
```text
https://unsaidbyalishan.vercel.app/?q=Song+Name+Artist&yt=YOUTUBE_VIDEO_ID
```

Optional parameters (generated automatically by the homepage picker):
| Param | Purpose |
| --- | --- |
| `yt` | Primary YouTube video ID |
| `yt2` | Backup YouTube video ID (auto-used if `yt` blocks embedding) |
| `albumId` | Locks exact Apple Music / iTunes album metadata & motion artwork |
| `sf` | Two-letter storefront code (`us`, `gb`, `in`, etc.) |
| `dur` | Expected track duration in seconds for accurate lyric matching |
| `sp` | Spotify track ID (adds Spotify link + preview embed in Info) |
| `isrc` | Exact recording ISRC for direct `lrc.red` TTML lookup |
| `gloss` | Optional italic subtitle line under the artist name |
| `tr` | `0` to show original lyrics only (omit or `1` to show translation with original) |

## Keyboard Shortcuts (Player)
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
├── api/artwork.js          # Vercel serverless proxy for Apple Music HLS motion artwork
├── css/styles.css          # Responsive design system, home & player layouts
├── js/app.js               # Creator homepage & player orchestrator
├── js/artwork.js           # HLS animated artwork controller (with safe fallback)
├── js/artist-signature.js  # Exact-match artist signature fetcher & ink cleaner
├── js/lyrics-data.js       # Song-agnostic runtime config & state container
├── js/lyrics-engine.js     # GPU-composited word-by-word lyrics scroller
├── js/lyrics-providers.js  # Strict multi-provider lyrics & metadata engine
├── js/player.js            # YouTube IFrame playback engine + backup failover
├── js/share-card.js        # 1080×1350 PNG lyric card generator
├── vendor/hls.min.js       # Bundled hls.js for cross-browser HLS playback
├── index.html              # Single-page shell for `/` and `/?q=...`
└── vercel.json             # Clean URLs & cache headers
```

## Run Locally
Serve the repo root with any static HTTP server (note `/api/artwork` requires Vercel or `vercel dev` for Apple Music HLS motion artwork):
```bash
npx serve .
```

---

Made by **[AlishanLabib](https://github.com/AlishanLabib)**
