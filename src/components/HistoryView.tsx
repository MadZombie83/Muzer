import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  FileText,
  FolderOpen,
  History as HistoryIcon,
  LoaderCircle,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import { api } from '../api';
import type { Health, HistoryEvent, HistoryResponse, HistoryRun, ViewName } from '../types';
import { formatBytes, pluralize } from '../lib/metadata';

interface HistoryViewProps {
  health: Health | null;
  notify: (message: string, tone?: 'success' | 'info' | 'error') => void;
  onNavigate: (view: ViewName) => void;
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function runTitle(run: HistoryRun): string {
  if (run.kind === 'conversion') {
    return `${pluralize(run.convertedCount || 0, 'song')} converted to ${run.formatLabel || run.format || 'a new format'}`;
  }
  return `Clean copy · ${pluralize(run.exportedCount || 0, 'song')}`;
}

const EVENT_LABELS: Record<string, string> = {
  export: 'Clean copy',
  convert: 'Convert',
  audio: 'Waveforms',
  undo: 'Undo',
  notice: 'Note',
};

export default function HistoryView({ health, notify, onNavigate }: HistoryViewProps) {
  const demoOnly = Boolean(health?.demoOnly);
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [undoTarget, setUndoTarget] = useState<HistoryRun | null>(null);
  const [recoveryDir, setRecoveryDir] = useState('');
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState('');
  const [lastRecovered, setLastRecovered] = useState('');
  const [openError, setOpenError] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await api.getHistory();
      if (!mountedRef.current) return;
      setData(response);
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadError(error instanceof Error ? error.message : 'History could not be loaded.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied.`, 'success');
    } catch {
      notify('The path could not be copied. Select and copy it by hand.', 'error');
    }
  };

  const openFolder = async (target: string) => {
    setOpenError('');
    try {
      await api.openFolder(target);
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : 'The folder could not be opened automatically.');
    }
  };

  const beginUndo = (run: HistoryRun) => {
    setUndoTarget(run);
    setUndoError('');
    setRecoveryDir('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelUndo = () => {
    if (undoing) return;
    setUndoTarget(null);
    setUndoError('');
    setRecoveryDir('');
  };

  const browseRecovery = async () => {
    try {
      const picked = await api.pickFolder('recovery');
      if (!picked.cancelled && picked.path) setRecoveryDir(picked.path);
    } catch (error) {
      setUndoError(error instanceof Error ? error.message : 'The folder picker could not be opened.');
    }
  };

  const confirmUndo = async () => {
    if (!undoTarget || undoing) return;
    setUndoing(true);
    setUndoError('');
    try {
      const response = await api.undoRun(undoTarget.id, demoOnly ? undefined : recoveryDir.trim() || undefined);
      if (!mountedRef.current) return;
      setLastRecovered(response.recoveredTo);
      setUndoTarget(null);
      setRecoveryDir('');
      notify('Run moved to recovery. Nothing was deleted.', 'success');
      await load();
    } catch (error) {
      if (!mountedRef.current) return;
      setUndoError(error instanceof Error ? error.message : 'The run could not be moved.');
    } finally {
      if (mountedRef.current) setUndoing(false);
    }
  };

  const runs = data?.runs ?? [];
  const events = data?.events ?? [];

  return (
    <div className="view history-view">
      <header className="page-header">
        <div>
          <span className="eyebrow">History</span>
          <h1>Every clean copy and conversion, with a way back.</h1>
          <p>
            Muzer keeps a receipt with SHA-256 checksums for each finished run. If you change your mind, Undo verifies every
            file and moves the whole run folder into a recovery folder. Nothing is deleted. History is saved on this computer.
          </p>
        </div>
        <div className="history-head-actions">
          <button type="button" className="button button--secondary" onClick={() => onNavigate('convert')}>
            <RefreshCw size={15} aria-hidden="true" />
            Convert songs
          </button>
          <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
            Make a clean copy
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {lastRecovered && (
        <div className="panel history-banner" role="status">
          <span className="history-banner__icon"><CheckCircle2 size={20} aria-hidden="true" /></span>
          <div>
            <strong>Moved to recovery. Nothing was deleted.</strong>
            <code>{lastRecovered}</code>
          </div>
          {!demoOnly && (
            <div className="history-banner__actions">
              <button type="button" className="button button--tiny button--secondary" onClick={() => openFolder(lastRecovered)}>
                <FolderOpen size={13} aria-hidden="true" />
                Open
              </button>
              <button type="button" className="button button--tiny button--secondary" onClick={() => copyText(lastRecovered, 'Recovery path')}>
                <Copy size={13} aria-hidden="true" />
                Copy path
              </button>
            </div>
          )}
        </div>
      )}

      {openError && (
        <div className="inline-alert" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{openError}</span>
        </div>
      )}

      {undoTarget && (
        <section className="panel history-undo" aria-labelledby="history-undo-title">
          <div className="history-undo__head">
            <span className="history-undo__icon"><Undo2 size={21} aria-hidden="true" /></span>
            <div>
              <span className="eyebrow">Safe undo</span>
              <h2 id="history-undo-title">Move this run to recovery?</h2>
              <p>
                <strong>{runTitle(undoTarget)}</strong> from {formatWhen(undoTarget.createdAt)} will leave{' '}
                <code>{undoTarget.outputDir}</code>. The folder moves whole into a recovery folder, so the songs stay together
                and nothing is deleted.
              </p>
            </div>
          </div>

          <ul className="history-undo__checks">
            <li><ShieldCheck size={15} aria-hidden="true" /> Every file must match its receipt: same files, same sizes, same SHA-256 hashes.</li>
            <li><ShieldCheck size={15} aria-hidden="true" /> An extra, missing or changed file stops the move before anything happens.</li>
            <li><ShieldCheck size={15} aria-hidden="true" /> The recovery folder must be outside the music folder and the output folder, on the same drive.</li>
          </ul>

          {demoOnly ? (
            <div className="inline-note inline-note--soft">
              <Sparkles size={16} aria-hidden="true" />
              <span>In this preview, the run moves into the demo recovery folder.</span>
            </div>
          ) : (
            <>
              <label className="field-label" htmlFor="history-recovery">Recovery folder (optional)</label>
              <div className="path-box">
                <FolderOpen size={18} aria-hidden="true" />
                <input
                  id="history-recovery"
                  type="text"
                  value={recoveryDir}
                  onChange={(event) => setRecoveryDir(event.target.value)}
                  placeholder="Leave empty to use “Muzer Recovery” beside the output folder"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={undoing}
                />
                <button type="button" className="path-box__browse" onClick={browseRecovery} disabled={undoing}>
                  Browse…
                </button>
              </div>
              <p className="field-help">The run folder keeps its name inside the recovery folder. A new folder is created if needed.</p>
            </>
          )}

          {undoError && (
            <div className="inline-alert" role="alert">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>{undoError}</span>
            </div>
          )}

          <div className="history-undo__actions">
            <button type="button" className="button button--secondary" onClick={cancelUndo} disabled={undoing}>
              Cancel
            </button>
            <button type="button" className="button button--primary" onClick={confirmUndo} disabled={undoing}>
              {undoing ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Undo2 size={16} aria-hidden="true" />}
              {undoing ? 'Verifying files…' : 'Move to recovery'}
            </button>
          </div>
        </section>
      )}

      {loading && !data ? (
        <div className="panel history-loading">
          <LoaderCircle size={20} className="spin" aria-hidden="true" />
          <span>Loading history…</span>
        </div>
      ) : loadError && !data ? (
        <div className="panel empty-state empty-state--large">
          <span className="empty-state__icon empty-state__icon--soft"><TriangleAlert size={24} aria-hidden="true" /></span>
          <h2>History could not be loaded</h2>
          <p>{loadError}</p>
          <button type="button" className="button button--secondary" onClick={load}>Try again</button>
        </div>
      ) : (
        <>
          <section className="history-section" aria-labelledby="history-runs-title">
            <div className="history-section__head">
              <div>
                <span className="eyebrow">Runs</span>
                <h2 id="history-runs-title">Saved runs</h2>
                <p>Each finished clean copy or conversion gets a receipt. Undo is available while the output folder still matches that receipt.</p>
              </div>
              <span className="count-pill">{pluralize(runs.length, 'run')}</span>
            </div>

            {runs.length === 0 ? (
              <div className="panel empty-state empty-state--large">
                <span className="empty-state__icon empty-state__icon--soft"><HistoryIcon size={26} aria-hidden="true" /></span>
                <h2>No runs yet</h2>
                <p>Make a clean copy or convert some songs. The finished run will appear here with its checksums and an Undo button.</p>
                <div className="history-empty-actions">
                  <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
                    Make a clean copy
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="button button--secondary" onClick={() => onNavigate('convert')}>
                    <RefreshCw size={15} aria-hidden="true" />
                    Convert songs
                  </button>
                </div>
              </div>
            ) : (
              <div className="history-runs">
                {runs.map((run) => {
                  const isConversion = run.kind === 'conversion';
                  const undone = run.status === 'undone';
                  return (
                    <article key={run.id} className={`panel history-run ${undone ? 'is-undone' : ''}`}>
                      <div className="history-run__head">
                        <span className={`history-run__icon history-run__icon--${isConversion ? 'convert' : 'export'}`}>
                          {isConversion ? <RefreshCw size={19} aria-hidden="true" /> : <PackageCheck size={19} aria-hidden="true" />}
                        </span>
                        <div className="history-run__title">
                          <div className="history-run__badges">
                            <span className="badge badge--muted">{isConversion ? 'Conversion' : 'Clean copy'}</span>
                            <span className={`badge ${undone ? 'badge--amber' : 'badge--moss'}`}>
                              {undone ? 'Moved to recovery' : 'Completed'}
                            </span>
                            {run.failedCount ? <span className="badge badge--amber">{pluralize(run.failedCount, 'failure')}</span> : null}
                          </div>
                          <strong>{runTitle(run)}</strong>
                          <span>
                            {formatWhen(run.createdAt)} · {pluralize(run.files.length, 'file')} in receipt · {formatBytes(run.totalBytes || 0)}
                          </span>
                        </div>
                        <div className="history-run__actions">
                          {!undone && (
                            <button type="button" className="button button--small button--secondary" onClick={() => beginUndo(run)}>
                              <Undo2 size={15} aria-hidden="true" />
                              Undo…
                            </button>
                          )}
                          {!demoOnly && !undone && (
                            <button type="button" className="button button--small button--secondary" onClick={() => openFolder(run.outputDir)}>
                              <FolderOpen size={15} aria-hidden="true" />
                              Open folder
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="history-run__paths">
                        <div>
                          <span>{undone ? 'Moved from' : 'Saved in'}</span>
                          <code>{run.outputDir}</code>
                          {!demoOnly && (
                            <button type="button" className="history-run__copy" onClick={() => copyText(run.outputDir, 'Folder path')} aria-label="Copy output folder path">
                              <Copy size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        {undone && run.recoveredTo && (
                          <div>
                            <span>Recovered to</span>
                            <code>{run.recoveredTo}</code>
                            {!demoOnly && (
                              <>
                                <button type="button" className="history-run__copy" onClick={() => copyText(run.recoveredTo || '', 'Recovery path')} aria-label="Copy recovery folder path">
                                  <Copy size={13} aria-hidden="true" />
                                </button>
                                <button type="button" className="text-link history-run__open-link" onClick={() => openFolder(run.recoveredTo || '')}>
                                  Open
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {run.files.length > 0 && (
                        <details className="history-run__files">
                          <summary>
                            <FileText size={14} aria-hidden="true" />
                            Receipt · {pluralize(run.files.length, 'file')} with SHA-256 checksums
                          </summary>
                          <ul>
                            {run.files.slice(0, 80).map((file) => (
                              <li key={file.rel}>
                                <span title={file.rel}>{file.rel}</span>
                                <code title={file.sha256}>{file.sha256.slice(0, 12)}…</code>
                                <em>{formatBytes(file.size)}</em>
                              </li>
                            ))}
                            {run.files.length > 80 && <li className="history-run__more">…and {run.files.length - 80} more files in this receipt.</li>}
                          </ul>
                        </details>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="history-section" aria-labelledby="history-activity-title">
            <div className="history-section__head">
              <div>
                <span className="eyebrow">Activity</span>
                <h2 id="history-activity-title">Journal</h2>
                <p>Finished runs, refused files, converter notes and undo moves, newest first.</p>
              </div>
              <span className="count-pill">{pluralize(events.length, 'event')}</span>
            </div>

            {events.length === 0 ? (
              <div className="panel history-empty">
                <strong>Nothing logged yet.</strong>
                <span>Clean copies, conversions, waveform checks and undo moves are recorded here.</span>
              </div>
            ) : (
              <div className="panel history-activity">
                <ul>
                  {events.map((event: HistoryEvent) => (
                    <li key={event.id} className="history-event">
                      <span className={`history-event__dot history-event__dot--${event.type}`} aria-hidden="true" />
                      <div className="history-event__body">
                        <div className="history-event__line">
                          <span className={`history-event__tag history-event__tag--${event.type}`}>{EVENT_LABELS[event.type] || 'Event'}</span>
                          <strong>{event.message}</strong>
                          <time dateTime={event.at}>{formatWhen(event.at)}</time>
                        </div>
                        {event.detail && <code>{event.detail}</code>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
