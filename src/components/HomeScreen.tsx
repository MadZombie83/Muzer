import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Database,
  Disc3,
  FolderOpen,
  FolderSearch,
  Info,
  Lock,
  PackageCheck,
  Plus,
  ShieldCheck,
  WandSparkles,
  X,
} from 'lucide-react';
import Logo from './Logo';
import { api } from '../api';
import type { CatalogResponse, Health, InfoPage } from '../types';

interface HomeScreenProps {
  health: Health | null;
  error?: string;
  onScan: (paths: string[]) => void;
  onDemo: () => void;
  onOpenCatalog: () => Promise<void>;
  onOpenInfo: (page: InfoPage) => void;
  onReportBug: () => void;
}

const STEPS = [
  {
    number: '01',
    title: 'Scan your folder',
    icon: FolderSearch,
    text: 'Pick the folder where the music lives. Muzer reads every song and finds exact copies, even when their folders have different names.',
  },
  {
    number: '02',
    title: 'Tidy up the details',
    icon: WandSparkles,
    text: 'Fill in missing titles, artists, albums and cover art. Split old tape, CD and record captures into songs. Pick the copy or folder to keep, and leave the rest out.',
  },
  {
    number: '03',
    title: 'Save a clean copy',
    icon: PackageCheck,
    text: 'Create a new, neatly organized library sorted by Artist and Album. Nothing is deleted, so you can check it first.',
  },
];

const HELPS = [
  'Missing artists',
  'Wrong titles',
  'Duplicate folders',
  'Songs stuck on old media',
  'Unnumbered tracks',
  'Missing cover art',
];

export default function HomeScreen({ health, error, onScan, onDemo, onOpenCatalog, onOpenInfo, onReportBug }: HomeScreenProps) {
  const demoOnly = health?.demoOnly === true;
  const [paths, setPaths] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('muzer:lastPaths');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          const cleaned = parsed.filter((item): item is string => typeof item === 'string');
          if (cleaned.length) return cleaned;
        }
      }
      return [localStorage.getItem('muzer:lastPath') || ''];
    } catch {
      return [''];
    }
  });
  const [localError, setLocalError] = useState('');
  const [browsingIndex, setBrowsingIndex] = useState<number | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [openingCatalog, setOpeningCatalog] = useState(false);

  useEffect(() => {
    if (demoOnly || health?.catalog === false) return;
    let cancelled = false;
    api.getCatalog()
      .then((value) => { if (!cancelled) setCatalog(value); })
      .catch(() => { /* The catalog summary is optional on the home screen. */ });
    return () => { cancelled = true; };
  }, [demoOnly, health?.catalog]);

  const setPathAt = (index: number, value: string) => {
    setPaths((previous) => previous.map((item, itemIndex) => (itemIndex === index ? value : item)));
  };

  const addPath = () => {
    setPaths((previous) => (previous.length >= 12 ? previous : [...previous, '']));
  };

  const removePath = (index: number) => {
    setPaths((previous) => (previous.length <= 1 ? [''] : previous.filter((_, itemIndex) => itemIndex !== index)));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (demoOnly) return;
    const cleaned = paths.map((value) => value.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      setLocalError('Enter the path of your music folder first.');
      return;
    }
    setLocalError('');
    try {
      localStorage.setItem('muzer:lastPaths', JSON.stringify(cleaned));
      localStorage.setItem('muzer:lastPath', cleaned[0]);
    } catch {
      // Remembering the path is only a convenience.
    }
    onScan(cleaned);
  };

  const browse = async (index: number) => {
    setLocalError('');
    setBrowsingIndex(index);
    try {
      const result = await api.pickFolder();
      if (!result.cancelled && result.path) setPathAt(index, result.path);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'The folder picker could not be opened.');
    } finally {
      setBrowsingIndex(null);
    }
  };

  const openCatalog = async () => {
    setLocalError('');
    setOpeningCatalog(true);
    try {
      await onOpenCatalog();
    } finally {
      setOpeningCatalog(false);
    }
  };

  const shownError = error || localError;
  const latestScan = catalog?.latestScan || null;

  return (
    <div className="home">
      <header className="home__header">
        <Logo size="lg" />
        <div className="home__header-note">
          <Lock size={15} aria-hidden="true" />
          <span>Private by design · runs on your computer</span>
        </div>
      </header>

      <main className="home__main">
        <section className="hero">
          <div className="hero__copy">
            <span className="kicker">
              <span className="kicker__dot" aria-hidden="true" />
              A calmer way to sort your music
            </span>
            <h1 className="hero__title">
              Give every song its <em>name</em> back.
            </h1>
            <p className="hero__lead">
              Old folders, missing details, copies of copies, songs trapped on old tapes, CDs and records. Muzer helps you tidy the mess in three calm steps — and your originals stay exactly where they are.
            </p>

            <ul className="hero__points">
              <li><span><Check size={15} strokeWidth={2.5} /></span>Finds duplicate files and duplicate folders</li>
              <li><span><Check size={15} strokeWidth={2.5} /></span>Fills missing details from file names and music catalogs</li>
              <li><span><Check size={15} strokeWidth={2.5} /></span>Splits old tape, CD and record captures into named songs</li>
              <li><span><Check size={15} strokeWidth={2.5} /></span>Saves a clean, neatly named copy you can keep</li>
            </ul>

            <div className="hero__record" aria-hidden="true">
              <div className="mini-record">
                <div className="mini-record__label">Muzer</div>
              </div>
              <div className="hero__record-caption">
                <strong>27 files</strong>
                <span>in the demo mess, with 2 M4P files and 2 old tapes</span>
              </div>
            </div>
          </div>

          <div className="hero__card-wrap">
            <form className="scan-card" onSubmit={submit}>
              <div className="scan-card__ribbon">Start here</div>
              <div className="scan-card__heading">
                <div className="scan-card__icon"><FolderOpen size={22} aria-hidden="true" /></div>
                <div>
                  <h2>Open a music folder</h2>
                  <p>We look through it and show you what needs a little care.</p>
                </div>
              </div>

              <div className="path-list">
                {paths.map((value, index) => (
                  <div key={index} className="path-row">
                    <label className="field-label" htmlFor={index === 0 ? 'music-folder' : `music-folder-${index}`}>
                      {index === 0 ? 'Folder path on this computer' : `Another music folder (${index + 1})`}
                    </label>
                    <div className={`path-box ${demoOnly ? 'is-disabled' : ''}`}>
                      <FolderOpen size={18} aria-hidden="true" />
                      <input
                        id={index === 0 ? 'music-folder' : `music-folder-${index}`}
                        type="text"
                        value={value}
                        onChange={(event) => setPathAt(index, event.target.value)}
                        placeholder={demoOnly ? 'Folder scanning is off here' : index === 0 ? 'Example: C:\\Users\\Dad\\Music' : 'Example: D:\\Music\\Oldies'}
                        disabled={demoOnly}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {!demoOnly && (
                        <button
                          type="button"
                          className="path-box__browse"
                          onClick={() => browse(index)}
                          disabled={browsingIndex !== null}
                        >
                          {browsingIndex === index ? 'Opening…' : 'Browse…'}
                        </button>
                      )}
                      {!demoOnly && index > 0 && (
                        <button
                          type="button"
                          className="path-box__remove"
                          aria-label={`Remove music folder ${index + 1}`}
                          onClick={() => removePath(index)}
                        >
                          <X size={16} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {!demoOnly && paths.length < 12 && (
                <button type="button" className="add-folder" onClick={addPath}>
                  <Plus size={15} aria-hidden="true" />
                  Add another folder
                </button>
              )}

              {demoOnly ? (
                <div className="inline-note inline-note--soft">
                  <Info size={16} aria-hidden="true" />
                  <span>Folder scanning is switched off in this online preview. You can still try every step with the demo library below.</span>
                </div>
              ) : (
                <p className="field-help">Not sure where it is? Try your <strong>Music</strong> or <strong>Downloads</strong> folder. You can add more than one music folder and Muzer checks them together.</p>
              )}

              {latestScan && !demoOnly && (
                <div className="saved-catalog">
                  <span className="saved-catalog__icon"><Database size={18} aria-hidden="true" /></span>
                  <span className="saved-catalog__text">
                    <strong>Saved catalog ready</strong>
                    <span>
                      {latestScan.trackCount} files · {latestScan.rootName}
                      {latestScan.scannedAt ? ` · ${new Date(latestScan.scannedAt).toLocaleString()}` : ''}
                    </span>
                  </span>
                  <button type="button" className="button button--small button--secondary" onClick={openCatalog} disabled={openingCatalog}>
                    {openingCatalog ? 'Opening…' : 'Open saved catalog'}
                  </button>
                </div>
              )}

              {shownError && (
                <div className="inline-alert" role="alert">
                  <Info size={16} aria-hidden="true" />
                  <span>{shownError}</span>
                </div>
              )}

              <button type="submit" className="button button--primary button--large scan-card__submit" disabled={demoOnly}>
                Scan this folder
                <ArrowRight size={18} aria-hidden="true" />
              </button>

              <div className="scan-card__divider"><span>or look around first</span></div>

              <button type="button" className="demo-card" onClick={onDemo}>
                <span className="demo-card__icon"><Disc3 size={22} aria-hidden="true" /></span>
                <span className="demo-card__text">
                  <strong>Try the demo library</strong>
                  <span>27 files with missing tags, duplicate folders, copies, two M4P files and two old tape captures.</span>
                </span>
                <ArrowRight size={18} aria-hidden="true" />
              </button>

              <div className="scan-card__trust">
                <ShieldCheck size={16} aria-hidden="true" />
                <span>Your audio is never uploaded or changed.</span>
              </div>
            </form>
            <div className="scan-card__shadow" aria-hidden="true" />
          </div>
        </section>

        <section className="home-steps" aria-labelledby="steps-title">
          <div className="section-heading">
            <span className="kicker kicker--plain">The whole job, in three steps</span>
            <h2 id="steps-title">From mess to music library.</h2>
          </div>
          <div className="steps-grid">
            {STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <article key={step.number} className="step-card">
                  <span className="step-card__number" aria-hidden="true">{step.number}</span>
                  <div className="step-card__icon"><Icon size={22} aria-hidden="true" /></div>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section className="helps-strip" aria-label="What Muzer can help with">
          <div>
            <span className="kicker kicker--plain">Small fixes, big difference</span>
            <h2>What Muzer can help with</h2>
          </div>
          <ul>
            {HELPS.map((item) => (
              <li key={item}><span><Check size={13} strokeWidth={2.7} /></span>{item}</li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="home__footer">
        <span>Muzer works with MP3, FLAC, M4A, OGG, WAV, tape captures and more. No account. No uploads. Just a tidier collection.</span>
        <nav className="footer-links" aria-label="Help and legal">
          <button type="button" onClick={() => onOpenInfo('help')}>Help</button>
          <button type="button" onClick={() => onOpenInfo('about')}>About</button>
          <button type="button" onClick={() => onOpenInfo('legal')}>Legal</button>
          <button type="button" onClick={onReportBug}>Report a bug</button>
        </nav>
      </footer>
    </div>
  );
}
