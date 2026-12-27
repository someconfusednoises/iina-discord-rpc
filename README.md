<div align="center">
  <img src="assets/icon.png" width="112" height="112" alt="IINA Discord Rich Presence" />
  <h1>IINA Discord Rich Presence</h1>
  <p>Show what you are watching or listening to in <a href="https://iina.io/">IINA</a> on your Discord profile, completely offline over local IPC.</p>
  <p><img src="assets/badges.svg" alt="v1.0.1, IINA 1.4+, macOS arm64 and x86_64, Offline IPC" /></p>
</div>

<br />

## Install

Requires **IINA 1.4+** and the **Discord desktop app** on macOS (Apple Silicon or Intel).

1. Open **IINA > Settings > Plugins**.
2. Click **Install from GitHub...** and enter:
   ```
   someconfusednoises/iina-discord-rpc
   ```
3. Turn on **Discord Rich Presence** and restart IINA if prompted.

## Features

- Cleans movie, TV, anime, music, and stream filenames into readable titles and episode tags, falling back to the filename itself if nothing matches cleanly.
- Four built-in presets (Clean, Cinephile, Minimal, Music) plus custom text templates.
- Switches automatically between Watching and Listening for video, audio, and IINA Music Mode.
- Follows IINA's language across 10 locales (English, Romanian, German, French, Spanish, Italian, Portuguese, Japanese, Chinese, Korean), with English fallback.
- Handles multiple open IINA windows through a single helper process that exits when IINA quits.
- Shows **Browsing Jellyfin** while the browser window of the [Jellyfin plugin](https://github.com/mhajder/iina-jellyfin) is open and nothing is playing.
- Privacy Mode, folder/keyword blacklist, and optional auto-hide timer while paused.
- Live preview card inside both the IINA sidebar and plugin settings.

## Presets

| Preset | Shown on Discord |
| :--- | :--- |
| Clean | **Black Clover 2nd Season - E12**<br>(JP, CC EN) |
| Cinephile | **Blade Runner 2049 (2017)**<br>4K DV 24fps (EN, CC) |
| Minimal | **A Complete Unknown (2024)**<br>4K DV 24fps |
| Music | **Give Life Back to Music**<br>Daft Punk - Random Access Memories (FLAC) |
| Custom | Build your own two-line layout with the template variables below |

<details>
<summary>Filename cleanup examples</summary>

| Filename | Parsed output |
| :--- | :--- |
| `A.Complete.Unknown.2024.2160p.WEB-DL.DDP5.1.Atmos.H.265.mkv` | `A Complete Unknown (2024)` |
| `Blade.Runner.2049.2017.2160p.UHD.BluRay.REMUX.HDR.mkv` | `Blade Runner 2049 (2017)` |
| `Severance.S02E01E02.1080p.ATVP.WEB-DL.H.265.mkv` | `Severance - S02E01-E02` |
| `[SubsPlease] Hotel Inhumans S2 - 12 (1080p) [36E2DAB5].mkv` | `Hotel Inhumans - S02E12` |
| `[HorribleSubs]_One_Piece_-_1089_[1080p].mkv` | `One Piece - E1089` |
| `[REC].2007.1080p.BluRay.x264.mkv` | `[REC] (2007)` |
| `01. Daft Punk - Give Life Back to Music [FLAC 24-96].flac` *(untagged audio)* | `Give Life Back to Music` / `Daft Punk (FLAC)` |
| `Kendrick Lamar - GNX (2024) Mp3 320kbps.mp3` *(untagged audio)* | `GNX (2024)` / `Kendrick Lamar (MP3)` |
| `S01E01.mkv` *(unparseable fallback)* | `S01E01` |

</details>

<details>
<summary>Custom template variables</summary>

- Media: `clean_title`, `title`, `filename`, `year`, `se`, `season`, `episode`, `chapter`, `playlist`
- Badges: `video_badge`, `track_badges`, `audio_badge`, `sub_badge`, `music_badge`
- Video and audio: `resolution`, `hdr`, `fps`, `codec`, `audio`, `audio_lang`, `sub_lang`, `bitrate`, `speed`
- Playback and music: `status`, `elapsed`, `duration`, `remaining`, `percent`, `artist`, `album`

Wrap any variable in curly braces (for example `{clean_title}`). Empty values and extra separators collapse automatically.

</details>

## Keyboard shortcuts

All controls are also available in the macOS menu bar under **Plugins > Discord Rich Presence**.

| Shortcut | Action |
| :--- | :--- |
| `Shift + D` | Toggle Discord Rich Presence |
| `Shift + P` | Toggle Privacy Mode |
| `Option + Shift + D` | Show Discord sidebar |
| `Option + Shift + 1` | Preset: Clean |
| `Option + Shift + 2` | Preset: Cinephile |
| `Option + Shift + 3` | Preset: Minimal |
| `Option + Shift + 4` | Preset: Music |
| `Option + Shift + A` | Activity: Auto |
| `Option + Shift + W` | Activity: Watching |
| `Option + Shift + L` | Activity: Listening |
| `Option + Shift + R` | Timestamp: Progress Bar |
| `Option + Shift + E` | Timestamp: Elapsed |
| `Option + Shift + H` | Timestamp: Hidden |

## Permissions and privacy

This plugin does not request `network-request` and makes no external connections.

- `file-system`: writes temporary playback state for the bundled local Discord IPC helper and reads `locales.js`.
- The helper checks the position and size of IINA's own windows to notice the Jellyfin browser. It cannot read their titles or contents, and needs no Screen Recording permission.
- `show-osd`: shows brief on-screen notifications when toggling presence, Privacy Mode, or presets.

## Troubleshooting

- **Stuck on "Waiting for Discord..."**: Discord Rich Presence requires the Discord desktop app running locally; Discord in a web browser does not expose a local IPC socket.
- **Status does not appear on your Discord profile**: check **Discord > Settings > Activity Privacy** and make sure **Share your detected activities with others** is turned on.

## Development

Link the repository directly into IINA:

```bash
git clone https://github.com/someconfusednoises/iina-discord-rpc.git
/Applications/IINA.app/Contents/MacOS/iina-plugin link ./iina-discord-rpc
```

Pack a distributable `.iinaplgz` archive:

```bash
/Applications/IINA.app/Contents/MacOS/iina-plugin pack ./iina-discord-rpc
```

<details>
<summary>Rebuilding the universal Go helper binary</summary>

The bundled `discord` executable is built from `helper/` using only the Go standard library and macOS CoreGraphics (needs the Xcode command line tools):

```bash
cd helper
export CGO_ENABLED=1 GOOS=darwin MACOSX_DEPLOYMENT_TARGET=13.0
GOARCH=arm64 CC="clang -arch arm64" go build -trimpath -ldflags="-s -w" -o /tmp/discord-arm64 .
GOARCH=amd64 CC="clang -arch x86_64" go build -trimpath -ldflags="-s -w" -o /tmp/discord-amd64 .
lipo -create -output ../discord /tmp/discord-arm64 /tmp/discord-amd64
rm -f /tmp/discord-arm64 /tmp/discord-amd64
```

</details>
