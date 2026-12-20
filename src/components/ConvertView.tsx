import { usePage } from './usePage';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  FolderOpen,
  History as HistoryIcon,
  LoaderCircle,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import CoverArt from './CoverArt';
import { api } from '../api';
import type {
  ConvertEntry,
  ConvertFormatKey,
  ConvertResult,
  ExportProgress,
  Health,
  ScanResult,
  ViewName,
} from '../types';
import {
  displayArtist,
  displayTitle,
  formatBytes,
  formatDuration,
  pathLeaf,
  pluralize,
  type TrackState,
} from '../lib/metadata';

interface ConvertViewProps {
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  health: Health | null;
  notify: (message: string, tone?: 'success' | 'info' | 'error') => void;
  onNavigate: (view: ViewName) => void;
  convertRunning: boolean;
  convertProgress: ExportProgress | null;
  convertResult: ConvertResult | null;
  convertError: string;
  onStartConvert: (format: ConvertFormatKey, outputDir: string | undefined, entries: ConvertEntry[]) => void;
  onResetConvert: () => void;
}

interface FormatOption {
  key: ConvertFormatKey;
  label: string;
  lossy: boolean;
  note: string;
}

const FORMATS: FormatOption[] = [
  { key: 'mp3-320', label: 'MP3 · 320 kbps', lossy: true, note: 'Plays almost everywhere. Lossy: the sound is encoded again.' },
  { key: 'flac', label: 'FLAC', lossy: false, note: 'Lossless compression. Good for an archive copy.' },
  { key: 'wav24', label: 'WAV · 24-bit', lossy: false, note: 'Uncompressed audio for editing. Files are much larger.' },
  { key: 'm4a-aac', label: 'M4A · AAC 256 kbps', lossy: true, note: 'Small files for Apple devices. Lossy.' },
];

export default function ConvertView({
  scan,
  stateById,
  health,
  notify,
  onNavigate,
  convertRunning: running,
  convertProgress: progress,
  convertResult: result,
  convertError: error,
  onStartConvert,
  onResetConvert,
}: ConvertViewProps) {
  const demoOnly = Boolean(health?.demoOnly);
  const tracks = scan.tracks;
  const [selected, setSelected] = useState<Set<string>>(() => new Set(
    scan.tracks.filter((track) => track.ext === 'm4p' && !track.drmProtected).map((track) => track.id),
  ));
  const [format, setFormat] = useState<ConvertFormatKey>('mp3-320');
  const [outputDir, setOutputDir] = useState('');
  const [openError, setOpenError] = useState('');

  const m4pTracks = useMemo(() => tracks.filter((track) => track.ext === 'm4p'), [tracks]);
  const tracksView = usePage(tracks, 'songs', 100);
  const m4pTracksView = usePage(m4pTracks, 'M4P files', 100);
  const freeM4p = m4pTracks.filter((track) => !track.drmProtected);
  const protectedM4p = m4pTracks.filter((track) => track.drmProtected);
  const selectedTracks = useMemo(() => tracks.filter((track) => selected.has(track.id)), [tracks, selected]);
  const selectedFormat = FORMATS.find((item) => item.key === format) || FORMATS[0];

  const toggle = (trackId: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  };

  const selectFreeM4p = () => {
    setSelected(new Set(freeM4p.map((track) => track.id)));
    notify(`Selected ${pluralize(freeM4p.length, 'DRM-free M4P file')}.`, 'info');
  };

  const selectAllConvertible = () => {
    setSelected(new Set(tracks.filter((track) => !track.drmProtected).map((track) => track.id)));
  };

  const browseOutput = async () => {
    try {
      const picked = await api.pickFolder('output');
      if (!picked.cancelled && picked.path) setOutputDir(picked.path);
    } catch (pickError) {
      notify(pickError instanceof Error ? pickError.message : 'The folder picker could not be opened.', 'error');
    }
  };

  const startConvert = () => {
    if (running || selectedTracks.length === 0) return;
    setOpenError('');
    const entries: ConvertEntry[] = selectedTracks.map((track) => {
      const state = stateById[track.id];
      return { id: track.id, metadata: { ...state.fields, cover: state.cover } };
    });
    onStartConvert(format, demoOnly ? undefined : outputDir.trim() || undefined, entries);
  };

  const openFolder = async (target: string) => {
    setOpenError('');
    try {
      await api.openFolder(target);
    } catch (openFailure) {
      setOpenError(openFailure instanceof Error ? openFailure.message : 'The folder could not be opened automatically.');
    }
  };

  const copyPath = async (target: string) => {
    try {
      await navigator.clipboard.writeText(target);
      notify('Folder path copied.', 'success');
    } catch {
      notify('The path could not be copied. Select and copy it by hand.', 'error');
    }
  };

  const convertMore = () => {
    onResetConvert();
    setOpenError('');
    // The previous output folder now has files, so start the next conversion with a fresh suggestion.
    setOutputDir('');
  };

  const percent = progress && progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;
  const startLabel = running
    ? 'Converting…'
    : selectedTracks.length === 0
      ? 'Convert songs'
      : `Convert ${selectedTracks.length} ${selectedTracks.length === 1 ? 'song' : 'songs'}`;

  return (
    <div className="view convert-view">
      <header className="page-header">
        <div>
          <span className="eyebrow">Convert</span>
          <h1>Change the format. Keep the songs.</h1>
          <p>
            Turn DRM-free M4P files and other supported songs into MP3, FLAC, WAV or M4A. Muzer writes to a new, empty folder,
            checks that every new file decodes again, and never changes your originals.
          </p>
        </div>
        {!result && (
          <button
            type="button"
            className="button button--primary convert-start convert-start--top"
            onClick={startConvert}
            disabled={running || selectedTracks.length === 0}
          >
            {running ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
            {startLabel}
          </button>
        )}
      </header>

      {m4pTracks.length > 0 && (
        <section className="panel convert-drm" aria-labelledby="convert-m4p-title">
          <div className="convert-drm__head">
            <span className="convert-drm__icon"><Lock size={19} aria-hidden="true" /></span>
            <div>
              <h2 id="convert-m4p-title">M4P files in this folder</h2>
              <p>
                M4P is Apple&rsquo;s older protected-audio extension. A DRM-free M4P file is ordinary AAC audio and converts like
                any other song. A DRM-protected M4P file cannot be decoded by Muzer or FFmpeg, because Muzer never removes DRM.
                Use a DRM-free copy for protected songs.
              </p>
            </div>
            <div className="convert-drm__counts">
              <span className="badge badge--blue"><ShieldCheck size={12} aria-hidden="true" /> {pluralize(freeM4p.length, 'DRM-free file')}</span>
              {protectedM4p.length > 0 && (
                <span className="badge badge--amber"><Lock size={12} aria-hidden="true" /> {pluralize(protectedM4p.length, 'protected file')}</span>
              )}
            </div>
          </div>
          {m4pTracksView.nav}
          <ul className="convert-drm__list">
            {m4pTracksView.page.map((track) => {
              const state = stateById[track.id];
              const title = displayTitle(track, state.fields);
              return (
                <li key={track.id} className={track.drmProtected ? 'is-protected' : ''}>
                  <span className={`convert-drm__dot ${track.drmProtected ? 'is-locked' : ''}`} aria-hidden="true">
                    {track.drmProtected ? <Lock size={13} /> : <Check size={13} strokeWidth={3} />}
                  </span>
                  <div>
                    <strong>{title}</strong>
                    <span>{track.relPath}</span>
                  </div>
                  <span className={`badge ${track.drmProtected ? 'badge--amber' : 'badge--moss'}`}>
                    {track.drmProtected ? 'DRM-protected · cannot convert' : 'DRM-free · ready to convert'}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {result ? (
        <section className="panel convert-success" aria-labelledby="convert-success-title">
          <div className="convert-success__hero">
            <span className={`convert-success__check ${result.failedCount > 0 ? 'has-notes' : ''}`}>
              {result.failedCount > 0 ? <AlertTriangle size={34} aria-hidden="true" /> : <CheckCircle2 size={38} aria-hidden="true" />}
            </span>
            <span className="eyebrow">{result.failedCount > 0 ? 'Finished with notes' : 'All done'}</span>
            <h2 id="convert-success-title">
              {result.convertedCount > 0
                ? `${pluralize(result.convertedCount, 'song')} converted to ${result.formatLabel}.`
                : 'No songs were converted.'}
            </h2>
            <p>
              {result.failedCount > 0
                ? `${pluralize(result.failedCount, 'file')} could not be converted — see the notes below. `
                : 'Every new file was decoded again to check that it plays. '}
              Your original files were only read and are still untouched.
            </p>
          </div>

          <div className="convert-success__stats">
            <div>
              <span>Converted</span>
              <strong>{result.convertedCount}</strong>
            </div>
            <div>
              <span>Could not convert</span>
              <strong>{result.failedCount}</strong>
            </div>
            <div>
              <span>Format</span>
              <strong>{result.formatLabel}</strong>
            </div>
            <div>
              <span>Size written</span>
              <strong>{formatBytes(result.totalBytes)}</strong>
            </div>
          </div>

          <div className="export-success__dest">
            <div className="export-success__dest-head">
              <span className="export-success__dest-icon"><FolderOpen size={19} aria-hidden="true" /></span>
              <div>
                <span>Saved in</span>
                <strong>{result.outputDir}</strong>
              </div>
            </div>
            {demoOnly ? (
              <div className="inline-note inline-note--soft">
                <Sparkles size={16} aria-hidden="true" />
                <span>This preview saved the converted songs on the demo machine. Run Muzer on your own computer to pick your own folder.</span>
              </div>
            ) : (
              <div className="export-success__buttons">
                <button type="button" className="button button--primary" onClick={() => openFolder(result.outputDir)}>
                  <FolderOpen size={16} aria-hidden="true" />
                  Open folder
                </button>
                <button type="button" className="button button--secondary" onClick={() => copyPath(result.outputDir)}>
                  <Copy size={15} aria-hidden="true" />
                  Copy path
                </button>
                {openError && <span className="export-success__open-error">{openError}</span>}
              </div>
            )}
          </div>

          <ul className="convert-results">
            {result.items.map((item, index) => {
              const track = tracks.find((entry) => entry.id === item.trackId);
              const state = track ? stateById[track.id] : undefined;
              const title = item.title || (track && state ? displayTitle(track, state.fields) : track?.filename || 'Song');
              return (
                <li key={`${item.trackId}-${index}`} className={item.ok ? 'is-ok' : 'is-failed'}>
                  <span className="convert-results__icon" aria-hidden="true">
                    {item.ok ? <Check size={14} strokeWidth={3} /> : <AlertTriangle size={14} />}
                  </span>
                  <div className="convert-results__body">
                    <strong>{title}</strong>
                    <span>{item.ok ? item.to : item.error || item.warnings?.[0] || 'Could not convert this file.'}</span>
                    {item.ok && item.from && <em>From {item.from}{item.note ? ` · ${item.note}` : ''}</em>}
                    {item.ok && item.warnings && item.warnings.length > 0 && (
                      <em className="convert-results__warn">{item.warnings.join(' ')}</em>
                    )}
                  </div>
                  {item.ok && <span className="badge badge--moss">Verified</span>}
                  {!item.ok && <span className="badge badge--amber">Skipped</span>}
                </li>
              );
            })}
          </ul>

          {result.warnings.length > 0 && result.items.every((item) => item.ok) && (
            <div className="export-warnings">
              <div className="export-warnings__head">
                <AlertTriangle size={17} aria-hidden="true" />
                <strong>{pluralize(result.warnings.length, 'note')} to check</strong>
              </div>
              <ul>
                {result.warnings.slice(0, 8).map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            </div>
          )}

          {result.manifestFile && (
            <div className="export-success__report">
              <FileText size={16} aria-hidden="true" />
              <span>
                <strong>{result.manifestFile}</strong>{result.reportFile ? <> and <strong>{result.reportFile}</strong></> : null} are
                saved inside the folder. The JSON manifest lists every file with its SHA-256 checksum.
              </span>
            </div>
          )}

          <div className="export-success__footer">
            <button type="button" className="button button--secondary" onClick={convertMore}>
              <RefreshCw size={15} aria-hidden="true" />
              Convert more songs
            </button>
            <button type="button" className="button button--secondary" onClick={() => onNavigate('history')}>
              <HistoryIcon size={15} aria-hidden="true" />
              History &amp; undo
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="panel convert-panel" aria-labelledby="convert-songs-title">
            <div className="convert-step-head">
              <span className="convert-step">1</span>
              <div>
                <h2 id="convert-songs-title">Choose songs</h2>
                <p>Pick the songs to convert. DRM-free M4P files are selected for you.</p>
              </div>
              <span className="count-pill">{selectedTracks.length} selected</span>
            </div>

            <div className="convert-quick">
              <button type="button" className="button button--tiny button--secondary" onClick={selectFreeM4p} disabled={freeM4p.length === 0 || running}>
                Select DRM-free M4P ({freeM4p.length})
              </button>
              <button type="button" className="button button--tiny button--secondary" onClick={selectAllConvertible} disabled={running}>
                Select all convertible
              </button>
              <button type="button" className="button button--tiny button--ghost" onClick={() => setSelected(new Set())} disabled={selected.size === 0 || running}>
                Clear
              </button>
            </div>

            {tracksView.nav}
            <div className="convert-tracklist" role="group" aria-label="Songs to convert">
              {tracksView.page.map((track) => {
                const state = stateById[track.id];
                const title = displayTitle(track, state.fields);
                const disabled = Boolean(track.drmProtected) || running;
                const checked = selected.has(track.id);
                const isM4p = track.ext === 'm4p';
                return (
                  <label
                    key={track.id}
                    className={`convert-row ${checked ? 'is-checked' : ''} ${disabled ? 'is-disabled' : ''}`}
                    title={track.drmProtected ? track.drmReason || 'DRM-protected M4P. Use a DRM-free copy for conversion.' : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(track.id)}
                      aria-label={`Convert ${title}${track.drmProtected ? ' (DRM-protected, unavailable)' : ''}`}
                    />
                    <CoverArt src={state.coverUrl} alt="" seed={track.filename} className="cover--thumb" />
                    <span className="convert-row__song">
                      <strong title={title}>{title}</strong>
                      <span title={track.relPath}>{displayArtist(state.fields) || 'Unknown artist'} · {track.relPath}</span>
                      {track.drmProtected && (
                        <em className="convert-row__block"><Lock size={12} aria-hidden="true" /> DRM-protected M4P. Use a DRM-free copy for conversion.</em>
                      )}
                    </span>
                    <span className="convert-row__meta">
                      <span className="badge badge--muted">{track.format} · {formatDuration(track.duration)}</span>
                      {isM4p && !track.drmProtected && <span className="badge badge--blue">M4P · DRM-free</span>}
                      {isM4p && track.drmProtected && <span className="badge badge--amber"><Lock size={12} aria-hidden="true" /> Protected</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="panel convert-panel" aria-labelledby="convert-format-title">
            <div className="convert-step-head">
              <span className="convert-step">2</span>
              <div>
                <h2 id="convert-format-title">Pick the output format</h2>
                <p>Your originals keep their current format. Only the converted copies use this choice.</p>
              </div>
            </div>
            <div className="convert-formats" role="radiogroup" aria-labelledby="convert-format-title">
              {FORMATS.map((option) => {
                const active = format === option.key;
                return (
                  <label key={option.key} className={`convert-format ${active ? 'is-active' : ''}`}>
                    <input
                      type="radio"
                      name="convert-format"
                      value={option.key}
                      checked={active}
                      disabled={running}
                      onChange={() => setFormat(option.key)}
                    />
                    <span className="convert-format__top">
                      <strong>{option.label}</strong>
                      <span className={`badge ${option.lossy ? 'badge--muted' : 'badge--moss'}`}>{option.lossy ? 'Lossy' : 'Lossless'}</span>
                    </span>
                    <span className="convert-format__note">{option.note}</span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="panel convert-panel" aria-labelledby="convert-dest-title">
            <div className="convert-step-head">
              <span className="convert-step">3</span>
              <div>
                <h2 id="convert-dest-title">Choose where to save</h2>
                <p>The folder must be new or empty, and outside the music folder you scanned.</p>
              </div>
            </div>
            {demoOnly ? (
              <div className="inline-note inline-note--soft">
                <Sparkles size={16} aria-hidden="true" />
                <span>This preview saves each conversion in a new folder inside the demo exports area. Run Muzer on your own computer to pick your own folder.</span>
              </div>
            ) : (
              <>
                <label className="field-label" htmlFor="convert-output">Output folder</label>
                <div className="path-box">
                  <FolderOpen size={18} aria-hidden="true" />
                  <input
                    id="convert-output"
                    type="text"
                    value={outputDir}
                    onChange={(event) => setOutputDir(event.target.value)}
                    placeholder="Leave empty to create a new folder beside the scanned folder"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={running}
                  />
                  <button type="button" className="path-box__browse" onClick={browseOutput} disabled={running}>
                    Browse…
                  </button>
                </div>
                <p className="field-help">Converted songs are saved as <strong>Artist / Album / Track - Title</strong>, or under <strong>Unresolved</strong> when details are missing.</p>
              </>
            )}
          </section>

          {error && (
            <div className="inline-alert convert-error" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {running && (
            <div className="panel convert-progress" aria-live="polite">
              <div className="convert-progress__head">
                <LoaderCircle size={19} className="spin" aria-hidden="true" />
                <div>
                  <strong>Converting {progress?.processed ?? 0} of {progress?.total ?? selectedTracks.length}</strong>
                  <span>{progress?.current ? pathLeaf(progress.current) : 'Encoding, writing tags and checking playback…'}</span>
                </div>
                <em>{percent}%</em>
              </div>
              <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Conversion progress">
                <div className="progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <p className="convert-progress__note">Keep this window open. Each new file is decoded once more with FFmpeg to confirm that it plays for its full length.</p>
            </div>
          )}

          <div className="convert-footer">
            <div className="convert-footer__summary">
              <strong>{selectedTracks.length === 0 ? 'No songs selected' : `${pluralize(selectedTracks.length, 'song')} → ${selectedFormat.label}`}</strong>
              <span>Originals stay untouched. Each converted file is verified before it is listed.</span>
            </div>
            <button
              type="button"
              className="button button--primary convert-start"
              onClick={startConvert}
              disabled={running || selectedTracks.length === 0}
            >
              {running ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
              {startLabel}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
