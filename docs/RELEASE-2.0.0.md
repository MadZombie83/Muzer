# Muzer 2.0.0

Muzer is a calm, private music library cleaner from Chezburber Studios. This release adds the blue, cool-paper and navy palette blended with teal `#0C6F66` and deep purple `#642C8E`, adds built-in Help, About and Legal sections, verifies the rebuilt Windows build under Wine, and packages the project for its first public GitHub release.

## Downloads

- `Muzer-Linux-x64` — self-contained Linux x64 executable.
- `Muzer-Windows-x64.exe` — self-contained Windows x64 executable.
- `Muzer-Setup-Windows-x64.exe` — per-user Windows installer (no administrator rights needed). The installer shows the Muzer license before copying files.
- `SHA256SUMS.txt` — SHA-256 checksums for the three files above.

Each executable includes the legal documents and license inventory inside the single file, so Help, About and Legal work offline.

## Help, About and Legal

- **Help** opens from the home screen footer or the bottom of the workspace sidebar (and at `/help`). It has a searchable quick start guide, topics for every workspace, data locations, privacy, updates, uninstall and troubleshooting, plus command line options.
- **About** opens from the same places (and at `/about`). It shows the version, developer Chezburber Studios, support email, release and source links, privacy summary and components.
- **Legal** opens from the same places (and at `/legal`). It has plain-language summaries and the full text of `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt`, `PRIVACY.md` and `SECURITY.md`. The same files are served locally at `/legal-files/…`, including the npm license inventory at `/legal-files/licenses/NPM-DEPENDENCIES.txt`.
- `PRIVACY.md` is the public privacy policy. `README.md`, `SUPPORT.md`, issue templates, package metadata and installer publisher/version details are updated for distribution.
- The executable launcher now accepts `--version`, and its `--help` text includes the support address and project link.

## Verification

- Source build, type check, smoke tests, regression tests, license inventory check (`100` production packages and `98` copied license files) and all `12` Playwright browser tests passed, including `3` tests for Help, About and Legal.
- Linux executable, fresh cache: `--version` and `--help` show `2.0.0` and the new support/project text; the app starts with the embedded SQLite WebAssembly engine and bundled FFmpeg; legal files and the npm license inventory are served locally and an unknown license path returns 404; a packaged browser check opens Help, About and Legal from the home screen and workspace sidebar, checks the offline license, third-party, privacy and FFmpeg source text, and scans the 27-file demo library. Earlier source regression checks also cover Waveforms acoustic recognition, DRM-free M4P conversion, protected M4P refusal, catalog persistence and incremental reuse.
- Windows executable and installer were built with matching Node.js 24.22.1 SEA data and verified under Wine 10 on Linux. Native Windows hardware was not available.
- Windows executable under Wine 10: `--version` and `--help` show `2.0.0` and the new text; the portable app starts with a fresh cache, serves the legal files and npm inventory (`404` for an unknown license path), and passes the same packaged browser check for Help, About, Legal and the 27-file demo workspace.
- Windows installer under Wine 10: the NSIS script compiles with the Muzer license page; silent install copies the exact executable, creates Start Menu and Desktop shortcuts, adds publisher `Chezburber Studios` plus project and update URLs to the uninstall registry entry, and the installed executable reports `Muzer 2.0.0`; silent uninstall removes the program, shortcuts and registry entries and keeps user data in `%LOCALAPPDATA%\Muzer`.

## Known limits

- Acoustic recognition is conservative. Heavy remixes, live versions, different edits, very short clips and songs inside a long tape mixture may not match.
- DRM-protected M4P files cannot be decoded or converted.
- Tape and gap detection are heuristics; listen and adjust cuts before exporting.
- Saved tape plans, metadata edits, lookup results, Duplicates picks and manual include toggles last for the current workspace; the SQLite catalog, audio caches, Waveforms choices, history, receipts and journal persist across restarts.
- macOS has no prebuilt executable. Build it with `npm run exe` on a Mac.
- Muzer-owned code is source-available proprietary software; see [LICENSE.txt](../LICENSE.txt) and [THIRD-PARTY-NOTICES.txt](../THIRD-PARTY-NOTICES.txt).
