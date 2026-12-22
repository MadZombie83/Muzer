# Muzer Desktop

Muzer Desktop is part of the Muzer 2.0.0 source. The React interface runs in Electron with a sandboxed renderer. A separate local service owns the disk-backed SQLite catalog and FFmpeg. The browser version remains available.

On Windows x64, install with Muzer-Desktop-Setup-x64.exe. Close other Muzer Desktop windows before installing or switching modes. Start menu → Muzer Desktop Demo uses bundled samples and separate state. The regular shortcut uses a fresh catalog in the Electron user data directory. Earlier editions' decisions are not imported. Choose a separate empty folder for exports. To remove the program run Uninstall.exe in %LOCALAPPDATA%\Programs\Muzer-Desktop-2. User data remains. The installer is unsigned.

On Linux x64, extract Muzer-Desktop-Linux-x64.tar.gz and run ./Muzer-Desktop-Linux-x64/muzer (or add --demo). The regular run keeps its catalog in the Electron user data directory, with library-state and demo-state folders; earlier editions' decisions are not imported. The scan music mute choice is saved in `settings.json` in the active state folder and stays set between launches. Run from a normal desktop session or use --no-sandbox only when your system blocks the Chromium sandbox.

## Development

Use Node 24 and npm ci. Run npm run desktop for development. For Windows x64 use a clean checkout on Windows x64, npm run desktop:pack and then makensis desktop/setup.nsi with NSIS 3.x. The result is in release. The installer is unsigned. The rebuilt 2.0.0 desktop packages were built with Node 24.24.0 and FFmpeg from ffmpeg-static; the Windows desktop app was packed on a Windows runner, and Muzer-Desktop-Setup-x64.exe was compiled on an Ubuntu runner with NSIS 3.10. For cross-builds set DESKTOP_PLATFORM=win32, ELECTRON_DIST to an extracted Windows x64 Electron of the pinned version and FFMPEG_PATH to the Windows ffmpeg.exe. Review third-party licenses before redistribution. For Linux, run DESKTOP_PLATFORM=linux npm run desktop:pack, then package release/desktop-linux as Muzer-Desktop-Linux-x64.tar.gz (for example with tar --transform='s,^desktop-linux,Muzer-Desktop-Linux-x64,').

## Performance check

Run npm run desktop:build and node desktop/benchmark.mjs 50000. Use npm test with MUZER_NATIVE_DB=1 for the native catalog regression suite.

One Linux Electron run on temporary local storage with 50,000 distinct 556-byte synthetic mono WAVs in 5,000 folders measured 29.635 seconds from Scan to overview, 146 ms to show the first 100 library rows, 107 ms to filter to one result and 2.514 seconds from Open saved catalog to overview after reloading. The largest interval between 50 ms timer callbacks during the scan was 503 ms. These are single observations, excluding app startup. The benchmark verifies total count, mounted rows and paging.

The desktop scan removes the browser's 4,000-file limit. Matching uses shared file hashes to narrow folder comparisons. Artwork loads on demand and track tables render one page at a time. Track metadata still crosses into renderer memory for the full catalog. Folders with highly repetitive content can still produce many candidate pairs. Full-length files, embedded art, network shares, waveform analysis, larger collections and Windows hardware need separate measurements.
