# Muzer 2.0.0

Muzer is a calm, private music library cleaner from Chezburber Studios. This release adds the blue, cool-paper and navy palette blended with teal `#0C6F66` and deep purple `#642C8E`, verifies the rebuilt Windows build under Wine, and packages the project for its first public GitHub release.

## Downloads

- `Muzer-Linux-x64` — self-contained Linux x64 executable.
- `Muzer-Windows-x64.exe` — self-contained Windows x64 executable.
- `Muzer-Setup-Windows-x64.exe` — per-user Windows installer (no administrator rights needed).
- `SHA256SUMS.txt` — SHA-256 checksums for the three files above.

## Verification

- Source build, type check, smoke tests, regression tests and all 9 Playwright browser tests passed.
- Linux executable, fresh cache: starts with the embedded SQLite WebAssembly engine, serves the new palette, scans all 27 demo files, decodes 26 audio files for Waveforms, finds the acoustic remaster match, converts the DRM-free M4P to FLAC, refuses the protected M4P with the exact DRM message, saves `catalog.sqlite3` and reuses all 27 files on an incremental scan.
- Windows executable and installer were built with matching Node.js 24.22.1 SEA data and verified under Wine 10 on Linux. Native Windows hardware was not available.
- Windows executable under Wine 10: starts, serves the new palette, scans the 27-file demo library and passes `scripts/windows/regression-windows.ps1` (startup health, first and incremental scans, saved catalog, 26 decoded audio files, acoustic remaster match, protected M4P refusal and restore after restart).
- Windows installer under Wine 10: silent install copies the exact executable, creates Start Menu and Desktop shortcuts and uninstall registry entries; the installed copy passes the PowerShell regression; silent uninstall removes the program, shortcuts and registry entries and keeps user data in `%LOCALAPPDATA%\Muzer`.

## Known limits

- Acoustic recognition is conservative. Heavy remixes, live versions, different edits, very short clips and songs inside a long tape mixture may not match.
- DRM-protected M4P files cannot be decoded or converted.
- Tape and gap detection are heuristics; listen and adjust cuts before exporting.
- Saved tape plans, metadata edits, lookup results, Duplicates picks and manual include toggles last for the current workspace; the SQLite catalog, audio caches, Waveforms choices, history, receipts and journal persist across restarts.
- macOS has no prebuilt executable. Build it with `npm run exe` on a Mac.
- Muzer-owned code is source-available proprietary software; see [LICENSE.txt](../LICENSE.txt) and [THIRD-PARTY-NOTICES.txt](../THIRD-PARTY-NOTICES.txt).
