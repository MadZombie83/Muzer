import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Disc3,
  FileText,
  FolderCheck,
  FolderOpen,
  History as HistoryIcon,
  PackageCheck,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  ExportEntry,
  ExportProgress,
  ExportResult,
  Health,
  ScanResult,
  TapePlanState,
  Track,
  TrackEdit,
  ViewName,
} from '../types';
import {
  captureKindOf,
  displayTitle,
  formatBytes,
  MEDIA_KINDS,
  pathLeaf,
  pluralize,
  type TrackState,
} from '../lib/metadata';
import { api } from '../api';

interface ExportViewProps {
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  edits: Record<string, TrackEdit>;
  includedTracks: Track[];
  excludedCount: number;
  editedIncludedCount: number;
  tapeTracks: Track[];
  tapePlans: Record<string, TapePlanState>;
  health: Health | null;
  onNavigate: (view: ViewName) => void;
  notify: (message: string, tone?: 'success' | 'info' | 'error') => void;
}

type ExportPhase = 'config' | 'exporting' | 'done';

function nextOutputSuggestion(current: string): string {
  const match = current.match(/^(.*?)(?: \((\d+)\))?$/);
  if (!match) return `${current} (2)`;
  const base = match[1];
  const n = Number(match[2] || '1');
  return `${base} (${n + 1})`;
}

export default function ExportView({
  scan,
  stateById,
  edits,
  includedTracks,
  excludedCount,
  editedIncludedCount,
  tapeTracks,
  tapePlans,
  health,
  onNavigate,
  notify,
}: ExportViewProps) {
  const demoOnly = scan.demoOnly || health?.demoOnly === true;
  const [outputDir, setOutputDir] = useState(scan.suggestedOutput || '');
  const [organize, setOrganize] = useState(true);
  const [phase, setPhase] = useState<ExportPhase>('config');
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const runRef = useRef(0);

  useEffect(() => {
    runRef.current++;
    setOutputDir(scan.suggestedOutput || '');
    setOrganize(true);
    setPhase('config');
    setProgress(null);
    setResult(null);
    setError('');
    setOpenError('');
  }, [scan.id, scan.suggestedOutput]);

  const regularBytes = includedTracks.reduce((sum, track) => sum + track.size, 0);
  const attentionIncluded = includedTracks.filter((track) => stateById[track.id]?.needsAttention).length;
  const unwritable = includedTracks.filter((track) => !track.writable);

  const entries: ExportEntry[] = [];
  for (const track of includedTracks) {
    const state = stateById[track.id];
    entries.push({
      id: track.id,
      dirty: Boolean(edits[track.id]),
      metadata: { ...state.fields, cover: state.cover },
    });
  }
  let tapeSegmentCount = 0;
  let tapeBytes = 0;
  for (const track of tapeTracks) {
    const plan = tapePlans[track.id];
    if (!plan) continue;
    const includedSegments = plan.segments.filter((segment) => segment.included);
    if (includedSegments.length === 0) continue;
    includedSegments.forEach((segment, index) => {
      entries.push({
        kind: 'tapeSegment',
        sourceTrackId: track.id,
        start: segment.start,
        end: segment.end,
        cleanup: plan.cleanup,
        metadata: {
          title: segment.title,
          artist: segment.artist,
          album: segment.album || track.tags.album || MEDIA_KINDS[captureKindOf(track)].albumFallback,
          albumArtist: segment.artist,
          year: segment.year,
          trackNumber: index + 1,
          trackTotal: includedSegments.length,
          discNumber: null,
          discTotal: null,
          genre: segment.genre,
          cover: { kind: 'keep' },
        },
      });
      tapeSegmentCount++;
      tapeBytes += track.duration && track.duration > 0 ? track.size * ((segment.end - segment.start) / track.duration) : track.size;
    });
  }
  const totalIncluded = entries.length;
  const estimatedBytes = regularBytes + tapeBytes;

  const startExport = async () => {
    if (entries.length === 0 || phase === 'exporting') return;
    const run = ++runRef.current;
    setPhase('exporting');
    setError('');
    setOpenError('');
    setResult(null);
    setProgress({ processed: 0, total: entries.length, current: '' });

    try {
      const { jobId } = await api.startExport(scan.id, {
        outputDir: demoOnly ? undefined : outputDir.trim() || undefined,
        organize,
        entries,
      });
      for (;;) {
        if (run !== runRef.current) return;
        const job = await api.getExportJob(jobId);
        if (run !== runRef.current) return;
        if (job.status === 'running') {
          setProgress(job.progress);
          await new Promise((resolve) => setTimeout(resolve, 320));
          continue;
        }
        if (job.status === 'error') throw new Error(job.error);
        setResult(job.result);
        setPhase('done');
        setProgress(null);
        notify(
          job.result.failedCount > 0
            ? `Clean copy made, but ${pluralize(job.result.failedCount, 'file')} could not be copied.`
            : `Clean copy ready — ${pluralize(job.result.exportedCount, 'song')} copied.`,
          job.result.failedCount > 0 ? 'info' : 'success',
        );
        return;
      }
    } catch (err) {
      if (run !== runRef.current) return;
      setError(err instanceof Error ? err.message : 'The export failed. Please try again.');
      setPhase('config');
      setProgress(null);
    }
  };

  const exportAnother = () => {
    setPhase('config');
    setResult(null);
    setError('');
    setOpenError('');
    if (!demoOnly) setOutputDir((current) => nextOutputSuggestion(current || scan.suggestedOutput));
  };

  const openFolder = async () => {
    if (!result) return;
    setOpenError('');
    try {
      await api.openFolder(result.outputDir);
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : 'The folder could not be opened automatically.');
    }
  };

  const copyPath = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.outputDir);
      notify('Folder path copied.', 'success');
    } catch {
      notify('The path could not be copied. Select and copy it by hand.', 'error');
    }
  };

  return (
    <div className="view export-view">
      <header className="page-header">
        <div>
          <span className="eyebrow">Export</span>
          <h1>Make a clean copy.</h1>
          <p>A new, organized library with your fixes and chosen copies. Your original folders stay exactly as they are.</p>
        </div>
      </header>

      {totalIncluded === 0 && phase !== 'done' && (
        <div className="panel empty-state empty-state--large">
          <span className="empty-state__icon empty-state__icon--soft"><PackageCheck size={26} aria-hidden="true" /></span>
          <h2>No songs are selected for the clean copy</h2>
          <p>Go back to the Library and tick at least one song to include in the export.</p>
          <button type="button" className="button button--primary" onClick={() => onNavigate('library')}>
            <ArrowLeft size={16} aria-hidden="true" />
            Go to the Library
          </button>
        </div>
      )}

      {phase === 'exporting' && (
        <ExportProgressPanel
          progress={progress}
          expectedTotal={totalIncluded}
          demoOnly={demoOnly}
        />
      )}

      {phase === 'done' && result && (
        <ExportSuccess
          result={result}
          excludedCount={excludedCount}
          demoOnly={demoOnly}
          openError={openError}
          onOpenFolder={openFolder}
          onCopyPath={copyPath}
          onExportAnother={exportAnother}
          onBackToLibrary={() => onNavigate('library')}
          onOpenHistory={() => onNavigate('history')}
        />
      )}

      {phase === 'config' && totalIncluded > 0 && (
        <div className="export-layout">
          <div className="export-main">
            <section className="panel export-config">
              <div className="export-block">
                <div className="export-block__head">
                  <span className="step-dot">1</span>
                  <div>
                    <h2>Where should the clean copy go?</h2>
                    <p>Choose a new, empty folder outside the music folder you scanned. Muzer creates it for you.</p>
                  </div>
                </div>

                {demoOnly ? (
                  <div className="output-fixed">
                    <span className="output-fixed__icon"><FolderCheck size={19} aria-hidden="true" /></span>
                    <div>
                      <strong>Demo export folder</strong>
                      <span>In this online preview, each export goes into a new folder in the demo exports area. On your own computer, you choose where the copy goes.</span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="output-row">
                      <div className="path-box">
                        <FolderOpen size={18} aria-hidden="true" />
                        <input
                          type="text"
                          value={outputDir}
                          onChange={(event) => setOutputDir(event.target.value)}
                          placeholder="Path for the new clean copy"
                          aria-label="Output folder path"
                          spellCheck={false}
                          autoComplete="off"
                        />
                      </div>
                      {scan.suggestedOutput && outputDir !== scan.suggestedOutput && (
                        <button
                          type="button"
                          className="button button--secondary button--small"
                          onClick={() => setOutputDir(scan.suggestedOutput)}
                        >
                          Use suggested
                        </button>
                      )}
                    </div>
                    <p className="field-help">
                      The suggested folder sits beside your music folder. If a folder already has files in it, Muzer stops rather than mixing them together.
                    </p>
                  </>
                )}
              </div>

              <div className="export-block">
                <div className="export-block__head">
                  <span className="step-dot">2</span>
                  <div>
                    <h2>How should the songs be arranged?</h2>
                    <p>Tags are written into the new files either way. This choice only changes folder and file names.</p>
                  </div>
                </div>

                <div className="organize-options" role="radiogroup" aria-label="Folder arrangement">
                  <label className={`organize-option ${organize ? 'is-selected' : ''}`}>
                    <input type="radio" name="organize" checked={organize} onChange={() => setOrganize(true)} />
                    <span className="radio-mark" aria-hidden="true" />
                    <span className="organize-option__body">
                      <strong>Sort into Artist / Album folders</strong>
                      <span>Each song gets a tidy name with its track number first. Split songs take their place beside the rest.</span>
                      <code>Dave Brubeck / Time Out / 03 - Take Five.mp3</code>
                    </span>
                    {organize && <Check size={18} className="organize-option__check" aria-hidden="true" />}
                  </label>
                  <label className={`organize-option ${!organize ? 'is-selected' : ''}`}>
                    <input type="radio" name="organize" checked={!organize} onChange={() => setOrganize(false)} />
                    <span className="radio-mark" aria-hidden="true" />
                    <span className="organize-option__body">
                      <strong>Keep the original folder and file names</strong>
                      <span>Tags are still fixed, and duplicate copies are still left out. Split songs go into a new folder named after their source recording.</span>
                      <code>Oldies / 01 - Stand By Me.mp3</code>
                    </span>
                    {!organize && <Check size={18} className="organize-option__check" aria-hidden="true" />}
                  </label>
                </div>
              </div>

              {attentionIncluded > 0 && (
                <div className="inline-note inline-note--warn export-note">
                  <AlertTriangle size={17} aria-hidden="true" />
                  <span>
                    <strong>{pluralize(attentionIncluded, 'included song')} still {attentionIncluded === 1 ? 'needs' : 'need'} attention.</strong>{' '}
                    You can export now with their current details, or review them first.
                  </span>
                  <button type="button" className="text-link" onClick={() => onNavigate('library')}>
                    Review songs
                  </button>
                </div>
              )}

              {unwritable.length > 0 && (
                <div className="inline-note inline-note--soft export-note">
                  <AlertTriangle size={17} aria-hidden="true" />
                  <span>
                    {pluralize(unwritable.length, 'file')} {unwritable.length === 1 ? 'is' : 'are'} in a format where Muzer cannot change the tags
                    ({unwritable.slice(0, 3).map((track) => track.format).filter((value, index, array) => array.indexOf(value) === index).join(', ')}).
                    Those files are still copied and organized, but tag edits will not be written into them.
                  </span>
                </div>
              )}
            </section>

            {error && (
              <div className="inline-alert export-error" role="alert">
                <AlertTriangle size={18} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="export-submit-row">
              <button type="button" className="button button--primary button--large" onClick={startExport}>
                <Sparkles size={18} aria-hidden="true" />
                Create clean copy
                <span className="button-count">· {pluralize(totalIncluded, 'song')}</span>
              </button>
              <p className="export-submit-note">
                <ShieldCheck size={15} aria-hidden="true" />
                Original folders are not changed.
              </p>
            </div>
          </div>

          <aside className="export-receipt-wrap" aria-label="Export summary">
            <div className="receipt">
              <div className="receipt__top">
                <span className="receipt__eyebrow">Clean copy receipt</span>
                <span className="receipt__icon"><PackageCheck size={19} aria-hidden="true" /></span>
              </div>
              <h2>Your clean copy</h2>
              <div className="receipt__rows">
                <div><span>Songs included</span><strong>{totalIncluded}</strong></div>
                {tapeSegmentCount > 0 && <div><span>Cut from recordings</span><strong>{tapeSegmentCount}</strong></div>}
                <div><span>Copies left out</span><strong>{excludedCount}</strong></div>
                <div><span>Songs with fixed details</span><strong>{editedIncludedCount}</strong></div>
                <div><span>Estimated size</span><strong>{formatBytes(estimatedBytes)}</strong></div>
              </div>
              <div className="receipt__perforation" aria-hidden="true" />
              <div className="receipt__dest">
                <span>Destination</span>
                <strong title={demoOnly ? 'Demo export folder' : outputDir || 'No folder chosen yet'}>
                  {demoOnly ? 'Demo export folder' : outputDir.trim() ? pathLeaf(outputDir) : 'No folder chosen yet'}
                </strong>
              </div>
              <ul className="receipt__list">
                <li><Check size={14} aria-hidden="true" /> A new folder is created; nothing is overwritten.</li>
                <li><Check size={14} aria-hidden="true" /> Original files and folders stay untouched.</li>
                <li><Check size={14} aria-hidden="true" /> A CSV report lists every copied song{tapeSegmentCount > 0 ? ' and each split song' : ''}.</li>
              </ul>
              <div className="receipt__stamp" aria-hidden="true">Originals untouched</div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

interface ExportProgressPanelProps {
  progress: ExportProgress | null;
  expectedTotal: number;
  demoOnly: boolean;
}

function ExportProgressPanel({ progress, expectedTotal, demoOnly }: ExportProgressPanelProps) {
  const processed = progress?.processed || 0;
  const total = progress?.total || expectedTotal;
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  const current = progress?.current ? pathLeaf(progress.current) : '';

  return (
    <div className="panel export-progress">
      <div className="export-progress__art" aria-hidden="true">
        <span className="export-progress__disc"><Disc3 size={46} /></span>
        <span className="export-progress__flow"><i /><i /><i /></span>
        <span className="export-progress__folder"><FolderCheck size={48} /></span>
      </div>
      <span className="eyebrow">Making your clean copy</span>
      <h2>Copying and tidying songs…</h2>
      <p>Please keep this window open. Each song is copied or cut into the new folder, then its tags are written.</p>

      <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Export progress">
        <div className={`progress-fill ${processed === 0 ? 'is-indeterminate' : ''}`} style={{ width: processed > 0 ? `${percent}%` : undefined }} />
      </div>
      <div className="export-progress__meta">
        <span>{current ? `Saving ${current}` : 'Getting things ready…'}</span>
        <strong>{processed} of {total} songs</strong>
      </div>

      <div className="export-progress__note">
        <Clock3 size={15} aria-hidden="true" />
        <span>{demoOnly ? 'The demo export is saved on the preview machine.' : 'Large collections can take a minute or two. There is no need to do anything.'}</span>
      </div>
    </div>
  );
}

interface ExportSuccessProps {
  result: ExportResult;
  excludedCount: number;
  demoOnly: boolean;
  openError: string;
  onOpenFolder: () => void;
  onCopyPath: () => void;
  onExportAnother: () => void;
  onBackToLibrary: () => void;
  onOpenHistory: () => void;
}

function ExportSuccess({
  result,
  excludedCount,
  demoOnly,
  openError,
  onOpenFolder,
  onCopyPath,
  onExportAnother,
  onBackToLibrary,
  onOpenHistory,
}: ExportSuccessProps) {
  const tapeCutCount = result.items.filter((item) => item.ok && item.kind === 'tapeSegment').length;
  return (
    <div className="panel export-success">
      <div className="export-success__hero">
        <span className="export-success__check"><CheckCircle2 size={40} aria-hidden="true" /></span>
        <span className="eyebrow">All done</span>
        <h2>Your clean copy is ready.</h2>
        <p>
          {result.failedCount > 0
            ? `${pluralize(result.exportedCount, 'song')} copied into a tidy new library. ${pluralize(result.failedCount, 'file')} could not be copied — see the notes below.`
            : `${pluralize(result.exportedCount, 'song')} copied into a tidy new library. Your original folders were not touched.`}
          {tapeCutCount > 0 ? ` ${pluralize(tapeCutCount, 'song')} ${tapeCutCount === 1 ? 'was' : 'were'} cut from a long recording.` : ''}
        </p>
      </div>

      <div className="export-success__stats">
        <div>
          <span>Songs copied</span>
          <strong>{result.exportedCount}</strong>
        </div>
        <div>
          <span>Details updated</span>
          <strong>{result.tagsUpdatedCount}</strong>
        </div>
        <div>
          <span>Copies left out</span>
          <strong>{excludedCount}</strong>
        </div>
        <div>
          <span>Size copied</span>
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
            <span>This preview saved the clean copy on the demo machine. Run Muzer on your own computer to create a copy beside your music.</span>
          </div>
        ) : (
          <div className="export-success__buttons">
            <button type="button" className="button button--primary" onClick={onOpenFolder}>
              <FolderOpen size={16} aria-hidden="true" />
              Open folder
            </button>
            <button type="button" className="button button--secondary" onClick={onCopyPath}>
              <Copy size={15} aria-hidden="true" />
              Copy path
            </button>
            {openError && <span className="export-success__open-error">{openError}</span>}
          </div>
        )}
      </div>

      {result.warnings.length > 0 && (
        <div className="export-warnings">
          <div className="export-warnings__head">
            <AlertTriangle size={17} aria-hidden="true" />
            <strong>{pluralize(result.warnings.length, 'note')} to check</strong>
          </div>
          <ul>
            {result.warnings.slice(0, 8).map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
            {result.warnings.length > 8 && <li>…and {result.warnings.length - 8} more. Open the CSV report for the full list.</li>}
          </ul>
        </div>
      )}

      {result.reportFile && (
        <div className="export-success__report">
          <FileText size={16} aria-hidden="true" />
          <span>
            <strong>{result.reportFile}</strong>{result.manifestFile ? <> and <strong>{result.manifestFile}</strong></> : null} are saved inside the clean copy. Open the CSV in a spreadsheet, or use the JSON manifest for a full list with SHA-256 checksums of every copied file.
          </span>
        </div>
      )}

      <div className="export-success__footer">
        <button type="button" className="button button--secondary" onClick={onBackToLibrary}>
          <ArrowLeft size={16} aria-hidden="true" />
          Back to the Library
        </button>
        <button type="button" className="button button--secondary" onClick={onOpenHistory}>
          <HistoryIcon size={15} aria-hidden="true" />
          History &amp; undo
        </button>
        <button type="button" className="button button--secondary" onClick={onExportAnother}>
          Export another copy
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
