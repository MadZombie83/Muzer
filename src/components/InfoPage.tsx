import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Bug,
  CircleHelp,
  ExternalLink,
  FileText,
  Info as InfoIcon,
  Mail,
  Scale,
  Search,
  ShieldCheck,
} from 'lucide-react';
import Logo from './Logo';
import type { InfoPage as InfoPageName } from '../types';
import licenseText from '../../LICENSE.txt?raw';
import thirdPartyText from '../../THIRD-PARTY-NOTICES.txt?raw';
import privacyText from '../../PRIVACY.md?raw';
import securityText from '../../SECURITY.md?raw';

interface InfoPageProps {
  page: InfoPageName;
  version: string;
  onNavigate: (page: InfoPageName) => void;
  onClose: () => void;
  onReportBug: () => void;
}

const TABS: Array<{ id: InfoPageName; label: string; icon: typeof CircleHelp }> = [
  { id: 'help', label: 'Help', icon: CircleHelp },
  { id: 'about', label: 'About', icon: InfoIcon },
  { id: 'legal', label: 'Legal', icon: Scale },
];

interface HelpTopic {
  id: string;
  title: string;
  keywords: string;
  intro?: string;
  ordered?: boolean;
  items: string[];
}

const QUICK_START: HelpTopic = {
  id: 'quick-start',
  title: 'Quick start: from messy folder to clean library',
  keywords: 'start begin scan folder browse demo saved catalog steps',
  ordered: true,
  items: [
    'Open a music folder. Type or paste its path, use Browse…, add more folders with Add another folder, or try the demo library first. If a catalog already exists, choose Open saved catalog to restore the last scan.',
    'Check the details in Library. Use Fill gaps from names for clear clues, then look up song details online. Click a song to edit it by hand, change its cover or play it.',
    'Split old tapes, CD captures and vinyl or records in Tapes, CDs and Vinyl / Records. Check the waveform, split or merge parts, name each song and choose Save to clean copy. Each badge shows recordings that still need care.',
    'Sort duplicates in Duplicates. Pick the folder and exact copy to keep, and choose whether to keep one or both versions of a possible duplicate.',
    'Compare sound in Waveforms. Run Check all audio, then choose Keep only this copy or Reset group for exact audio matches and acoustic matches.',
    'Convert formats in Convert. Tick songs, choose MP3, FLAC, WAV or M4A, pick a new empty output folder and click Convert. DRM-free M4P files are included; protected M4P files are refused.',
    'Make a clean copy in Export. Pick a new empty folder and the Artist / Album layout or original names. Open History to read receipts or to undo a run safely.',
  ],
};

const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'folders',
    title: 'Folders, scans and the saved catalog',
    keywords: 'multiple roots add folder saved catalog sqlite restore rescan incremental error',
    items: [
      'Muzer scans one or more music folders together. Nested or duplicate folders are folded into the outer folder. Multi-root paths start with the folder name.',
      'Unchanged files are reused on the next scan. New or changed files are read again, and deleted files are removed from the catalog.',
      'The catalog is saved as catalog.sqlite3 in the state folder. Open saved catalog on the home screen restores the last scan, its audio results and your saved Waveforms choices.',
      'Only one scan runs at a time. A second scan is refused with a clear message while the first one is still running.',
      'If a file changes while it is read, Muzer tries once more. A file that changes twice is listed as a scan problem instead of being half-read.',
    ],
  },
  {
    id: 'library',
    title: 'Song details, cover art and lookup',
    keywords: 'tags title artist album track cover lookup itunes deezer fill gaps edit review',
    items: [
      'Click any song in Library to edit title, artist, album, album artist, year, genre, track and disc numbers, and cover art.',
      'Fill gaps from names uses clear clues in file and folder names. Review the changes before you export.',
      'Online lookup sends only search text: the typed words, or the song title and artist. Album and length stay on this computer for ranking. Never audio. Check each match before applying it; compilations and cover versions can return the wrong result.',
      'Lookup results are cached for 20 minutes. Apple iTunes Search is used first, with Deezer as a fallback.',
      'To leave a song out of the clean copy, untick it in Library. Manual include choices last for the current workspace.',
    ],
  },
  {
    id: 'duplicates',
    title: 'Exact copies, folders and possible duplicates',
    keywords: 'duplicates copies folder hash keeper versions remaster bitrate',
    items: [
      'Exact copies have the same file bytes, even when their folder or file names differ. Muzer suggests the copy with the most complete details.',
      'Duplicate folders are compared by the songs they share. Songs that exist only in another folder are still kept.',
      'Possible duplicates share a song name but differ in bitrate, length or album version. Keep one or both.',
      'Waveforms choices take priority over Duplicates picks for the same song. Changing a Duplicates pick clears any Waveforms choice it touches so both pages agree.',
    ],
  },
  {
    id: 'tapes',
    title: 'Tape Studio',
    keywords: 'tape cassette split merge gap hiss waveform track titles save clean copy',
    items: [
      'A file is offered as a tape when it is 8 minutes or longer, has a tape or cassette name, or is a long low-rate mono recording.',
      'Muzer finds quiet gaps between songs. Change Shortest quiet gap or How many songs if a cut is missing or too small. Split at playhead and Merge with next fix the rest by hand.',
      'Listen to the tape and each part, name each song and choose whether to reduce hiss or keep the full tape as one file. Save to clean copy adds the cuts to your clean copy.',
      'Automatic gap detection is a helper, not a promise. Live tapes and noisy recordings may need manual cuts. Always listen before you delete anything.',
    ],
  },
  {
    id: 'cds',
    title: 'CD Studio',
    keywords: 'cd compact disc disc image cd rip mix capture split studio tracks',
    items: [
      'CD Studio handles long CD captures or mixes that hold several songs in one file. Files or folders with CD, compact disc, CD 1, disc image, disc rip or CD mix in the name appear here when they are at least 30 seconds long; any recording of 8 minutes or more is also offered.',
      'Listen to the capture, check the quiet gaps, split or merge parts, and name each song. Save to clean copy cuts the songs into separate tagged tracks. The original capture is not changed.',
      'Also keep the full CD capture as one file copies the whole recording too. Reduce noise in the new songs applies gentle filtering, noise reduction and short fades to each cut song.',
      'If no gap is found, the whole capture is shown as one song. Lower Shortest quiet gap or split at the playhead.',
    ],
  },
  {
    id: 'vinyl',
    title: 'Vinyl / Records Studio',
    keywords: 'vinyl record records lp needle drop turntable phonograph gramophone shellac rpm side split studio tracks',
    items: [
      'Vinyl / Records Studio handles full record sides and needle-drop recordings that hold several songs in one file. Files or folders with vinyl, LP, record 1, record rip, record player, needle drop, turntable, phonograph, gramophone, shellac or RPM in the name appear here when they are at least 30 seconds long; any recording of 8 minutes or more is also offered.',
      'Listen to the record, check the quiet gaps between tracks, split or merge parts, and name each song. Save to clean copy cuts the songs into separate tagged tracks. The original recording is not changed.',
      'Also keep the full record side as one file copies the whole recording too. Reduce noise and rumble in the new songs applies gentle rumble and noise reduction plus short fades to each cut song.',
      'Records with very quiet grooves, locked grooves or gaps filled with crackle may need More songs or a shorter gap setting, or manual splits at the playhead.',
    ],
  },
  {
    id: 'waveforms',
    title: 'Waveforms and sound recognition',
    keywords: 'waveforms audio check decoded pcm acoustic fingerprint remaster match failed protected',
    items: [
      'Check all audio decodes songs to raw audio and compares both exact decoded samples and a local acoustic fingerprint.',
      'Verdicts include Identical files and audio, Exact audio with different file bytes, Same recording with different audio (for example a remaster or another bitrate), and Different audio.',
      'Keep only this copy or Reset group for a match. Your choice is saved in the catalog and shown in the clean copy.',
      'Acoustic recognition is conservative. Heavy remixes, live versions, different edits, very short clips and songs inside a long tape mixture may not match.',
      'Protected M4P files cannot be decoded. They are listed under could not be checked and are left untouched.',
    ],
  },
  {
    id: 'convert',
    title: 'Convert formats and M4P files',
    keywords: 'convert mp3 flac wav m4a aac drm m4p protected fairplay output folder',
    items: [
      'Muzer converts to MP3 320 kbps, FLAC, WAV 24-bit or M4A AAC 256 kbps. Converted files keep the current Library details and cover art.',
      'DRM-free M4P files are normal AAC audio and can be converted. DRM-protected M4P files are detected and refused with: DRM-protected M4P. Use a DRM-free copy for conversion.',
      'Muzer never removes DRM and cannot decrypt protected M4P files. Use a DRM-free copy that you can lawfully use.',
      'Each converted file is decoded again and checked for length before it is reported. The output folder must be new or empty and outside your music folder and Muzer app data.',
    ],
  },
  {
    id: 'export-undo',
    title: 'Clean copy, receipts and safe undo',
    keywords: 'export clean copy manifest csv receipt undo recovery folder verify hash sha256 report',
    items: [
      'A clean copy goes to a new or empty folder. Choose Artist / Album / 03 - Title or keep the original folder and file names. The folder gets _Muzer-report.csv and _Muzer-manifest.json with SHA-256 checksums.',
      'Each finished export or conversion gets a receipt in History. The receipt lists every file, its size and its SHA-256 hash.',
      'Undo… verifies the whole receipt and moves the run folder into a recovery folder on the same drive. It never deletes files. You can remove the recovery folder yourself later.',
      'Undo refuses to move anything if a file was added, removed, changed or linked since the receipt. A run can be undone only once.',
      'Open folder works for folders Muzer created in this session, except in the online demo preview.',
    ],
  },
  {
    id: 'data',
    title: 'Where your files and data live',
    keywords: 'data folder path state catalog.sqlite3 history.json cache backup appdata localappdata xdg',
    items: [
      'Your original music is never changed. Muzer reads source files and writes new files only to the output folder you choose.',
      'Windows: program data and state live under %LOCALAPPDATA%\\Muzer. State is in state\\catalog.sqlite3 and state\\history.json. Set MUZER_STATE_DIR to use another state folder.',
      'Linux executable: files unpack and state lives under ~/.cache/muzer. From source, the state folder uses your normal app-data folder. Set MUZER_CACHE_DIR to change the cache folder.',
      'macOS executable: files and state live under ~/Library/Caches/Muzer.',
      'The online preview keeps history in demo-exports/.muzer-state and only scans the bundled demo library.',
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy and network use',
    keywords: 'privacy offline network upload internet account telemetry lookup apple deezer album art',
    items: [
      'Muzer runs on your computer. There is no account, no analytics, no telemetry and no automatic update check.',
      'Your audio files never leave the computer. Online lookup sends only search text: the typed words, or the song title and artist. Album art is downloaded only for lookup results and chosen catalog covers.',
      'No data is sold or shared with advertisers. See the Legal tab for the full privacy policy.',
    ],
  },
  {
    id: 'updates',
    title: 'Updates, uninstall and backups',
    keywords: 'update upgrade uninstall windows installer smart screen signed backup restore release',
    items: [
      'Get the current release and checksums from GitHub Releases: github.com/MadZombie83/Muzer/releases. The About tab shows your version.',
      'The Windows installer and app are not code-signed, so Windows may show a SmartScreen warning. Check the SHA-256 checksum against the release page first.',
      'On Windows, uninstall from Settings → Apps or the Start Menu. Uninstall removes the program and shortcuts only. Your catalog, history and cache stay in %LOCALAPPDATA%\\Muzer until you delete that folder.',
      'Keep your own backups of music you cannot replace. Copy the state folder if you want to keep your catalog, receipts and journal.',
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    keywords: 'problem error port in use ffmpeg missing folder picker browser start catalog corrupt',
    items: [
      'Muzer opens a local address from port 3000. If that port is busy, it tries the next free port up to 3020. Close the other program or start with --port 3001.',
      'If FFmpeg is missing, scanning, editing, duplicates and clean-copy export still work. Tape Studio, CD Studio, Vinyl & Records Studio, Waveforms and Convert show a clear message. Use the official executable, or reinstall dependencies from source.',
      'Browse… uses PowerShell on Windows, osascript on macOS and zenity or kdialog on Linux. If no folder picker opens, type or paste the path instead.',
      'If Muzer says a scan is already running, wait for it to finish or reload the page after it ends.',
      'A corrupt or unrelated catalog file is moved aside as catalog.sqlite3.corrupt-<time> and Muzer starts a fresh catalog. Rename a music bundle or replace a lost file from your own backup if needed.',
      'For more help, read SUPPORT.md on GitHub or email chezburbermerch@gmail.com. Never send music files, private folder paths, catalog files, history files, passwords or keys.',
    ],
  },
];

function HelpContent({ onReportBug }: { onReportBug: () => void }) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLowerCase();
  const topics = useMemo(() => {
    const all = [QUICK_START, ...HELP_TOPICS];
    if (!normalized) return all;
    return all.filter((topic) => {
      const haystack = `${topic.title} ${topic.keywords} ${topic.intro || ''} ${topic.items.join(' ')}`.toLowerCase();
      return haystack.includes(normalized);
    });
  }, [normalized]);

  return (
    <div className="info-stack">
      <section className="info-hero">
        <span className="kicker"><BookOpen size={15} aria-hidden="true" /> Help and user guide</span>
        <h1>How can Muzer help?</h1>
        <p>Simple steps, safety notes and answers for common problems. This guide works offline inside Muzer.</p>
        <div className="info-search">
          <Search size={18} aria-hidden="true" />
          <label className="sr-only" htmlFor="info-help-search">Search help</label>
          <input
            id="info-help-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search help: undo, catalog, M4P, Windows…"
          />
          {query && (
            <button type="button" className="info-search__clear" onClick={() => setQuery('')}>Clear</button>
          )}
        </div>
        <p className="info-search__status" role="status" aria-live="polite">
          {normalized
            ? topics.length === 0
              ? 'No help topics match that search.'
              : `${topics.length} ${topics.length === 1 ? 'topic matches' : 'topics match'} “${query.trim()}”.`
            : 'Search all topics or read the sections below.'}
        </p>
      </section>

      {topics.length > 0 && (
        <div className="info-topic-grid">
          {topics.map((topic) => (
            <article key={topic.id} className="info-card">
              <h2>{topic.title}</h2>
              {topic.intro && <p>{topic.intro}</p>}
              {topic.ordered ? (
                <ol className="info-list info-list--ordered">
                  {topic.items.map((item) => <li key={item}>{item}</li>)}
                </ol>
              ) : (
                <ul className="info-list">
                  {topic.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}

      <section className="info-card info-card--wide">
        <h2>Command line options</h2>
        <p>Run the executable with these options if you start Muzer from a terminal:</p>
        <div className="info-command-grid">
          <code>Muzer</code><span>Start on a free local port and open your browser.</span>
          <code>Muzer --demo</code><span>Only allow the bundled demo library.</span>
          <code>Muzer --port 3000</code><span>Use a specific port (default: first free port from 3000).</span>
          <code>Muzer --no-open</code><span>Do not open the browser automatically.</span>
          <code>Muzer --version</code><span>Print the Muzer version.</span>
          <code>Muzer --help</code><span>Show the command line help.</span>
        </div>
        <p className="info-hint">{window.muzerDesktop ? 'Close the desktop window when your work is finished. The library service will close with it.' : 'Keep the Muzer window open while you use the app. Press Ctrl+C in that window to stop the local server.'}</p>
      </section>

      <section className="info-card info-card--wide info-contact">
        <div>
          <span className="kicker kicker--plain"><Mail size={15} aria-hidden="true" /> Still need help?</span>
          <h2>Ask a question or report a problem</h2>
          <p>Use GitHub Discussions for setup questions and Issues for reproducible bugs. Email is available if you cannot use GitHub. Never send music files, private folder paths, catalog or history files, passwords or keys.</p>
        </div>
        <div className="info-actions">
          <a className="button button--primary button--small" href="https://github.com/MadZombie83/Muzer/discussions" target="_blank" rel="noopener noreferrer">
            GitHub Discussions <ExternalLink size={14} aria-hidden="true" />
          </a>
          <button type="button" className="button button--secondary button--small" onClick={onReportBug}>
            <Bug size={14} aria-hidden="true" /> Report a bug
          </button>
          <a className="button button--secondary button--small" href="mailto:chezburbermerch@gmail.com">
            <Mail size={14} aria-hidden="true" /> Email support
          </a>
        </div>
      </section>
    </div>
  );
}

function AboutContent({ version, onNavigate, onReportBug }: { version: string; onNavigate: (page: InfoPageName) => void; onReportBug: () => void }) {
  return (
    <div className="info-stack">
      <section className="info-hero info-hero--about">
        <div className="info-about-brand">
          <Logo size="lg" />
          <span className="info-version">Version {version}</span>
        </div>
        <h1>Give every song its name back.</h1>
        <p>Muzer is a calm, private music library cleaner from Chezburber Studios. It finds copies, fills missing details, splits old tapes, CDs and records, compares sound, converts formats and saves a verified clean copy. Your originals stay exactly where they are.</p>
        <div className="info-actions">
          <a className="button button--primary button--small" href="https://github.com/MadZombie83/Muzer/releases/latest" target="_blank" rel="noopener noreferrer">
            Latest release <ExternalLink size={14} aria-hidden="true" />
          </a>
          <a className="button button--secondary button--small" href="https://github.com/MadZombie83/Muzer" target="_blank" rel="noopener noreferrer">
            Source and docs <ExternalLink size={14} aria-hidden="true" />
          </a>
          <a className="button button--secondary button--small" href="mailto:chezburbermerch@gmail.com">
            <Mail size={14} aria-hidden="true" /> chezburbermerch@gmail.com
          </a>
          <button type="button" className="button button--primary button--small" onClick={onReportBug}>
            <Bug size={14} aria-hidden="true" /> Report a bug
          </button>
        </div>
      </section>

      <div className="info-about-grid">
        <article className="info-card">
          <h2>Release details</h2>
          <dl className="info-facts">
            <div><dt>Product</dt><dd>Muzer</dd></div>
            <div><dt>Version</dt><dd>{version}</dd></div>
            <div><dt>Developer</dt><dd>Chezburber Studios</dd></div>
            <div><dt>Support</dt><dd>chezburbermerch@gmail.com</dd></div>
            <div><dt>License</dt><dd>Source-available proprietary (not open source)</dd></div>
            <div><dt>Platform</dt><dd>Desktop executable or local web app in your browser</dd></div>
          </dl>
          <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('legal')}>
            <Scale size={14} aria-hidden="true" /> Read the Legal section
          </button>
        </article>

        <article className="info-card">
          <h2>Private by design</h2>
          <ul className="info-list">
            <li>Runs on this computer on a local address. It listens only on 127.0.0.1 in normal use.</li>
            <li>No account, no analytics, no telemetry and no automatic update check.</li>
            <li>Original music files are never uploaded, renamed, retagged, overwritten or deleted.</li>
            <li>Online catalog lookup sends only search text (typed words, or the song title and artist) to Apple iTunes Search or Deezer. Audio never leaves the computer.</li>
            <li>Uses a persistent SQLite catalog, local audio fingerprints and SHA-256 receipts for safe undo.</li>
          </ul>
        </article>

        <article className="info-card">
          <h2>Built with</h2>
          <ul className="info-list">
            <li>Node.js single executable application with an Express server and a React web app.</li>
            <li>FFmpeg for recording analysis, audio decoding, acoustic preparation and format conversion.</li>
            <li>SQLite through sql.js (WebAssembly) for the local catalog; music-metadata for tag reading.</li>
            <li>Bundled Node.js, FFmpeg, fonts and npm libraries keep their own licenses. See THIRD-PARTY-NOTICES.txt in Legal.</li>
          </ul>
        </article>

        <article className="info-card">
          <h2>Get help</h2>
          <ul className="info-list">
            <li>Open the Help tab for quick start steps, data locations and troubleshooting.</li>
            <li>Use GitHub Discussions for setup questions and testing feedback.</li>
            <li>Report reproducible bugs on GitHub Issues with only redacted details.</li>
            <li>Report security concerns privately by email with the subject “Muzer security report”.</li>
          </ul>
          <div className="info-actions">
            <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('help')}>
              <CircleHelp size={14} aria-hidden="true" /> Open Help
            </button>
            <button type="button" className="button button--secondary button--small" onClick={onReportBug}>
              <Bug size={14} aria-hidden="true" /> Report a bug
            </button>
            <a className="button button--secondary button--small" href="https://github.com/MadZombie83/Muzer/discussions" target="_blank" rel="noopener noreferrer">
              Discussions <ExternalLink size={14} aria-hidden="true" />
            </a>
          </div>
        </article>
      </div>
    </div>
  );
}

function LegalContent() {
  return (
    <div className="info-stack">
      <section className="info-hero">
        <span className="kicker"><Scale size={15} aria-hidden="true" /> License, privacy and notices</span>
        <h1>Legal</h1>
        <p>Plain-language summaries are below. The full license, third-party notices and privacy policy are included for offline reading, and plain text copies are available from the local server.</p>
      </section>

      <div className="info-about-grid">
        <article className="info-card">
          <h2>License summary</h2>
          <p>Muzer-owned code is <strong>source-available proprietary software</strong>, not open-source software.</p>
          <ul className="info-list">
            <li>You may download, install, run and back up official Muzer releases free for personal, household, church, school, nonprofit and internal organizational use.</li>
            <li>You may inspect source and build or modify the app for your own permitted use.</li>
            <li>Redistribution, resale, rebranding, public distribution of modified versions and paid hosted service to unrelated customers need separate written permission.</li>
            <li>Third-party components remain under their own licenses. Nothing in the Muzer license limits your rights under those licenses.</li>
          </ul>
        </article>

        <article className="info-card">
          <h2>Privacy summary</h2>
          <ul className="info-list">
            <li>Muzer runs locally. No account, analytics, telemetry or automatic update check.</li>
            <li>Your music files are never uploaded or changed.</li>
            <li>Online lookup sends only search text (typed words, or the song title and artist) to Apple iTunes Search or Deezer. Album and length stay local for ranking. Cover art comes from their image servers when you use it.</li>
            <li>Catalog, receipts and history stay in your local state folder until you delete it.</li>
          </ul>
          <p className="info-hint">The full policy also covers data locations, network use and how to delete local data.</p>
        </article>

        <article className="info-card">
          <h2>Scan screen music</h2>
          <p><strong>“Second Hand Rose”</strong> — Fanny Brice (vocal), words by Grant Clarke, music by James F. Hanley. Victor 45263, recorded November 8, 1921.</p>
          <p>Source: Library of Congress National Jukebox, via Wikimedia Commons. The recording, song and lyrics are in the public domain. The song plays during a scan and stops when the scan ends, fails or is cancelled.</p>
          <p><a className="text-link" href="https://github.com/MadZombie83/Muzer/blob/main/docs/SCAN-MUSIC.md" target="_blank" rel="noopener noreferrer">Public-domain source and attribution</a></p>
        </article>

        <article className="info-card">
          <h2>Third-party components</h2>
          <p>Muzer bundles Node.js, FFmpeg, SQLite and sql.js, React, Express, music-metadata, lucide-react, Fontsource fonts and other libraries. Each remains under its own license and copyright.</p>
          <ul className="info-list">
            <li>Node.js is under the MIT-style Node.js license with bundled notices.</li>
            <li>FFmpeg is under GPL-3.0-or-later. This app bundles FFmpeg 6.1.1 for Windows and FFmpeg 7.0.2 for Linux from ffmpeg-static. Corresponding source links, build details and a written source offer are in THIRD-PARTY-NOTICES.txt.</li>
            <li>Fonts Fraunces and DM Sans are under the SIL Open Font License 1.1.</li>
            <li>Production npm packages, versions, licenses and copied license texts are listed in licenses/.</li>
          </ul>
        </article>

        <article className="info-card">
          <h2>Warranty and security</h2>
          <p>To the extent permitted by law, Muzer is provided “AS IS”, without warranties of merchantability, fitness for a particular purpose or noninfringement. Keep your own backups. Non-waivable consumer rights are not excluded.</p>
          <p>Report a security concern privately to <a href="mailto:chezburbermerch@gmail.com">chezburbermerch@gmail.com</a> with the subject “Muzer security report”. Do not post exploit details or private files in a public issue.</p>
        </article>
      </div>

      <section className="info-card info-card--wide">
        <h2>Official documents</h2>
        <p>These files are included in official release packages and shown here so you can read them offline.</p>
        <div className="info-doc-links">
          <a className="button button--secondary button--small" href="/legal-files/LICENSE.txt" target="_blank" rel="noopener noreferrer">
            <FileText size={14} aria-hidden="true" /> License.txt
          </a>
          <a className="button button--secondary button--small" href="/legal-files/THIRD-PARTY-NOTICES.txt" target="_blank" rel="noopener noreferrer">
            <FileText size={14} aria-hidden="true" /> Third-party notices
          </a>
          <a className="button button--secondary button--small" href="/legal-files/PRIVACY.md" target="_blank" rel="noopener noreferrer">
            <FileText size={14} aria-hidden="true" /> Privacy policy
          </a>
          <a className="button button--secondary button--small" href="/legal-files/SECURITY.md" target="_blank" rel="noopener noreferrer">
            <FileText size={14} aria-hidden="true" /> Security policy
          </a>
          <a className="button button--secondary button--small" href="/legal-files/licenses/NPM-DEPENDENCIES.txt" target="_blank" rel="noopener noreferrer">
            <FileText size={14} aria-hidden="true" /> npm license inventory
          </a>
        </div>
      </section>

      <section className="info-stack">
        <details className="info-legal-details" open>
          <summary>Muzer license — full text</summary>
          <pre className="info-legal-text">{licenseText.trim()}</pre>
        </details>
        <details className="info-legal-details">
          <summary>Third-party notices — full text</summary>
          <pre className="info-legal-text">{thirdPartyText.trim()}</pre>
        </details>
        <details className="info-legal-details">
          <summary>Privacy policy — full text</summary>
          <pre className="info-legal-text">{privacyText.trim()}</pre>
        </details>
        <details className="info-legal-details">
          <summary>Security policy — full text</summary>
          <pre className="info-legal-text">{securityText.trim()}</pre>
        </details>
      </section>
    </div>
  );
}

export default function InfoPage({ page, version, onNavigate, onClose, onReportBug }: InfoPageProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    dialogRef.current?.scrollTo({ top: 0 });
  }, [page]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const title = page === 'help' ? 'Muzer Help' : page === 'about' ? 'About Muzer' : 'Muzer Legal';

  return (
    <div className="info-page" ref={dialogRef} role="dialog" aria-modal="true" aria-label={title}>
      <header className="info-page__header">
        <div className="info-page__header-inner">
          <Logo />
          <button ref={closeRef} type="button" className="button button--secondary button--small info-page__back" onClick={onClose}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to Muzer
          </button>
        </div>
      </header>

      <main className="info-page__main">
        <nav className="info-tabs" aria-label="Information sections">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = page === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`info-tab ${active ? 'is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(tab.id)}
              >
                <Icon size={16} aria-hidden="true" /> {tab.label}
              </button>
            );
          })}
        </nav>

        {page === 'help' && <HelpContent onReportBug={onReportBug} />}
        {page === 'about' && <AboutContent version={version} onNavigate={onNavigate} onReportBug={onReportBug} />}
        {page === 'legal' && <LegalContent />}

        <footer className="info-page__footer">
          <span><ShieldCheck size={14} aria-hidden="true" /> Muzer {version} · Chezburber Studios · Originals stay untouched.</span>
          <span>Support: <a href="mailto:chezburbermerch@gmail.com">chezburbermerch@gmail.com</a></span>
        </footer>
      </main>
    </div>
  );
}
