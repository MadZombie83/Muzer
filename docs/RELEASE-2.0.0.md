# Muzer 2.0.0

Muzer is a calm, private music library cleaner from Chezburber Studios. This build adds **CD Studio** and **Vinyl & Records Studio** beside Tape Studio, fixes navigation clipping, adds a single-file Linux AppImage, and refreshes the published screenshots. It also adds **Muzer Desktop** for Windows and Linux, with an Electron window, a native SQLite catalog and paging for large libraries. Every release file is rebuilt from the same source. Muzer keeps the blue, cool-paper and navy palette blended with teal `#0C6F66` and deep purple `#642C8E`, the persistent SQLite catalog, local acoustic recognition, safe verified copies and undo, and built-in Help, About and Legal sections.

## What's new in this build

- **Muzer Desktop:** the same React interface now runs in a sandboxed Electron window with a separate local service that owns a disk-backed native SQLite catalog (`node:sqlite`) and FFmpeg. Desktop mode removes the browser 4,000-file scan limit, the 5,000-song export limit and the 500-song conversion limit. Track tables, duplicate cards, match lists and studio lists render one page at a time; artwork loads on demand and matching uses shared file hashes to narrow folder comparisons. The desktop app has a native folder picker, blocks direct access to its local service without the per-launch session token, and asks the service to finish active work before closing.
  - **Windows desktop installer:** `Muzer-Desktop-Setup-x64.exe` installs to `%LOCALAPPDATA%\Programs\Muzer-Desktop-2` with **Muzer Desktop** and **Muzer Desktop Demo** Start Menu shortcuts. It is a per-user installer and is unsigned. User data stays in the Electron user data folder when `Uninstall.exe` removes the program.
  - **Linux desktop archive:** `Muzer-Desktop-Linux-x64.tar.gz` contains the Linux x64 Electron app. Extract it and run `./Muzer-Desktop-Linux-x64/muzer` (or add `--demo`). See [DESKTOP.md](../DESKTOP.md) for details and the 50,000-file Linux benchmark.
- **CDs and Vinyl / Records:** Muzer now recognises captures from tapes, CDs and vinyl records. Each type has its own sidebar entry (`Tapes`, `CDs`, `Vinyl / Records`) when matching captures exist, with its own badge count.
  - **Tapes:** `tape`, `cassette`, `reel`, `side A / B`, or long mono low-rate recordings; 8 minutes or longer, or a named capture of at least 30 seconds.
  - **CDs:** `CD`, `CDs`, `compact disc`, `CD 1`, `disc image`, `disc rip` or `CD mix` in the selected root folder name, a subfolder name or the file name (at least 30 seconds).
  - **Vinyl / Records:** `vinyl`, `LP`, `record 1`, `record rip`, `record player`, `RPM`, `needle drop`, `turntable`, `phonograph`, `gramophone` or `shellac` in the selected root folder name, a subfolder name or the file name (at least 30 seconds). Ordinary names such as `Disc 2` or `Track 45` are not treated as captures.
  - **Saved catalogs:** unchanged cached files and restored catalog rows recompute the media type with the current rules, so existing libraries pick up CD and Vinyl / Records without clearing the catalog.
- **Shared splitting studio with media-specific details:** waveform and quiet-gap detection, manual split and merge, per-song title/artist/album fields and online lookup, then **Save to clean copy**. Each studio uses its own wording, icons, remove-noise options (tape hiss, CD noise, record noise and rumble), fallback album (`Tape recordings`, `CD recordings`, `Vinyl recordings`) and export report names (`Split from tape / CD / vinyl record with new tags`). The `mediaKind` value is saved in the SQLite catalog and restored with the catalog.
- **Navigation no longer clips:** the desktop sidebar scrolls vertically, and at narrower widths the workspace menu becomes a wrapping top menu instead of overflowing sideways. Help, About, Legal and the Information tabs also wrap and stay inside the window.
- **Linux AppImage:** `npm run appimage` (or `node scripts/build-appimage.mjs`) packages the Linux executable, desktop entry and icon as `release/Muzer-Linux-x64.AppImage`. The release provides this file beside the existing Linux and Windows downloads.
- **Updated screenshots:** all README screenshots are refreshed from the current build, and new `docs/screenshots/cds.png` and `docs/screenshots/vinyl.png` images show the CD and Vinyl & Records studios.
- **Help and About copy:** quick start, media studio topics, FFmpeg troubleshooting and About text now cover all three studio types.
- **Checks:** detection, analysis, export fallback album and catalog restore have regression and Playwright browser coverage, including a test that all workspace menu items wrap inside 1024, 800, 600 and 390 pixel wide windows. The smoke and regression suites also pass with `MUZER_NATIVE_DB=1`.

## Downloads

- `Muzer-Linux-x64` (235.4 MB) — self-contained Linux x64 browser-interface executable, rebuilt from the current source.
- `Muzer-Linux-x64.AppImage` (80.0 MB) — single-file Linux AppImage built from the same executable, with a desktop entry and icon. Run it directly or with `--demo`; if FUSE is not available, use `--appimage-extract-and-run`.
- `Muzer-Desktop-Linux-x64.tar.gz` (158.3 MB) — Muzer Desktop for Linux x64. Extract it and run `./Muzer-Desktop-Linux-x64/muzer` (or add `--demo`).
- `Muzer-Windows-x64.exe` (184.2 MB) — self-contained Windows x64 browser-interface executable, rebuilt from official Node.js 24.22.1 and Windows FFmpeg from `ffmpeg-static`.
- `Muzer-Setup-Windows-x64.exe` (74.3 MB) — per-user Windows installer for `Muzer-Windows-x64.exe` (no administrator rights needed). The installer shows the Muzer license before copying files.
- `Muzer-Desktop-Setup-x64.exe` (189.4 MB) — per-user Windows x64 installer for Muzer Desktop (Electron), with **Muzer Desktop** and **Muzer Desktop Demo** Start Menu shortcuts.
- `SHA256SUMS.txt` — SHA-256 checksums for the six release files above.

Each executable includes the legal documents and license inventory inside the package, so Help, About and Legal work offline. The Windows desktop installer and Linux desktop archive include the license, third-party notices, privacy and support documents.

## Help, About and Legal

- **Help** opens from the home screen footer or the bottom of the workspace sidebar (and at `/help`). It has a searchable quick start guide, topics for every workspace including **Tape Studio**, **CD Studio** and **Vinyl & Records Studio**, data locations, privacy, updates, uninstall and troubleshooting, plus command line options.
- **About** opens from the same places (and at `/about`). It shows the version, developer Chezburber Studios, support email, release and source links, privacy summary and components.
- **Legal** opens from the same places (and at `/legal`). It has plain-language summaries and the full text of `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt`, `PRIVACY.md` and `SECURITY.md`. The same files are served locally at `/legal-files/…`, including the npm license inventory at `/legal-files/licenses/NPM-DEPENDENCIES.txt`.
- `PRIVACY.md` is the public privacy policy. `README.md`, `SUPPORT.md`, `DESKTOP.md`, issue templates, package metadata and installer publisher/version details are updated for distribution.
- The executable launcher accepts `--version`, and its `--help` text includes the support address and project link.

## Verification

- Source: `npm run build` (TypeScript and Vite), `npm test` (smoke and regression), `npm test` with `MUZER_NATIVE_DB=1`, `npm run licenses:check` (`100` production packages and `98` copied license files) and `git diff --check` passed. The regression suite includes CD and Vinyl/Records capture detection (including root-folder names), false-positive checks for `Disc 2` and `Track 45`, analysis, fallback-album export and report text for both CD and vinyl, unchanged-file reuse and restoration of a saved catalog with old media fields.
- Browser: all `14` Playwright tests passed with `npm run test:browser`, including `2` new tests for the CD and Vinyl / Records studios, their Help topics, and wrapped top navigation at 1024, 800, 600 and 390 pixel widths.
- Linux executable and AppImage: tested from a separate working folder with a fresh cache. `--version` shows `2.0.0` and `--help` lists the options and support address. Both artifacts served the app shell at `/help`, embedded `SUPPORT.md` and license routes (`404` for an unknown license), reported catalog, acoustic and FFmpeg support, and completed the 27-file demo scan (`2` tape captures, `0` CD, `0` vinyl/record).
- Muzer Desktop for Linux: launched the packaged Electron app under a virtual display with a fresh profile. The renderer loaded at the local address, the session token blocked an unauthenticated request (`403`), the folder picker bridge was present, and a 27-track local scan finished and saved the native `catalog.sqlite3`.
- Windows executable: rebuilt with matching Node.js 24.22.1 SEA data and verified under Wine 10 on Linux with a fresh prefix. `--version` and `--help` show `2.0.0`; the portable app started a win32 demo server, served Help (`200`), `SUPPORT.md` and license routes, and completed the 27-file demo scan (`2` tape captures, `0` CD, `0` vinyl/record). Native Windows hardware was not available.
- Classic Windows installer under Wine 10: the NSIS script compiled with the Muzer license page; silent install placed `Muzer.exe` with the same SHA-256 as the portable executable, created Start Menu shortcuts including **Muzer Demo**, added publisher `Chezburber Studios`, version and project/update URLs to the uninstall registry entry, and the installed executable reported `Muzer 2.0.0`; silent uninstall removed the program and shortcuts, while user data stayed in place.
- Windows desktop installer: the installer payload matched the source `desktop/main.cjs`, `preload.cjs`, bundled `desktop/service.cjs` and built `dist`. Under Wine 10 with a fresh prefix, silent install placed a `Muzer.exe` with the same SHA-256 as the payload and created the **Muzer Desktop** and **Muzer Desktop Demo** Start Menu shortcuts; silent uninstall removed the program and shortcuts and kept user data. Native Windows hardware was not available.

## Known limits

- Acoustic recognition is conservative. Heavy remixes, live versions, different edits, very short clips and songs inside a long capture mixture may not match.
- DRM-protected M4P files cannot be decoded or converted.
- Tape, CD and record gap detection are heuristics; listen and adjust cuts before exporting. Unnamed captures shorter than 8 minutes are only offered when their file or folder name has a media keyword (and they are at least 30 seconds).
- The bundled demo library has only tape captures, so **CDs** and **Vinyl / Records** appear only for folders that contain matching captures.
- Saved recording plans, metadata edits, lookup results, Duplicates picks and manual include toggles last for the current workspace; the SQLite catalog, audio caches, Waveforms choices, history, receipts and journal persist across restarts.
- Muzer Desktop ships for Windows x64 and Linux x64 only. Its track metadata still loads into renderer memory for the full catalog, and folders with highly repetitive content can still produce many candidate pairs; see [DESKTOP.md](../DESKTOP.md) for benchmark details.
- macOS has no prebuilt executable or desktop package. Build the browser executable with `npm run exe` on a Mac.
- Muzer Desktop and the Linux AppImage are unsigned. The Linux AppImage needs FUSE for a direct run; use `--appimage-extract-and-run` when FUSE is unavailable.
- Muzer-owned code is source-available proprietary software; see [LICENSE.txt](../LICENSE.txt) and [THIRD-PARTY-NOTICES.txt](../THIRD-PARTY-NOTICES.txt).
