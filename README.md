# UNSAID.

> *Somewhere between the lyrics, we find reflections of ourselves.*

**Live:** [unsaidbyalishan.vercel.app](https://unsaidbyalishan.vercel.app)

## Why UNSAID exists.
Every day, we share songs, lyrics, and little pieces of ourselves across social media, Discord profiles, and Messenger notes. But behind every shared song, there can be an untold story, an unspoken thought, or an emotion too heavy to put into words.

**UNSAID** is a space for everything we're thinking, feeling, and going through but struggle to express. A place where songs mean more than just music, where stories find a voice, and where you can choose your music and share the link on every platform as a moment worth sharing.

## How It Works
- **Homepage (`/`) — Create your link:** Paste any **YouTube video URL** or type a song & artist. UNSAID fetches the official metadata, checks for Apple Music animated cover art, and generates a shareable player link (`/?q=...&yt=...`).
- **Player (`/?q=...&yt=...`) — Live experience:**
  - **Animated Apple Music artwork:** Edge-cached serverless endpoint (`/api/artwork`) pulls `motionDetailSquare` (`1:1`) & `motionDetailTall` (`3:4`) HLS streams dynamically for any album on Apple Music that supports motion artwork.
  - **Live multi-provider lyrics & translations:** Fetches in priority order: **`lrc.red`** → **`BiniLyrics`** → **`LyricsPlus`** → **`Unison`** (TTML, Enhanced LRC, line LRC, or plain text) → **`LRCLIB`** (line LRC + plain-text fallback).
  - **Artist signatures:** Fetches exact-matched handwritten autographs from `artistsignature.velixir.run`, trims transparent/paper margins cleanly, and scales automatically to aspect ratio.
  - **Audio playback:** Official YouTube IFrame API mounted invisibly in-viewport for fast startup on PC, iOS Safari & Android Chrome (with optional `&yt2=` backup video ID).
  - **Single & multi-line share cards:** Export `1080 × 1350` PNG lyric cards (1–5 lines) with optional original-language lyrics toggle.

## URL Parameters
```
https://unsaidbyalishan.vercel.app/?q=Song+Name+Artist&yt=YOUTUBE_VIDEO_ID
```
Optional extras:
- `&yt2=BACKUP_VIDEO_ID` — automatic backup YouTube upload if the primary video blocks embedding
- `&sp=SPOTIFY_TRACK_ID` — adds Spotify link + preview embed in Info
- `&isrc=ISRC_CODE` — fetches exact Apple Music TTML directly from `lrc.red`
- `&gloss=short+subtitle` — adds an italic line under the artist name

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

---

Made by **[AlishanLabib](https://github.com/AlishanLabib)**
