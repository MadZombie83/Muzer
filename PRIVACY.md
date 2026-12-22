# Muzer privacy

Muzer is a local music library cleaner from Chezburber Studios. It runs on your computer. It has no account, no analytics, no telemetry and no automatic update check.

## Your music

- Muzer reads your music folders. It never uploads, renames, retags, overwrites or deletes original music files.
- Clean copies, recording cuts and converted files go only to a new or empty folder that you choose.
- Undo moves a finished output folder into a recovery folder. It does not delete files.

## What is stored on your computer

Muzer keeps its data in a local state folder:

- Windows: `%LOCALAPPDATA%\Muzer\state` (or the folder set by `MUZER_STATE_DIR`)
- Linux: `~/.cache/muzer/state` when you run the executable, or the app-data folder when you run from source
- macOS: `~/Library/Caches/Muzer/state` when you run the executable

Muzer Desktop stores `library-state` (or `demo-state` for **Muzer Desktop Demo**) inside the Electron user data folder. Both folders hold the same catalog, history and settings files.

That folder holds `catalog.sqlite3` (source folder names, file records, cover and audio caches, and your choices), `history.json` (run receipts and the activity journal), `settings.json` (your scan music mute choice) and a recovery folder only when you choose one. The executable also unpacks its program files to the cache folder beside it (`%LOCALAPPDATA%\Muzer` on Windows, `~/.cache/muzer` on Linux, `~/Library/Caches/Muzer` on macOS).

Your browser remembers the last typed folder paths in local storage for this local site. It is not sent to a server.

## Network use

Most features work fully offline. Muzer contacts the internet only when you ask it to look up song details:

- **Catalog lookup:** Muzer sends only the search text (the typed words, or the song title and artist) to the Apple iTunes Search API, with Deezer as a fallback. Album and length are compared locally for ranking and are not sent. It never sends audio files, file contents or full folder paths.
- **Album art:** Results and chosen cover art are loaded from Apple or Deezer image servers. If you apply catalog art to an exported copy, Muzer downloads that image and embeds it in the new copy.
- **Support links:** Links to GitHub and the support email open only when you click them.

Muzer does not sell data, build profiles or share data with advertisers.

## Delete your data

Close Muzer, then delete the state folder and the cache folder shown above. For Muzer Desktop, delete its Electron user data folder. Uninstalling on Windows removes the program and shortcuts only; the classic installer leaves `%LOCALAPPDATA%\Muzer` in place and the Muzer Desktop installer leaves its Electron user data folder in place, so your catalog and history stay until you remove them. Keep your own backups of music you cannot replace.

## Contact

Questions about privacy: **chezburbermerch@gmail.com** (Chezburber Studios). Security reports: see [SECURITY.md](SECURITY.md). This policy applies to Muzer 2.0.0.
