# Muzer

Developed by **Chezburber Studios**. Support: **chezburbermerch@gmail.com**.

[Downloads](https://github.com/MadZombie83/Muzer/releases/latest) · [Release notes](docs/RELEASE-2.0.0.md) · [Desktop app](DESKTOP.md) · [Support](SUPPORT.md) · [Privacy](PRIVACY.md) · [License](#license)

**Give every song its name back.** Muzer is a calm, private music library cleaner. It keeps a **persistent SQLite catalog** of your music, scans **one or more source folders** incrementally, finds duplicate files, copies and folders, **checks decoded audio and recognises the same recording across bitrates and remasters**, fills in missing or unclear tags, **turns old tape, CD and vinyl or record captures into separate, named songs**, **converts formats — including DRM-free M4P files** — and saves a verified clean copy. Every finished clean copy and conversion gets a receipt with checksums, so you can safely undo a run by moving it into a recovery folder. Strong file protection checks every source before use, writes to temporary files, publishes without overwriting and verifies the result. Your original music is never changed or deleted.

The interface keeps the palette from the supplied Python “Muzer — Waveforms edition” ZIP and blends in teal and deep purple: royal blue `#174AD3`, teal `#0C6F66`, deep purple `#642C8E`, deep navy text `#192842`, cool gray-blue backgrounds `#F1F3F7` and `#E4E9F2`, white cards and soft blue, teal and lavender tints. The demo album covers keep their original blue and lilac artwork.

![Muzer home screen](docs/screenshots/home.png)

![Demo library overview](docs/screenshots/overview.png)

![Waveforms: decoded audio comparison](docs/screenshots/waveforms.png)

![Convert: formats and M4P files](docs/screenshots/convert.png)

![History: receipts and safe undo](docs/screenshots/history.png)

![Tape Studio](docs/screenshots/tapes.png)

![CD Studio](docs/screenshots/cds.png)

![Vinyl & Records Studio](docs/screenshots/vinyl.png)

![Help: searchable offline user guide](docs/screenshots/help.png)

![About: version, release details and privacy](docs/screenshots/about.png)

![Legal: license, privacy and third-party notices](docs/screenshots/legal.png)

## Ready-to-run executables

The browser-interface builds put the server, web app, demo library, FFmpeg and the SQLite WebAssembly engine into one self-contained file. No Node.js, Python, SQLite or FFmpeg install is needed. **Muzer Desktop** runs the same interface in an Electron window with a native SQLite catalog; see [DESKTOP.md](DESKTOP.md).

Download the current release from [GitHub Releases](https://github.com/MadZombie83/Muzer/releases/latest):

- `Muzer-Linux-x64` (215.7 MB) — self-contained Linux x64 browser-interface executable, rebuilt from the hardened 2.0.0 source. Includes the security fixes, SQLite catalog, acoustic recognition, file protection, Tapes, CD and Vinyl / Records studios, scan-screen music with its saved mute choice, wrapping navigation, built-in Help/About/Legal and bundled legal documents.
- `Muzer-Linux-x64.AppImage` (79.8 MB) — single-file Linux AppImage built from the same executable, with a desktop entry and icon. Tested with a direct FUSE run: `--version`, `--demo`, the 27-file demo scan, and the saved scan music mute choice across restarts.
- `Muzer-Desktop-Linux-x64.tar.gz` (161.2 MB) — Muzer Desktop for Linux x64 with an Electron window, native SQLite catalog, paging for large libraries and a native folder picker. Extract it and run `./Muzer-Desktop-Linux-x64/muzer` (or add `--demo`). The scan music mute choice is saved in the active state folder. The Desktop browser test covers session protection, the native catalog, scanning and mute persistence across a relaunch.
- `Muzer-macOS-arm64` (177.9 MB) — self-contained Apple Silicon macOS browser-interface executable, built and tested on a `macos-26` GitHub runner with Node.js 24.23.0 and macOS FFmpeg from `ffmpeg-static`. It is ad-hoc signed and not notarized; macOS 13 or newer is required. It passed architecture and signature checks and the packaged regression: `--version`/`--help`, startup and health, embedded FFmpeg, first and incremental 27-file scan, SQLite catalog, acoustic recognition (26 decoded files with the remaster found), DRM-free M4P conversion, protected M4P refusal, local legal files and license inventory, saved catalog and acoustic results after restart, and `--demo`.
- `Muzer-macOS-x64` (215.1 MB) — self-contained Intel x64 macOS browser-interface executable, built and tested on a `macos-15-intel` GitHub runner with Node.js 24.23.0 and macOS FFmpeg from `ffmpeg-static`. It is ad-hoc signed and not notarized; macOS 13 or newer is required. It passed the same architecture, signature and packaged regression checks.
- `Muzer-Desktop-macOS-arm64.dmg` (162.3 MB) — Apple Silicon DMG for Muzer Desktop, built and tested on a `macos-15` arm64 GitHub runner with Electron 45.8.2, Node.js 24.23.0 and macOS FFmpeg from `ffmpeg-static`. It is ad-hoc signed and not notarized; macOS 13 or newer is required. It passed architecture, signature and DMG checks and the packaged Playwright regression: mount, app bundle and icon, embedded FFmpeg, session protection, 27-file scan into the native SQLite catalog, acoustic recognition, DRM-free M4P conversion with a History receipt, saved catalog restore after restart and `--demo`.
- `Muzer-Desktop-macOS-x64.dmg` (177.6 MB) — Intel x64 DMG for Muzer Desktop, built and tested on a `macos-15-intel` GitHub runner with Electron 45.8.2, Node.js 24.23.0 and macOS FFmpeg from `ffmpeg-static`. It is ad-hoc signed and not notarized; macOS 13 or newer is required. It passed the same architecture, signature, DMG and packaged Playwright regression checks.
- `Muzer-Windows-x64.exe` (184.3 MB) — self-contained Windows x64 browser-interface executable, rebuilt from the hardened 2.0.0 source on a Windows runner with official Node.js 24.24.0 and Windows FFmpeg from `ffmpeg-static`. Includes the same catalog, acoustic, safety, studio, scan-screen music, Help/About/Legal and legal document features. The published executable matched `SHA256SUMS.txt`, printed `Muzer 2.0.0` for `--version`, and passed the full runtime regression on a Windows Server 2025 runner: startup/health checks, first and incremental 27-file scan, SQLite catalog, acoustic recognition (26 decoded files with the remaster found), protected M4P refusal and catalog restore after restart.
- `Muzer-Setup-Windows-x64.exe` (77.2 MB) — per-user installer for `Muzer-Windows-x64.exe`, built with NSIS, with the Muzer license page, Start Menu shortcuts, registry entries and an uninstaller. Tested on a Windows runner: silent install copied the matching executable, created the shortcuts and registry entries, the installed app passed the full runtime regression, and the uninstaller removed the program, shortcuts and registry while keeping user data.
- `Muzer-Desktop-Setup-x64.exe` (190.9 MB) — per-user Windows x64 installer for Muzer Desktop (Electron), with **Muzer Desktop** and **Muzer Desktop Demo** Start Menu shortcuts. It installs to `%LOCALAPPDATA%\Programs\Muzer-Desktop-2` and removes with `Uninstall.exe` there; user data stays. It is unsigned. Tested on a Windows runner: silent install copied the app files, FFmpeg, legal documents and shortcuts without launching the app; the installed Desktop app protected its local session, scanned 27 files into the native SQLite catalog, reopened the saved catalog after a restart and scanned the bundled demo library in demo mode; the uninstaller removed the program and shortcuts while keeping user data.
- `SHA256SUMS.txt` — SHA-256 checksums for the ten release files above.

The six Linux and Windows release files were rebuilt from the hardened `main` source at commit `21c48fa8`; the four macOS files were built from the same source plus the macOS packaging changes at `f7fefd9`. All ten include the server, file-handling, network and build hardening. The macOS files are ad-hoc signed and not notarized: on first run, macOS may ask you to confirm. Use Finder's Open command or System Settings → Privacy & Security → Open Anyway.

```bash
./Muzer-Linux-x64                        # scan your own music folders
./Muzer-Linux-x64 --demo                 # only the bundled demo library
./Muzer-Linux-x64.AppImage               # the same app in a single-file AppImage
./Muzer-Linux-x64.AppImage --demo        # AppImage demo mode
tar -xzf Muzer-Desktop-Linux-x64.tar.gz
./Muzer-Desktop-Linux-x64/muzer          # Muzer Desktop window
./Muzer-Desktop-Linux-x64/muzer --demo   # Muzer Desktop demo mode
chmod +x ./Muzer-macOS-arm64 ./Muzer-macOS-x64
./Muzer-macOS-arm64                      # Apple Silicon: scan your own music folders
./Muzer-macOS-arm64 --demo               # Apple Silicon: bundled demo library
open Muzer-Desktop-macOS-arm64.dmg       # Apple Silicon: copy Muzer Desktop to Applications
# Intel Macs: use ./Muzer-macOS-x64 and Muzer-Desktop-macOS-x64.dmg
./Muzer-Linux-x64 --help                 # all options
./Muzer-Linux-x64 --version              # print the version
```

Muzer starts a local server on the first free port from 3000, opens your browser and prints the address. If FUSE is not available, run `./Muzer-Linux-x64.AppImage --appimage-extract-and-run`. Keep the window open while you use it. On first start it unpacks its files to a local cache folder (`~/.cache/muzer` on Linux, `%LOCALAPPDATA%\Muzer` on Windows, `~/Library/Caches/Muzer` on macOS). You can change that folder with `MUZER_CACHE_DIR`. The SQLite catalog is saved at `<cache folder>/state/catalog.sqlite3`, beside `history.json` and `settings.json`. Add `--no-open` to skip opening the browser and `--port 3000` to pick a port.

### Muzer Desktop

`Muzer-Desktop-Setup-x64.exe` installs the Electron desktop app for Windows x64. `Muzer-Desktop-Linux-x64.tar.gz` is the desktop app for Linux x64. `Muzer-Desktop-macOS-arm64.dmg` and `Muzer-Desktop-macOS-x64.dmg` contain the desktop app for Apple Silicon and Intel Macs: open the DMG and copy **Muzer Desktop** to Applications. The macOS app is ad-hoc signed, not notarized, and needs macOS 13 or newer. The window uses a sandboxed renderer, a local service with a native SQLite catalog and a native folder picker. Desktop mode removes the browser scan, export and conversion limits and shows tables one page at a time. It keeps a fresh catalog in the Electron user data folder; the Windows Start Menu also has **Muzer Desktop Demo** with separate state. See [DESKTOP.md](DESKTOP.md) for data locations, removal, development, cross-building and the 50,000-file Linux benchmark.

### Windows installation

`scripts/windows/build-windows.cmd` builds everything on Windows 10/11 x64 with Node.js 24+ (needed only to build the single-file executable) and NSIS 3.x: it runs `npm ci`, builds the web app, creates `release\Muzer-Windows-x64.exe` with Node SEA (including FFmpeg and `sql-wasm.wasm`), and compiles `release\Muzer-Setup-Windows-x64.exe`. You can also run the steps yourself:

```bat
npm ci
npm run build
node scripts\build-exe.mjs --target win-x64
node scripts\windows\build-installer.mjs
```

The installer (`scripts/windows/installer.nsi`) is a per-user installer: it needs no administrator rights, shows the Muzer license before copying files, installs `Muzer.exe` into `%LOCALAPPDATA%\Programs\Muzer`, adds **Muzer**, **Muzer Demo** (`--demo`) and uninstall shortcuts to the Start Menu, adds a Desktop shortcut, and registers an uninstaller in Windows Settings → Apps with publisher **Chezburber Studios** and project links. Uninstalling removes the program and shortcuts only; your catalog, history and cache stay in `%LOCALAPPDATA%\Muzer`. The installer and app are unsigned, so Windows may show a SmartScreen warning; click **More info → Run anyway** only if you trust where you got the file. The executable and installer carry the license, third-party notices, privacy and security policies, and the npm license inventory inside the package.

After installing, run the Windows regression check from PowerShell. It copies the bundled demo library to a temporary folder, starts the installed or portable executable, checks the catalog and incremental scan, runs acoustic recognition, verifies the protected M4P refusal, restarts the app and reopens the saved catalog:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\regression-windows.ps1
# or test a portable build:
powershell -ExecutionPolicy Bypass -File scripts\windows\regression-windows.ps1 -MuzerExe .\release\Muzer-Windows-x64.exe
```

To cross-build the Windows app on Linux, pass a Windows Node binary, its exact version, a host Node of the same version for the SEA blob, and Windows FFmpeg:

```bash
node scripts/build-exe.mjs --target win-x64 --node .tmp/exe-win/node.exe --node-version v24.24.0 --node-builder .tmp/node24-linux/bin/node --ffmpeg .tmp/exe-win/ffmpeg.exe
```

Node SEA blobs are tied to the exact Node.js version; the build script stops if the builder version does not match the target runtime. Then compile the installer with `node scripts/windows/build-installer.mjs --app <Muzer-Windows-x64.exe>`. The rebuilt 2.0.0 files were built in GitHub Actions from the hardened source: `Muzer-Windows-x64.exe` and `Muzer-Setup-Windows-x64.exe` on a Windows runner, and the Electron desktop package on a Windows runner with its installer compiled on the Ubuntu runner. A separate Windows Server 2025 test run downloaded the published files and checked them end to end: SHA-256 checksums; portable `--version`/`--help`; full portable and classic runtime regressions; classic installer install, shortcuts, registry, default data path and uninstall with data kept; Desktop installer silent install, packaged runtime scan/catalog/restart/demo checks and uninstall with user data kept. `release/` stays local and is ignored by Git; the official files are attached to GitHub Releases. After a dependency change, refresh or verify the third-party npm inventory with `npm run licenses:build` or `npm run licenses:check`.

The macOS single-file executables and Desktop DMGs are built on GitHub macOS runners. On a Mac with Node.js 24.23.0, run `npm ci`, then `npm run build` and `node scripts/build-exe.mjs --target mac-arm64` (or `--target mac-x64`) for the single-file app. For Muzer Desktop, run `npm run desktop:mac`; it assembles `Muzer Desktop.app`, builds the icon, ad-hoc signs the app and writes `release/Muzer-Desktop-macOS-<arch>.dmg`. `release/` stays local; the official files are attached to GitHub Releases.

To rebuild the single-file executable on Windows, macOS or Linux: run `npm install`, then `npm run exe` on that computer. The script builds one native executable for the current system with the same contents (`release\\Muzer-Windows-x64.exe` on Windows). FFmpeg is downloaded for that system during `npm install`. On macOS the script also ad-hoc signs the embedded FFmpeg and the finished executable and verifies the signature.

What was checked on the rebuilt Linux executable and AppImage: both downloaded files matched `SHA256SUMS.txt`; `--version` prints `Muzer 2.0.0`; each ran directly with `--demo` and a fresh cache, reported ready FFmpeg tools, completed the 27-file demo scan, rejected unexpected Host headers and cross-site POST requests with 403, returned the security headers, refused demo folder scanning with 403 and returned 429 with `Retry-After` at the demo scan limit, and kept the scan music mute choice across restarts. Headless Chromium on the Linux executable clicked **Mute music** and **Unmute music**, observed `audio.muted`, saved `state/settings.json`, and restored the choice after a restart. The AppImage ran directly with FUSE. `--help` lists the options and support details, and embedded legal files match the repository. CI runs the source-level smoke, regression, Studio and 18 Playwright browser tests.

The rebuilt Windows executable, classic installer and Desktop installer were built and checksummed in GitHub Actions, then verified on a Windows Server 2025 runner. The published files matched `SHA256SUMS.txt`; the portable executable printed `Muzer 2.0.0` for `--version`; the portable and installed classic app passed the full runtime regression; the classic installer and uninstaller checks passed; and the Desktop installer, packaged runtime (session protection, native SQLite catalog scan, restart persistence and demo mode) and uninstaller checks passed with user data kept.

## What it does

- **Keeps a persistent SQLite catalog** (`catalog.sqlite3`) with source folders, file stamps and hashes, cover art, decoded-audio and acoustic-fingerprint caches, user choices, scan problems and events. Reopen the last scan from the home screen after a restart; unchanged files are reused on later scans.
- **Scans one or more source folders** together and reads tags, format, bitrate, length, channels and embedded cover art for every song, including `.m4p` files. Add more folders with **Add another folder** on the home screen.
- **Finds exact copies** (same file bytes, even across differently named folders and across source roots) and suggests the copy with the most complete details.
- **Finds duplicate folders** by comparing which songs they share, and suggests which folder to keep. Songs that exist only in another folder are still kept.
- **Finds possible duplicates** — the same song with different audio quality, length or remaster — and lets you keep one or both.
- **Flags songs that need attention**: missing title, artist, album or track number, placeholder titles like `Track 02`, file-name titles like `fly_me_to_the_moon`, and unknown artists.
- **Fills gaps from file and folder names** with one click when there are clear clues.
- **Looks up details online** from the Apple iTunes Search API (with Deezer as a fallback) for one song or many at once. Only song text is sent — never your audio.
- **Lets you edit anything by hand**: title, artist, album, album artist, year, genre, track/disc numbers, and the cover (keep, remove, upload, or use catalog art). Each song has a built-in audio player.
- **Tape, CD and Vinyl / Records Studio**: finds long captures from tapes, CDs and vinyl records, shows each waveform, finds the quiet gaps between songs, lets you name each song, and cuts them into separate tagged tracks in the clean copy. Each media type has its own sidebar entry when captures are found.
- **Waveforms and acoustic recognition**: decodes songs to raw audio, hashes the samples, draws waveforms side by side, matches exact decoded audio even when file bytes differ, and fingerprints each recording to recognise the same song at another bitrate or in a remaster. Keep one copy of a match or reset the group; choices are saved in the catalog.
- **Knows M4P files**: DRM-free `.m4p` files are handled as normal AAC/MP4 audio. DRM-protected `.m4p` files are detected, flagged clearly and left alone.
- **Converts formats**: DRM-free M4P and other supported songs to MP3 (320 kbps), FLAC, WAV (24-bit) or M4A (AAC 256 kbps). Each new file is written to a temporary file, tagged, decoded again, hashed, published without overwriting and verified before it is reported.
- **Exports a clean copy** into a new folder, either sorted as `Artist / Album / 03 - Title.mp3` or keeping the original folder and file names. Each source is re-checked before reading, each copy is written as a temporary file and verified before it is published. `_Muzer-report.csv` and `_Muzer-manifest.json` list every file and its checksum.
- **History and safe Undo**: every finished clean copy and conversion is listed with its SHA-256 receipt. Undo verifies the folder and moves it whole into a recovery folder. Nothing is deleted. History stays across restarts.

## Waveforms and acoustic recognition

File names, tags and even file hashes are not enough when the same song was saved in another format, at another bitrate or with different tags. Waveforms looks at the sound itself in two ways: exact decoded-audio matching and acoustic fingerprinting.

1. Choose **Waveforms** in the sidebar and click **Check all audio**, or tick one or two songs and click **Check selected** (ticking a third song replaces the oldest pick).
2. FFmpeg decodes the first audio stream of each file to 64-bit float PCM. Muzer hashes the WAVE format descriptor and every decoded sample with SHA-256. WAV output is parsed with support for `WAVE_FORMAT_EXTENSIBLE` so multichannel files (for example 5.1) work too. The peaks drawn in the graph are only for display (32-frame blocks, max-pooled to at most 1024 bars).
3. The same job builds a compact acoustic fingerprint from 11,025 Hz mono PCM: short-time spectra, local spectral peaks and landmark pairs voted by time offset. It runs entirely on this computer — no Chromaprint, AcoustID, server or upload is needed. Two fingerprints match when enough landmarks line up at one consistent time offset and both recordings have a similar length.
4. For a pair you see one of four verdicts:
   - **Identical files and audio** — the files are byte-for-byte identical and their decoded samples match.
   - **Exact audio • file bytes differ** — the decoded sound is identical; only the container, format or tags differ.
   - **Same recording • audio differs** — the decoded samples differ, but acoustic recognition matched the same recording (for example a remaster, another bitrate, or a lossy copy).
   - **Different audio • keep both** — the samples differ and sound recognition did not match the same recording.

Waveforms shows two result lists when matches exist: **audio matches** from identical decoded samples and **sound recognition (acoustic) matches** from fingerprints. Each match lists its files with **Keep only this copy** and **Reset group**. A choice made in Waveforms takes priority over the Duplicates picks: the chosen file goes into the clean copy and the other versions of that match stay out. The chosen keeper is saved in the SQLite catalog for exact, decoded-audio and acoustic matches, so it comes back with the restored catalog. The Duplicates page shows a note when Waveforms choices are active; if you change an exact copy, folder or version pick there for a song in a match, Muzer clears the Waveforms choice it touches so the two pages agree. Originals are untouched. Wave, fingerprint and cover caches are stored in the catalog, so checked songs are skipped on later runs.

Acoustic recognition is deliberately conservative. It is good at spotting the same studio recording across lossy encodes, bitrate changes, metadata-only copies and mild remasters (the demo remaster is recognised with a strong match). Unrelated songs score near zero and are not grouped. Heavy remixes, live versions, different edits, very short clips and songs hidden inside a long tape mixture may not match: the fingerprint requires a similar duration (at least 75% of the longer file) and a consistent alignment. Treat acoustic matches as a helpful hint and listen before removing anything by hand.

## Persistent SQLite catalog, incremental scans and multiple source folders

Muzer keeps its catalog in `catalog.sqlite3` inside the state folder (`<cache>/state` for the executable, `%LOCALAPPDATA%\Muzer\state` on Windows, or `MUZER_STATE_DIR` when set). It is real SQLite stored through `sql.js` (SQLite compiled to WebAssembly), so it works on Node.js 20+ without a native module or a separate SQLite install, and inside the single-file executable.

The catalog stores:

- **Source folders** (`roots`) in order, with display names. Add another folder on the home screen with **Add another folder**; each folder is validated and nested or duplicate folders are folded into the outer folder. With one root, display paths stay as before (`Jazz Favorites/01 - Take Five.mp3`). With two or more roots, display paths start with the root name (`Old Music/Jazz/01 - Take Five.mp3`) and each track keeps its `rootPath`, `rootName` and `localRel` for resolving files safely.
- **Files** (`files`) with device/inode/size/mtime/ctime stamp, hash, parsed metadata, cover key, parse status and scan revision. An unchanged file (same stamp) reuses its stored record without reading tags again. New or changed files are read, and files that change while being read are retried once after a short pause. Files that change twice are reported as a scan problem instead of being half-read. Deleted files and removed roots are pruned from the catalog on the next successful scan.
- **Covers** (`covers`), **decoded-audio peaks** (`wave_cache`, keyed by file hash and decoder method), **acoustic fingerprints** (`fingerprint_cache`, keyed by file hash and fingerprint method), **user choices** (`choices` for exact, decoded-audio and acoustic keepers, stored by absolute file path), **scan metadata** (`scans`, last 20 headers), **problems** (`problems`) and **events** (`events`).
- The catalog is written atomically (temporary file + fsync + rename) with time-budgeted checkpoints during long scans and a final save. A corrupt or unrelated file at the catalog path is moved aside as `catalog.sqlite3.corrupt-<time>` and a fresh catalog is started. The last non-demo scan is restored into memory on server start and can be reopened from **Saved catalog ready → Open saved catalog** on the home screen; closing the workspace and reopening does not rescan the library or lose audio results.

Scanning two or more roots at once, **Check all audio**, export, convert, tape analysis and audio streaming all use each track's own root and local path. Only one scan runs at a time: a second scan or catalog root change while a scan is running is refused with “A scan is already running…” instead of overlapping writes to the catalog. The **Cancel** button on the scanning screen stops watching your progress; the scan finishes safely in the background and the home screen reports the same message if you try to start another scan before it ends. Remove a root through the catalog API (`DELETE /api/catalog/roots`) or scan a new folder list; removing a root also removes its stored files and choices and updates (or clears) the latest saved scan header so reopening the catalog stays consistent.

## Scan screen music

A scan starts the 1921 recording of **“Second Hand Rose”** sung by **Fanny Brice** (words by Grant Clarke, music by James F. Hanley; Victor 45263, recorded November 8, 1921). The tonearm moves onto the record and the needle moves inward with the song's playback position. The recording loops during long scans. It stops when the scan finishes, fails or is cancelled; the scan itself works the same when sound is muted or unavailable. Use **Mute music** on the scanning screen to silence the song at once, or **Unmute music** to hear it again. Muzer saves this choice in `settings.json` in its state folder, so it stays set after you close and reopen Muzer Desktop or the classic app.

The recording is in the public domain in the United States (published in 1921) and in countries with life-plus-70 or shorter terms: Fanny Brice died in 1951, Grant Clarke in 1931 and James F. Hanley in 1942. Source: [Library of Congress National Jukebox](https://www.loc.gov/item/jukebox-50924/) via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Second_Hand_Rose_(1921_recording).mp3). See [docs/SCAN-MUSIC.md](docs/SCAN-MUSIC.md) for the full source, checksum and attribution.

## Stronger file protection

- **Canonical paths everywhere.** Music roots and output folders are resolved through their closest real path before overlap checks. Output and recovery folders cannot be the disk root, inside or a parent of any scanned music folder, inside or a parent of Muzer's app data folder, or a link. Checks use every root when several folders are scanned.
- **Linked items are refused.** A music folder that is itself a symlink (or Windows junction) is rejected. During a scan, linked files and folders inside the music tree are skipped and counted in the warnings instead of being followed. Streaming, tape analysis, export, undo verification and conversion walk every path component below the root with `lstat` and refuse links, so nothing can redirect Muzer outside the scanned folder. Output subfolders are created one level at a time and never through a link.
- **Read-only originals with source identity checks.** Before a copy, recording cut, conversion or decode, Muzer opens the source once read-only without following links (`O_NOFOLLOW` where the platform supports it) and checks from that same handle that it is a normal, unchanged file: same size, same modification time and the same SHA-256 as the scan. If the file changed, the item fails with “The original file changed. Scan the folder again.” and no output audio is left behind. Original files are never renamed, overwritten or retagged.
- **Temporary files and verified publishing.** Clean copies and conversions are written to a unique `.part` temporary file in the destination folder, tagged there, hashed, and only then published to the final name. Publishing uses a hard link (which fails instead of overwriting an existing file) with an exclusive copy fallback. The published file is hashed again and its size checked. Failure removes the temporary file (and a published file if final verification fails) and prunes empty folders. Reports and manifests are also published without overwriting or following links. Available disk space is checked before an export or conversion starts.
- **Guarded local service and inputs.** Local mode accepts only loopback Host headers and same-origin writes, sends a strict Content-Security-Policy and other browser security headers, and hides internal error details. FFmpeg inputs are limited to local files in supported audio formats, catalog cover URLs are allowlisted with size and redirect limits, and unsupported embedded image formats such as SVG are skipped. App state folders and files are private to the current user. AppImage builds verify a pinned appimagetool download by SHA-256, and CI actions are pinned to full commit SHAs.
- **No overwriting, no mixing.** Output and recovery folders must be new or empty; Muzer never merges into a folder with existing files. Undo verifies the whole receipt and rejects linked, extra, missing, hard-linked or changed files before moving anything. Recovery folders are checked against the canonical output folder, all source roots and the state folder.
- **DRM stays refused.** The protected M4P refusal text remains exactly: `DRM-protected M4P. Use a DRM-free copy for conversion.`

## M4P files and DRM

M4P is Apple's older protected-audio extension. In practice, `.m4p` files come in two kinds:

- **DRM-free M4P** — plain AAC audio inside an MP4 container with an `.m4p` name (for example a file iTunes Match upgraded or a DRM-free download). Muzer scans it, reads its tags and length, checks it in Waveforms and converts it like any other song.
- **DRM-protected M4P** — audio encrypted with FairPlay. No ordinary decoder can play or convert it. Muzer **never removes DRM** and cannot decrypt these files.

How Muzer tells them apart: it reads only the MP4 sample table (`stsd` inside `moov`) and looks for an encrypted sample entry — `drms`, `drmi`, `enca` or `encv` — or a `sinf` protection box inside a sample entry. A hit sets a **Protected M4P** badge in the Library and Convert views and blocks decoding and conversion with this message:

> DRM-protected M4P. Use a DRM-free copy for conversion.

In Waveforms the protected file is listed under “could not be checked” and the rest of the folder is still compared. The file is never modified. If you own the protected song, buy or download a DRM-free copy (or rip from a CD you own where the law allows it) and use that for conversion.

## Convert formats

Open **Convert**, tick songs, pick a format and a new empty output folder, then click **Convert**.

| Choice | Encoder | Extension | Notes |
| --- | --- | --- | --- |
| MP3 · 320 kbps | `libmp3lame -b:a 320k` | `.mp3` | Plays almost everywhere. Lossy. |
| FLAC | `flac` | `.flac` | Lossless compression. |
| WAV · 24-bit | `pcm_s24le` | `.wav` | Uncompressed, for editing. Much larger. |
| M4A · AAC 256 kbps | `aac -b:a 256k` | `.m4a` | Small files for Apple devices. Lossy. |

- Converted files are written as `Artist / Album / NN - Title.ext` using the current details in the Library (including your edits and lookups). Songs without enough details go to `Unresolved / <file name> - <first 12 hash characters>.ext`.
- The output folder must be **new or empty** and outside the scanned music folder (and outside Muzer's app state folder).
- Before conversion, each original is checked against the scan (size, modification time and SHA-256). DRM-protected files are refused with the message above.
- After FFmpeg encodes the new file, Muzer decodes it again (`-f null -`) to confirm it plays, reads its duration, and checks it is within `max(1 second, 2% of the original)` of the source length. Tags (title, artist, album, album artist, year, genre, track/disc numbers) are written into the new file, and the cover is embedded in it for all four formats when the song has one or you chose one. The new file is hashed with SHA-256.
- Every run writes `_Muzer-convert-report.csv` and `_Muzer-manifest.json` into the output folder. Only converted files are counted as converted; a refused or failed file is listed with its error and no audio file is left behind. Any folders created for a failed file are removed, so the receipt stays complete and the run can still be undone.
- In the demo mode used by the online preview, each conversion goes into a new timestamped folder under `demo-exports/` and no output path is needed.

## History, manifests and safe undo

Every finished **clean copy** and **conversion** is recorded in **History** (stored on this computer in `history.json`).

- **Export manifest and verification.** Each clean copy writes `_Muzer-report.csv` (readable table) and `_Muzer-manifest.json` (full list with metadata, notes and SHA-256 checksums). Copies whose tags were not changed must match the scanned SHA-256 exactly, or the copy fails. Songs cut from tapes and files with updated tags get their new SHA-256 recorded.
- **Receipts.** When a run finishes, Muzer hashes every file in the output folder (including the reports) and stores a receipt: relative path, size, SHA-256 and modification time. A run also records its folder, time, kind, file counts, size, format (for conversions) and source folder.
- **Journal.** History also lists activity events, newest first: finished runs, export or conversion failures, refused audio checks (such as DRM-protected M4P), converter notes and undo moves. The journal keeps the last 300 events and the history keeps the last 60 runs.
- **Undo is a safe move, never a delete.** Click **Undo…** on a completed run, optionally choose a recovery folder, and click **Move to recovery**. The run folder moves whole and keeps its name inside the recovery folder. If no recovery folder is given, Muzer uses `Muzer Recovery` beside the output folder (in the online demo preview it uses `demo-exports/recovered`).
- **What must be true before anything moves:**
  - The output folder still exists and is a normal folder (not a link).
  - Its contents match the receipt exactly: no extra or missing files, no extra folders, same size, same SHA-256, and no hard links to outside files on Linux/macOS.
  - The recovery folder is outside the output folder, outside the scanned music folder, outside Muzer's app state folder and not the disk root; it is on the same drive as the output folder; and no folder with the same name already exists there.
  - If any check fails, Muzer explains why and moves nothing. A run can only be undone once, and a second undo request that arrives while the first is still checking is refused.
- **Open folder** works for any folder Muzer created in the session or recorded in history (turned off in the online preview).
- In the demo preview, history lives in `demo-exports/.muzer-state/history.json`; in the executable it lives in `<cache folder>/state/history.json`; in source mode it uses your OS app-data folder, or `MUZER_STATE_DIR` if set. The SQLite catalog lives beside it as `catalog.sqlite3` in the same state folder, with your scan music mute choice in `settings.json`.

## Tape, CD and Vinyl / Records Studio

A lot of music was captured from audio tapes, CDs and vinyl records years ago: one long file holds a whole side or disc, with hiss, crackle and short quiet gaps between songs.

1. **Muzer spots captures and groups them by media.** The selected root folder, subfolders and file names are checked. Names with `tape`, `cassette`, `reel` or `side A / B` go to **Tapes**; `CD`, `CDs`, `compact disc`, `CD 1`, `disc image`, `disc rip` or `CD mix` go to **CDs**; `vinyl`, `LP`, `record 1`, `record rip`, `record player`, `RPM`, `needle drop`, `turntable`, `phonograph`, `gramophone` or `shellac` go to **Vinyl / Records**. Named captures need to be at least 30 seconds. Any recording 8 minutes or longer, or a long mono recording at a low sample rate, is offered in **Tapes** as well. Ordinary names such as `Disc 2` or `Track 45` do not count as captures. In the demo library these are `Tapes/Tape 1 - Side A.mp3` and `Tapes/Tape 2 - Side A.mp3`.
2. **Muzer measures the loudness.** FFmpeg decodes the recording to 8 kHz mono in memory (the file is only read). Muzer measures loudness every 20 ms, draws a waveform of up to 960 bars, and estimates the recording's noise floor from its quietest moments.
3. **Quiet gaps become song boundaries.** A gap is a quiet stretch at least as long as the **Shortest quiet gap** setting (0.8, 1.2, 2.0 or 3.0 seconds). Tiny dropouts inside a song are bridged. **How many songs?** sets how close the quiet threshold sits to the music level (Fewer songs / Balanced / More songs). Songs shorter than 6 seconds are ignored. Each cut gets 0.18 seconds of padding on each side, without overlapping its neighbor. If no gap is found, the whole recording is shown as one song so you can split it by hand.
4. **Listen and adjust.** Play the whole tape, CD or record or one song. Click the waveform or use the arrow keys to move the playhead. **Split at playhead** cuts a song in two (at least one second each side). **Merge with next** joins two parts. Untick any part you do not want.
5. **Name each song.** Type a title, artist and album, or use **Look up online** to search the music catalog by text and fill the details. The album starts as the capture's album (or its file name when the capture has no album) so songs from one capture stay together; edit it if you prefer the original album. If the album is empty on export, Muzer uses `Tape recordings`, `CD recordings` or `Vinyl recordings`.
6. **Choose options and save.** The clean-up option adapts to the media type: **Reduce tape hiss** for tapes, **Reduce noise** for CDs, and **Reduce noise and rumble** for records. Each applies gentle filtering and noise reduction plus a 50 ms fade-in and 140 ms fade-out to each new song. **Also keep the full tape / CD capture / record side as one file** copies the original recording in addition to the cut songs. Then click **Save to clean copy**.
7. **Export.** Splits are encoded with FFmpeg: MP3 (VBR quality 2) for lossy sources such as MP3, M4A, OGG or WMA, and FLAC for lossless sources such as WAV or FLAC. Tags are written into each new file (MP3 uses ID3v2.3; album artist, year, genre and track numbers are included). Track numbers are assigned in recording order. Organized exports use `Artist / Album / 01 - Title.ext`; keeping original names puts the cuts in `Tapes/<recording name>/`, `CDs/<recording name>/` or `Vinyl/<recording name>/` inside the clean copy. The CSV report notes the source recording and cut times, for example `Cut from Tapes/Tape 1 - Side A.mp3, 0:26 to 0:46` and `Split from CD with new tags`.

Automatic gap detection works best on recordings with clear pauses and steady noise. Songs that run into each other, live tapes, DJ mixes or very noisy records may need a higher **Fewer songs** / shorter gap setting, or manual splits. Always listen to a few cuts before you delete anything.

## Audio Studio processing engine (Stage 1)

Stage 1 adds the backend for a new Audio Studio. **There is no Audio Studio screen or API route yet**, and the existing Muzer screens do not use these modules yet.

- **Analysis (`server/audio-analysis.mjs`):** reads a mono or stereo file once and reports loudness (EBU R128), true and sample peaks, RMS, crest factor, channel balance, stereo phase, DC offset, clipping runs and octave-band balance. Measured values are separated from estimated hints (noise floor, possible clipping, possible DC offset and warning conditions). Estimated hints can be wrong for unusual recordings, such as continuous tones. A silence-boundary helper suggests trim points without changing the file.
- **Processing (`server/studio-engine.mjs`):** an ordered chain of 27 labelled FFmpeg-based effects. This includes restoration (DC removal, hum removal, noise reduction, declick, experimental clipping repair, de-esser, manual speed and pitch correction), enhancement (filters, channel tools, stereo width, EQ, bass/treble, saturation) and mastering (compressor, noise gate, peak limiter, gain, two-pass loudness normalization, fade, trim). The engine checks mono/stereo needs along the chain and refuses invalid orders before rendering. Preview and export will use the same engine. Clipping repair is marked experimental and cannot recover missing detail. The peak limiter is not an oversampled true-peak limiter. Speed and pitch correction is manual and does not fix wow and flutter.
- **File protection:** every render writes a new file. The engine refuses to overwrite an existing file or use the source as the destination, checks the source hash before and after processing, verifies the new file by decoding it again, publishes it atomically and removes temporary files. Output formats are WAV 16/24-bit, FLAC 16/24-bit and MP3 320 kbps, with optional sample rate and channel settings.
- **Tests:** `npm run studio-test` builds synthetic test sounds (tones, noise, hum, clicks, clipped peaks, stereo phase, dynamic level) and checks the analysis, each effect family, formats, loudness target accuracy and file protection. It uses no real music files and is also part of `npm test` and CI.

Stage 2 will add the studio screen, previews, A/B listening, presets and effect chain editing. Stage 3 will add saved projects in SQLite, Tape integration (keeping the complete cassette source by default for archive exports), batch processing and advanced repair. See `IMPLEMENTATION.md` for the API, effect defaults, analysis fields and the full list of work not included yet.

## Your originals stay untouched

- Muzer only **reads** your music folder. Recording analysis, Waveforms, conversion and cutting never write to the original files.
- Clean-copy and conversion folders must be **new or empty**. If a folder already has files, Muzer stops instead of mixing them together. It also refuses a folder inside the music folder you scanned or inside Muzer's app data folder.
- Songs cut from recordings and converted songs exist only in the new folder.
- Undo moves a finished run's folder into recovery. It never deletes files. Nothing is forwarded to a recycle bin or trash automatically.

## Run from source

Requirements: **Node.js 20 or newer** (Node 24 is needed only to build the single executable) and npm. Windows, macOS or Linux. Internet is optional; only online catalog lookup needs it.

```bash
npm install          # also installs the bundled FFmpeg binary (ffmpeg-static, optional)
npm run build
npm start            # http://localhost:3000
```

The recording studios, Waveforms and Convert use FFmpeg. Muzer looks for `FFMPEG_PATH` first, then the bundled `ffmpeg-static` binary, then `ffmpeg` on your PATH. If FFmpeg is missing, scanning, editing, duplicates and clean-copy export still work, and the recording studios, Waveforms and Convert show a clear message.

```bash
npm run dev          # API on :3000 and Vite dev server on :5173
npm run smoke        # end-to-end backend check (temporary copy of the demo library)
npm run regression   # catalog, acoustic, safety, multi-root, Windows asset checks
npm test             # smoke + regression
npm run test:browser # build, then run the Playwright browser tests
npm run exe          # build one self-contained executable for this system
npm run appimage     # package the Linux executable as release/Muzer-Linux-x64.AppImage
npm run desktop:build # build web app and desktop service bundle
npm run desktop      # run Electron desktop app for development
npm run desktop:pack # assemble release/desktop-linux or desktop-win32 (see DESKTOP.md)
npm run desktop:mac  # build and ad-hoc sign release/Muzer-Desktop-macOS-<arch>.dmg (macOS only)
npm run windows:icon # rebuild scripts/windows/muzer.ico from public/muzer-icon.png
npm run windows:installer # compile the NSIS installer (needs makensis + Windows exe)
npm run demo         # rebuild the demo library (uses FFmpeg)
```

- The browser tests use Playwright. Install the test browser once with `npx playwright install chromium` (add `--with-deps` on a new Linux machine). `npm run test:browser` starts a fresh demo server with temporary history and export folders for each test, so it never touches your own music or app history. It covers M4P markers and refusal, all Waveforms verdicts (including acoustic remaster recognition) and keeper sync with Duplicates, DRM-free M4P conversion to all four formats, History receipts, refused undo and safe undo, plus a local-mode test for multiple source folders, the saved SQLite catalog, acoustic choices and restored audio results. It also checks the CD and Vinyl / Records studios, Help topics and that the top menu wraps without clipping.
- `npm run regression` starts temporary local-mode servers and checks catalog persistence across restarts, incremental reuse, changed-file retry, multiple roots, symlink refusal, source-change protection, temp-file cleanup, acoustic matching and non-matching, 6-channel `WAVE_FORMAT_EXTENSIBLE` decoding, CD and Vinyl/Records capture detection and export, the Windows installer scripts/icon and SEA wasm asset. When `makensis` is installed it also compiles the installer script with a temporary payload.
- The local server listens only on `127.0.0.1` by default.
- **Browse…** uses PowerShell on Windows, `osascript` on macOS, and `zenity` or `kdialog` on Linux. You can always type or paste a folder path.
- The SQLite catalog and history/undo receipts are stored in Muzer's state folder (`MUZER_STATE_DIR` overrides it). The last scan, roots, file records, covers, audio/fingerprint caches, Waveforms choices and the scan music mute choice (`settings.json`) persist across restarts; lookups, recording plans, metadata edits and Duplicates folder/version picks last for the current workspace.

## How to use it

1. **Open a music folder.** Type or paste its path, use **Browse…**, add extra folders with **Add another folder** to scan several places together, or click **Try the demo library** to explore with 27 sample files first. If a catalog already exists, **Open saved catalog** restores the last scan and its audio results.
2. **Check the details.** Use **Fill gaps from names** for quick wins, then **Look up … songs** to review catalog matches in one pass. Click any song to edit it by hand, choose a better match, or change the cover.
3. **Split old tapes, CDs and records (if any are found).** Open **Tapes**, **CDs** or **Vinyl / Records**. Each recording is analyzed when you select it. Check the waveform and the song list, use **Split at playhead** and **Merge with next** where needed, name each song, then click **Save to clean copy**. Each badge counts its own recordings that still need to be split or named. Leaving with unsaved changes asks first.
4. **Sort out duplicates.** In the Duplicates view, confirm which folder to keep, which exact copy to keep, and whether to keep one or both versions of a possible duplicate. Unchecking a song in the Library also leaves it out of the clean copy. For the same sound in another encoding, open **Waveforms**, run a check, and use **Keep only this copy** or **Reset group** on a match.
5. **Make a clean copy.** Pick a new, empty output folder (or accept the suggested one beside your music folder), choose the Artist / Album layout or the original names, and click **Create clean copy**. `_Muzer-report.csv` and `_Muzer-manifest.json` inside list every original file, where it went, its status, its final details, recording cut notes and SHA-256 checksums.
6. **Convert when you need another format.** Open **Convert**, tick the songs (DRM-free M4P files are pre-selected), choose MP3 320, FLAC, WAV 24-bit or M4A AAC, pick a new empty folder, and click **Convert**.
7. **Review or undo runs.** Open **History** to see every finished run, its receipt and the journal. Use **Undo…** to verify the folder and move it into recovery.

## Demo library

`demo-library/` holds 27 small synthetic files (about 11 MB) with real song titles as metadata:

- 25 synthetic MP3 files and 2 M4P files
- 18 unique songs and 9 exact extra copies
- 7 folders in total: `Jazz Favorites`, `Jazz Favorites - Copy (1)`, `Oldies`, `Oldies (Copy)`, `Tapes`, `Unsorted`, and `iTunes/Sam Cooke - Portrait of a Legend`
- Duplicate folder groups: `Oldies` vs `Oldies (Copy)`, and `Jazz Favorites` vs `Jazz Favorites - Copy (1)`
- 7 songs with missing or unclear details (missing album, placeholder title, unknown artist, missing track number, untagged files)
- 2 old tape captures in `Tapes/`: `Tape 1 - Side A.mp3` (about 1:35, four songs) and `Tape 2 - Side A.mp3` (about 1:11, three songs), mono 80 kbps with hiss and 2.4-second quiet gaps
- 1 possible duplicate: `Take Five (Remastered)` in `Unsorted` next to the `Jazz Favorites` version
- 2 M4P files in `iTunes/Sam Cooke - Portrait of a Legend/`:
  - `01 - Mona Lisa.m4p` — AAC audio with an `.m4p` name and full tags (DRM-free; convertible)
  - `02 - You Send Me.m4p` — the same kind of AAC file with its sample entry renamed to `drms` to **simulate** a DRM-protected M4P purchase (flagged as protected; not convertible; no real encrypted FairPlay audio is included)
- Embedded album covers on the `Jazz Favorites` and `Oldies` tracks

Right after a scan the demo shows 27 files across 7 folders, 18 unique songs, 9 exact extra copies, 9 items that need attention (7 songs plus the 2 tapes), 2 M4P files (1 protected) and 18 items in the clean copy. Splitting and naming both tapes gives 7 songs that need attention, 2 tapes set up, and 23 songs for the clean copy (16 regular songs including the 2 M4P files, plus 4 + 3 cuts). A Waveforms check decodes 26 of the 27 files, finds 9 exact audio matches (the byte-identical copies) and 2 acoustic matches (Take Five with its remaster, and Blue Moon with the DRM-free M4P that carries the same synthetic tune), and lists the protected M4P as “could not be checked”.

The demo library has only tape captures, so **Tapes** is the only studio shown there. **CDs** and **Vinyl / Records** appear in the sidebar when a scan finds captures with those names or folders, or long recordings they contain.

The demo audio is synthetic; no real recordings are included. `npm run demo` regenerates the library, covers, tapes and M4P files.

To run the online preview mode (used by the Freebuff preview):

```bash
MUZER_DEMO_ONLY=1 PORT=3000 npm start    # TIDY_DEMO_ONLY=1 still works too
```

In this mode Muzer listens on `0.0.0.0`, only the bundled demo library can be scanned, local folder access is disabled, clean copies and conversions go into timestamped folders inside `demo-exports/`, undo moves runs into `demo-exports/recovered`, and history is saved in `demo-exports/.muzer-state/history.json`. The online preview also limits request rates per client and total running jobs and tape decodes, keeps at most 12 recent demo export folders, and is still intended only for the bundled demo library. When Muzer listens on all interfaces, requests must use `localhost`, a local network address, the machine name, or a hostname listed in `MUZER_ALLOWED_HOSTS` (comma-separated, for example `MUZER_ALLOWED_HOSTS=music.example.test` behind a proxy).

## Formats

- **Read and scanned:** MP3, M4A/M4B/M4P/MP4, FLAC, OGG/Opus, WAV, AAC, WMA/ASF, APE, WV, MPC, AIFF, DSF/DFF, CAF, MKA. DRM-protected files are flagged and cannot be decoded by Muzer or FFmpeg.
- **Tag writing:** MP3, M4A/M4B/MP4, FLAC, OGG/OGA, Opus, WAV, AAC, WMA/ASF, APE, WV, MPC are treated as writable. M4P is read-only in Muzer; it is never rewritten in place. If a particular file cannot be retagged, the copy is still exported with its original tags and a note appears in the result, manifest and CSV report.
- **MP3 output** is written as ID3v2.3 with the standard fields (title, artist, album, album artist, year, genre, track/disc number, cover). This is widely read by older players and car stereos. Extra fields Muzer does not manage (for example lyrics or comments) are not preserved on an MP3 whose details are updated; songs you do not edit are copied byte-for-byte and verified against the scanned hash.
- **Recording cuts** are new files: MP3 (VBR quality 2) from lossy sources, FLAC from lossless sources. They are mono if the source is mono, get fresh tags and never carry stale comments from the capture file.
- **Converted files** are new files in MP3 320 kbps, FLAC, WAV 24-bit or M4A AAC 256 kbps. They are decoded again after encoding and checked for length before they are listed as converted.

## Online lookup and privacy

- Only search text is sent to the catalog: the typed words, or the song title and artist. Album and length are compared locally for ranking and are not sent. Studio lookup sends only the words you type.
- Your audio files never leave the computer and are never uploaded anywhere.
- Catalog results are cached for 20 minutes, and requests to Apple are spaced out to avoid rate limits. If one catalog is unavailable, Muzer falls back to the other.
- Album art shown in results is loaded from Apple or Deezer image servers. When you export a song with catalog art applied, Muzer downloads that image and embeds it in the new copy.

## The Python “Muzer — Waveforms edition” ZIP, merged

The supplied ZIP is a Python/PySide6 desktop app for Windows, built around a persistent SQLite catalog. Its Waveforms audio matching, format converter (including M4P handling), verified export manifests and safe undo have been ported into this Node/React app, while keeping the tape workflow and tag tools that the ZIP marked as future work:

| Area | Python Waveforms ZIP | This Muzer app |
| --- | --- | --- |
| Interface | Qt desktop window | Local web app in your browser, same start page as the icon and brand |
| Exact copies | SHA-256 of file bytes | SHA-256 of file bytes |
| Audio matching | Decoded PCM SHA-256 + peak display (Waveforms) | Yes — **Waveforms** view: decoded PCM SHA-256 + peaks, four verdicts, exact and acoustic fingerprint groups, Keep only this copy / Reset group, failures listed; choices take priority over duplicate picks and are saved in the catalog |
| Tape, CD and vinyl splits | Not implemented | Tape Studio, CD Studio and Vinyl & Records Studio: waveform, quiet-gap detection, manual split/merge, lookup, hiss or noise reduction, tagged cuts |
| Tag editing and lookup | Reads tags; metadata edit is not in this ZIP | Manual editor, cover changes, name clues, iTunes/Deezer lookup |
| Export | Verified copy, manifests, folder preview, undo for completed runs | Clean-copy folder with Artist/Album or original names, ID3v2.3 tags, SHA-256 verification, `_Muzer-report.csv` + `_Muzer-manifest.json`, history receipts and safe Undo to recovery (no folder preview) |
| Format converter | Unprotected M4P/M4A conversions | **Convert** view: DRM-free M4P and other supported songs to MP3 320, FLAC, WAV 24-bit, M4A AAC 256; MP4 DRM check with a clear refusal; re-decode, length and hash verification; CSV + JSON reports |
| Catalog storage | SQLite in per-user app data | Persistent SQLite catalog (`catalog.sqlite3` via sql.js, or native `node:sqlite` in Muzer Desktop) with roots, incremental file records, covers, audio/fingerprint caches, choices, problems, scan headers and events; history, receipts and journal stay in JSON beside it |
| File protection | Canonical folders, link refusal, source checks, verified copies | Canonical multi-root checks, link skipping/refusal at every step, source hash/size/mtime checks before use, disk-space check, temporary files, no-overwrite publish and verification, strict recovery checks |
| Multiple source folders | Several input roots with nested-folder folding | Home screen **Add another folder**, root-prefixed display paths, per-track root/local path resolution for streaming, audio, tapes, export and convert |
| Packaging | PyInstaller folder + NSIS scripts (Windows; not built here) | Node SEA exe with FFmpeg + `sql-wasm.wasm`; NSIS per-user installer (`scripts/windows/installer.nsi`, `build-windows.cmd`, icon, PowerShell regression script); single-file Linux AppImage; Electron desktop packages for Windows, Linux and macOS (`desktop/`), including macOS DMGs |

Both versions never write to the original music folders.

## Honest limits

- **Acoustic recognition is a local landmark fingerprint, not a commercial audio-ID database.** It reliably finds copies, lossy re-encodes, bitrate changes and mild remasters of the same recording, but heavy remixes, live versions, different edits, very short clips and songs inside a long tape mixture may not match. It compares duration (at least 75% of the longer file) and aligned landmark times to avoid false matches. “Possible duplicates” still also use tags, length and bitrate.
- **DRM-protected M4P files cannot be decoded or converted.** Muzer detects the protection and refuses them with a clear message; it does not remove DRM. Only a DRM-free copy can be converted. The demo’s protected M4P file only simulates the protection flag; real FairPlay files were not available for testing here.
- Conversion changes the encoding. MP3 and M4A are lossy; FLAC and WAV are lossless containers for the decoded audio but do not restore quality already lost in the source. Metadata is rewritten on converted files, so extra fields Muzer does not manage (lyrics, comments) are not carried over.
- Tape detection and gap detection are heuristics, not magic. A long live recording may look like one song; a tape with long silent intros may get extra pieces. Listen and adjust before exporting.
- Tape cuts are re-encoded. MP3 is lossy; cutting a lossy tape adds a little generation loss. FLAC sources stay lossless. The hiss filter is gentle and optional.
- Online catalogs are best at well-known recordings. Compilations, classical works, live versions and obscure tracks may return a different artist or album; check the match before applying it.
- The SQLite catalog, history, receipts, journal and the scan music mute choice (`settings.json`) persist across restarts; the last scan can be reopened. Saved tape plans, metadata edits, lookup results, Duplicates folder/version picks and manual include toggles are not saved in the catalog and last for the current workspace. In the browser-interface builds, one export is capped at 5,000 songs, one conversion at 500 songs, and one scan reads at most 4,000 audio files. Muzer Desktop removes these limits and pages large tables; see [DESKTOP.md](DESKTOP.md).
- Undo only works while the output folder still matches its receipt exactly. It moves the folder whole into a recovery folder on the same drive; you clean up the recovery folder yourself later. It cannot merge or undo a folder after you add, remove or edit files inside it, and a run can only be undone once.
- The rebuilt Linux executable and AppImage were smoke-tested with the 27-file demo scan and the saved scan music mute choice across restarts; see [docs/RELEASE-2.0.0.md](docs/RELEASE-2.0.0.md) for the current release verification. The rebuilt Windows executable, classic installer and Desktop installer were verified on a Windows Server 2025 runner: checksum matches, `--version`/`--help`, full portable and installed classic runtime regressions, classic install/uninstall with user data kept, and Desktop install, packaged runtime scan/catalog/restart/demo checks and uninstall with user data kept. To rebuild or retest on Windows, use `scripts/windows/build-windows.cmd` and `scripts/windows/regression-windows.ps1`. The four macOS files passed architecture, signature and packaged regression checks on GitHub macOS runners. They are ad-hoc signed, not notarized and need macOS 13 or newer; on first run, use Finder's Open command or System Settings → Privacy & Security → Open Anyway.
- On Windows, Node reports symlinks and junctions as links and Muzer refuses those. Other reparse-point flags (such as cloud-placeholder attributes) are not exposed by Node.js, so they are not explicitly rejected; use normal local music folders.

## Help, About and Legal in the app

Muzer has three built-in information sections in the home screen footer and at the bottom of the workspace sidebar:

- **Help** — searchable user guide with quick start steps, folders and saved catalog, song details, duplicates, Tape Studio, CD Studio, Vinyl & Records Studio, Waveforms, Convert and M4P, clean copies and undo, data locations, privacy, updates, uninstall and troubleshooting. It also lists the command line options.
- **About** — Muzer version, developer (**Chezburber Studios**), support email, release and source links, privacy summary and the main components.
- **Legal** — plain-language license, privacy and third-party summaries plus the full text of `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt`, `PRIVACY.md` and `SECURITY.md` for offline reading. The same documents are served locally at `/legal-files/…`, including `licenses/` (for example `/legal-files/licenses/NPM-DEPENDENCIES.txt`).

These pages open directly at `/help`, `/about` and `/legal`. The official executables include the documents and license inventory inside the single file, so they stay available without an internet connection. The Windows installer shows `LICENSE.txt` on its license page. See [PRIVACY.md](PRIVACY.md) for the privacy policy.

## License

Muzer-owned code is **source-available proprietary software**, not open-source software. You may download, install, run and back up official Muzer releases free for personal, household, church, school, nonprofit and internal organizational use; you may inspect source and build the app for your own permitted use. Redistribution, resale, rebranding and offering a paid hosted service to unrelated customers require separate permission. See [LICENSE.txt](LICENSE.txt). Third-party components remain under their own licenses: [third-party notices](THIRD-PARTY-NOTICES.txt) and [licenses/](licenses/). See [PRIVACY.md](PRIVACY.md) for the privacy policy.

## Support and bug reports

Start with **Help** in the app or [Support](SUPPORT.md), then use [GitHub Discussions](https://github.com/MadZombie83/Muzer/discussions) for setup questions and testing feedback, and [Issues](https://github.com/MadZombie83/Muzer/issues/new/choose) for reproducible bugs. Never post music files, private folder paths, catalog or history files, backups, passwords or keys. Report suspected security problems privately using [Security](SECURITY.md).

Current release: **2.0.0** ([release notes](docs/RELEASE-2.0.0.md)). Older releases are historical testing builds.

## Project layout

```
server/
  index.mjs      Express API: catalog, multi-root scans, preferences, tape/audio/convert/history/undo routes
  catalog.mjs    persistent SQLite catalog (sql.js/WASM): roots, files, covers, caches, choices, problems, events
  safety.mjs     canonical paths, link refusal, source checks, safe subfolders, temp publish, verification, free space
  acoustic.mjs   local landmark acoustic fingerprints, scoring and acoustic match groups
  scanner.mjs    multi-root walk, incremental catalog reuse, read retry, hashing, tag parsing, duplicate/folder analysis
  metadata.mjs   shared filename/folder parsing and scoring helpers
  lookup.mjs     iTunes + Deezer lookup, ranking, caching, image allowlist
  tape.mjs       FFmpeg discovery, loudness frames, waveform, gap detection, segment encoding
  waves.mjs      decoded-PCM hashing and WAVE_FORMAT_EXTENSIBLE parsing, peaks, exact/acoustic groups, saved choices
  convert.mjs    MP4 DRM sample-table check, safe conversion, playback/length/hash verification, reports
  history.mjs    persistent run history, receipts, journal, undo verification and safe move
  exporter.mjs   safe clean-copy export, recording cuts, tag writing, cover handling, verification, CSV + JSON manifest
src/
  App.tsx        workspace state, catalog restore, acoustic/audio choices, tape plans, combined counts and wiring
  components/    Home (multi-folder picker, saved catalog), Scanning, Overview, Library, TapeStudio (Tapes, CDs and Vinyl / Records), MediaIcon, Duplicates, Waveforms, Convert, History, Export, TrackDrawer, LookupModal
  lib/metadata.ts  mirrored helpers and display logic
  index.css      the full visual design
scripts/
  build-demo.mjs regenerates the demo library, covers, synthetic tapes and M4P files
  build-exe.mjs  builds one self-contained executable for this system (Node SEA, includes sql-wasm.wasm)
  build-appimage.mjs  packages the Linux executable and desktop entry as an AppImage
  exe/entry.mjs  unpack, port pick, browser open, state folder for the executable
  smoke.mjs      end-to-end backend check (tapes, waveforms, M4P conversion, history and undo)
  regression.mjs catalog/acoustic/safety/multi-root/concurrency/waveform/Windows asset regression checks
  windows/
    installer.nsi          NSIS per-user installer with uninstaller and shortcuts
    build-installer.mjs    compiles installer.nsi with makensis
    build-windows.cmd      Windows one-step build (npm ci, build, exe, installer)
    regression-windows.ps1 PowerShell end-to-end check for the installed/portable exe
    make-ico.mjs           builds the seven-size muzer.ico from the app icon
    muzer.ico              installer, shortcut and app icon
 tests/browser/
  server.ts      shared temporary server launch, health and stop helpers
  fixtures.ts    fresh demo server and temporary folders for each browser test
  localApp.ts    temporary local-mode server wrapper for the catalog test
  media.spec.ts  CD and Vinyl / Records studios, wrapping menus and Help topics
  info.spec.ts   Help, About and Legal pages
  m4p.spec.ts    Library M4P badges and Convert selection and refusal
  waveforms.spec.ts  selected/full audio checks, acoustic remaster match, protected M4P, Duplicates sync
  catalog.spec.ts    multiple folders, saved SQLite catalog, acoustic choices and restored audio state
  convert-history.spec.ts  DRM-free M4P conversion, clean copy, History receipts and undo
playwright.config.ts  browser test settings (Chromium, one worker)
public/           Muzer icon files (made from the supplied artwork)
release/          local build outputs (ignored by Git; attached to GitHub Releases)
demo-library/     bundled 27-file demo music library
demo-assets/      generated cover illustrations
docs/screenshots/ screenshots used in this README
licenses/         third-party license texts and production npm inventory
.github/ISSUE_TEMPLATE/  bug report form and support links
```
