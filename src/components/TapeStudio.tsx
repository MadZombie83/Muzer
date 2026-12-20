import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  AlertTriangle,
  CassetteTape,
  Check,
  Combine,
  Globe2,
  Info,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import type {
  LookupCandidate,
  TapeAnalysis,
  TapePlanState,
  TapeSegmentEdit,
  ToastTone,
  Track,
  TrackTags,
} from '../types';
import {
  cleanText,
  confidenceLabel,
  fieldsFromCandidate,
  formatDuration,
  pluralize,
  stripExtension,
} from '../lib/metadata';

interface TapeStudioProps {
  scanId: string;
  tapes: Track[];
  savedPlans: Record<string, TapePlanState>;
  initialTrackId: string | null;
  tapeToolsAvailable: boolean;
  onSavePlan: (trackId: string, plan: TapePlanState) => void;
  onDirtyChange: (dirty: boolean) => void;
  notify: (message: string, tone?: ToastTone) => void;
}

const DEFAULT_PARAMS = { sensitivity: 3, minGap: 1.2, minTrack: 6 };
const GAP_CHOICES = [0.8, 1.2, 2.0, 3.0];
const SENSITIVITY_CHOICES: Array<{ value: number; label: string; hint: string }> = [
  { value: 2, label: 'Fewer songs', hint: 'Only splits at very quiet gaps' },
  { value: 3, label: 'Balanced', hint: 'Good for most tapes' },
  { value: 5, label: 'More songs', hint: 'Also splits at quieter pauses' },
];

let segmentCounter = 0;
function newSegmentId(): string {
  segmentCounter += 1;
  return `seg-${Date.now().toString(36)}-${segmentCounter}`;
}

function tapeTitle(track: Track): string {
  return cleanText(track.tags.title) || stripExtension(track.filename).replace(/_/g, ' ');
}

function defaultAlbum(track: Track): string {
  return cleanText(track.tags.album) || tapeTitle(track);
}

function autoSegments(track: Track, analysis: TapeAnalysis): TapeSegmentEdit[] {
  const album = defaultAlbum(track);
  const genre = cleanText(track.tags.genre);
  return analysis.segments.map((segment) => ({
    id: newSegmentId(),
    start: segment.start,
    end: segment.end,
    title: '',
    artist: '',
    album,
    year: null,
    genre,
    trackNumber: null,
    trackTotal: null,
    included: true,
  }));
}

function draftFromPlan(plan: TapePlanState): TapePlanState {
  return {
    ...plan,
    params: { ...plan.params },
    segments: plan.segments.map((segment) => ({ ...segment })),
  };
}

function draftFromAnalysis(track: Track, analysis: TapeAnalysis, saved?: TapePlanState): TapePlanState {
  if (saved) return draftFromPlan(saved);
  return {
    trackId: track.id,
    segments: autoSegments(track, analysis),
    keepOriginal: false,
    cleanup: false,
    params: { ...analysis.params },
  };
}

function missingFields(segment: TapeSegmentEdit): string[] {
  const missing: string[] = [];
  if (!cleanText(segment.title)) missing.push('title');
  if (!cleanText(segment.artist)) missing.push('artist');
  return missing;
}

function planSummary(track: Track, plan?: TapePlanState): { label: string; tone: 'amber' | 'moss' | 'muted' | 'blue'; open: boolean } {
  if (!plan) return { label: 'Not set up yet', tone: 'amber', open: true };
  const included = plan.segments.filter((segment) => segment.included);
  const unanswered = included.some((segment) => missingFields(segment).length > 0);
  if (included.length > 0) {
    return {
      label: plan.keepOriginal ? `Split into ${pluralize(included.length, 'song')} + full tape` : `Split into ${pluralize(included.length, 'song')}`,
      tone: unanswered ? 'amber' : 'moss',
      open: unanswered,
    };
  }
  if (plan.keepOriginal) return { label: 'Kept as one file', tone: 'blue', open: false };
  return { label: 'Left out of the clean copy', tone: 'muted', open: false };
}

export default function TapeStudio({
  scanId,
  tapes,
  savedPlans,
  initialTrackId,
  tapeToolsAvailable,
  onSavePlan,
  onDirtyChange,
  notify,
}: TapeStudioProps) {
  const tapeById = useMemo(() => new Map(tapes.map((track) => [track.id, track])), [tapes]);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (initialTrackId && tapes.some((track) => track.id === initialTrackId)) return initialTrackId;
    return tapes.find((track) => !savedPlans[track.id])?.id ?? tapes[0]?.id ?? null;
  });
  const [analysis, setAnalysis] = useState<TapeAnalysis | null>(null);
  const [draft, setDraft] = useState<TapePlanState | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [lookupFor, setLookupFor] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipEndRef = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playScope, setPlayScope] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);

  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  // Stop playback whenever another tape is opened.
  useEffect(() => {
    clipEndRef.current = null;
    setPlaying(false);
    setPlayScope(null);
    setPlayhead(0);
    setLookupFor(null);
  }, [selectedId]);

  const loadTrack = async (trackId: string) => {
    const track = tapeById.get(trackId);
    if (!track) return;
    const request = ++requestRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const saved = savedPlans[trackId];
    const params = saved?.params ?? DEFAULT_PARAMS;
    clipEndRef.current = null;
    audioRef.current?.pause();
    setPlaying(false);
    setPlayScope(null);
    setPlayhead(0);
    setSelectedId(trackId);
    setAnalysis(null);
    setDraft(null);
    setError('');
    setLookupFor(null);
    setAnalyzing(true);
    try {
      const result = await api.analyzeTape(
        scanId,
        trackId,
        { sensitivity: params.sensitivity, minGap: params.minGap, minTrack: params.minTrack },
        controller.signal,
      );
      if (!mountedRef.current || request !== requestRef.current) return;
      setAnalysis(result);
      setDraft(draftFromAnalysis(track, result, saved));
      setDirty(false);
    } catch (err) {
      if (controller.signal.aborted || request !== requestRef.current) return;
      setAnalysis(null);
      setDraft(null);
      setError(err instanceof Error ? err.message : 'This recording could not be analyzed.');
    } finally {
      if (mountedRef.current && request === requestRef.current) setAnalyzing(false);
    }
  };

  useEffect(() => {
    if (selectedId) void loadTrack(selectedId);
    // Only open the first tape when the studio opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedTrack = selectedId ? tapeById.get(selectedId) : undefined;

  const selectedSegments = useMemo(() => draft?.segments ?? [], [draft]);
  const includedSegments = useMemo(() => selectedSegments.filter((segment) => segment.included), [selectedSegments]);
  const includedCount = includedSegments.length;
  const unnamedCount = includedSegments.filter((segment) => missingFields(segment).length > 0).length;
  const duration = analysis?.duration ?? selectedTrack?.duration ?? 0;

  const waveformBars = useMemo(() => {
    if (!analysis) return [] as Array<{ height: number; tone: 'song' | 'quiet' | 'gap' }>;
    const bars = analysis.waveform;
    const total = analysis.duration || 1;
    const included = selectedSegments.filter((segment) => segment.included);
    const any = selectedSegments.length > 0;
    return bars.map((value, index) => {
      const t = ((index + 0.5) / bars.length) * total;
      const inside = selectedSegments.some((segment) => t >= segment.start && t <= segment.end);
      const inSong = included.some((segment) => t >= segment.start && t <= segment.end);
      return {
        height: Math.max(0.05, Math.min(1, value)),
        tone: inSong ? 'song' : any && inside ? 'quiet' : 'gap',
      };
    });
  }, [analysis, selectedSegments]);

  const canSplitAtPlayhead = useMemo(() => {
    if (!draft) return false;
    return draft.segments.some((segment) => playhead >= segment.start + 1 && playhead <= segment.end - 1);
  }, [draft, playhead]);

  const updateDraft = (patch: Partial<TapePlanState>) => {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
    setDirty(true);
  };

  const updateSegment = (segmentId: string, patch: Partial<TapeSegmentEdit>) => {
    setDraft((previous) => {
      if (!previous) return previous;
      return {
        ...previous,
        segments: previous.segments.map((segment) => (segment.id === segmentId ? { ...segment, ...patch } : segment)),
      };
    });
    setDirty(true);
  };

  const selectTape = (trackId: string) => {
    if (trackId === selectedId) return;
    if (dirty && !window.confirm('You have unsaved changes for this tape. Switch to another tape and lose them?')) return;
    void loadTrack(trackId);
  };

  const runDetect = async () => {
    if (!draft || !selectedTrack || analyzing) return;
    const hadNames = draft.segments.some((segment) => cleanText(segment.title) || cleanText(segment.artist));
    if (
      hadNames &&
      !window.confirm('Find songs again? Titles and artists you typed are kept only when the number of songs stays the same.')
    ) {
      return;
    }
    const params = { ...draft.params };
    const track = selectedTrack;
    setAnalyzing(true);
    setError('');
    try {
      const result = await api.analyzeTape(scanId, track.id, {
        sensitivity: params.sensitivity,
        minGap: params.minGap,
        minTrack: params.minTrack,
      });
      if (!mountedRef.current) return;
      setAnalysis(result);
      setDraft((previous) => {
        if (!previous) return previous;
        // Use the latest draft so names typed while Muzer was listening are kept.
        let nextSegments = autoSegments(track, result);
        if (result.segments.length === previous.segments.length) {
          nextSegments = nextSegments.map((segment, index) => {
            const old = previous.segments[index];
            return {
              ...segment,
              title: old.title,
              artist: old.artist,
              album: old.album || segment.album,
              year: old.year,
              genre: old.genre,
              trackNumber: old.trackNumber,
              trackTotal: old.trackTotal,
              included: old.included,
            };
          });
        }
        return { ...previous, segments: nextSegments, params: { ...result.params } };
      });
      setDirty(true);
      setLookupFor(null);
      if (result.segments.length === 1) {
        notify('No clear quiet gap was found. The whole tape is shown as one song. You can lower the gap setting or split at the cursor.', 'info');
      } else {
        notify(`Found ${pluralize(result.segments.length, 'song')} on this tape.`, 'success');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'This recording could not be analyzed.');
    } finally {
      if (mountedRef.current) setAnalyzing(false);
    }
  };

  const resetDraft = () => {
    if (!draft || !selectedTrack) return;
    if (!window.confirm('Discard your unsaved changes to this tape?')) return;
    void loadTrack(selectedTrack.id);
  };

  const splitAtPlayhead = () => {
    if (!draft) return;
    const cut = Math.round(playhead * 100) / 100;
    const index = draft.segments.findIndex((segment) => cut >= segment.start + 1 && cut <= segment.end - 1);
    if (index < 0) {
      notify('Move the playhead inside a song first. Leave at least one second on each side of the cut.', 'info');
      return;
    }
    const segment = draft.segments[index];
    const first: TapeSegmentEdit = { ...segment, end: cut };
    const second: TapeSegmentEdit = {
      ...segment,
      id: newSegmentId(),
      start: cut,
      title: '',
      artist: '',
      year: null,
      trackNumber: null,
      trackTotal: null,
      included: true,
    };
    const segments = [...draft.segments];
    segments.splice(index, 1, first, second);
    updateDraft({ segments });
    setLookupFor(null);
    notify(`Split the song at ${formatDuration(cut)}. Name the second part.`, 'info');
  };

  const mergeWithNext = (segmentId: string) => {
    if (!draft) return;
    const index = draft.segments.findIndex((segment) => segment.id === segmentId);
    if (index < 0 || index >= draft.segments.length - 1) return;
    const current = draft.segments[index];
    const next = draft.segments[index + 1];
    const merged: TapeSegmentEdit = { ...current, end: next.end };
    const segments = [...draft.segments];
    segments.splice(index, 2, merged);
    updateDraft({ segments });
    if (lookupFor === next.id) setLookupFor(null);
    notify('Joined the two parts into one song.', 'info');
  };

  const savePlan = () => {
    if (!draft || !selectedTrack) return;
    const included = draft.segments.filter((segment) => segment.included);
    if (included.length === 0 && !draft.keepOriginal) {
      setError('Tick at least one song to include, or turn on “Also keep the full tape”.');
      return;
    }
    const incomplete = included.filter((segment) => missingFields(segment).length > 0);
    if (incomplete.length > 0) {
      setError(
        `${pluralize(incomplete.length, 'included song')} still ${incomplete.length === 1 ? 'needs' : 'need'} a title and an artist. Fill them in, or untick ${incomplete.length === 1 ? 'that song' : 'those songs'}.`,
      );
      return;
    }
    const albumFallback = defaultAlbum(selectedTrack);
    const plan: TapePlanState = {
      ...draft,
      params: { ...draft.params },
      segments: draft.segments.map((segment) => ({
        ...segment,
        title: cleanText(segment.title),
        artist: cleanText(segment.artist),
        album: cleanText(segment.album) || albumFallback,
      })),
    };
    onSavePlan(selectedTrack.id, plan);
    setDraft(plan);
    setDirty(false);
    setError('');
    setLookupFor(null);
    if (included.length === 0) {
      notify(`Saved “${tapeTitle(selectedTrack)}” as one full file in the clean copy.`, 'success');
    } else {
      notify(`Saved ${pluralize(included.length, 'song')} from “${tapeTitle(selectedTrack)}” to the clean copy.`, 'success');
    }
  };

  // ---------- playback ----------
  const pausePlayback = () => {
    clipEndRef.current = null;
    audioRef.current?.pause();
    setPlaying(false);
    setPlayScope(null);
  };

  const playFullTape = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing && playScope === 'full') {
      pausePlayback();
      return;
    }
    clipEndRef.current = null;
    setError('');
    try {
      await audio.play();
      if (!mountedRef.current) return;
      setPlaying(true);
      setPlayScope('full');
    } catch {
      if (mountedRef.current) setError('The browser could not play this recording. Check that the audio file is still in its folder.');
    }
  };

  const playSegment = async (segment: TapeSegmentEdit) => {
    const audio = audioRef.current;
    if (!audio) return;
    const scope = `clip:${segment.id}`;
    if (playing && playScope === scope) {
      pausePlayback();
      return;
    }
    setError('');
    clipEndRef.current = segment.end;
    try {
      audio.currentTime = segment.start;
    } catch {
      // The browser will seek once the file is ready.
    }
    setPlayhead(segment.start);
    try {
      await audio.play();
      if (!mountedRef.current) return;
      setPlaying(true);
      setPlayScope(scope);
    } catch {
      if (mountedRef.current) setError('The browser could not play this recording. Check that the audio file is still in its folder.');
    }
  };

  const onTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const now = audio.currentTime;
    setPlayhead(now);
    if (clipEndRef.current != null && now >= clipEndRef.current - 0.02) {
      clipEndRef.current = null;
      audio.pause();
      setPlaying(false);
      setPlayScope(null);
    }
  };

  const seekTo = (seconds: number) => {
    const audio = audioRef.current;
    const limit = Math.max(0, duration);
    const target = Math.min(limit, Math.max(0, seconds));
    clipEndRef.current = null;
    if (playing && playScope !== 'full') setPlayScope('full');
    if (audio) {
      try {
        audio.currentTime = target;
      } catch {
        // Not ready yet.
      }
    }
    setPlayhead(target);
  };

  const onWaveClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const onWaveKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seekTo(playhead - (event.shiftKey ? 5 : 1));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      seekTo(playhead + (event.shiftKey ? 5 : 1));
    } else if (event.key === ' ') {
      event.preventDefault();
      void playFullTape();
    }
  };

  if (tapes.length === 0) {
    return (
      <div className="view tape-view">
        <header className="page-header">
          <div>
            <span className="eyebrow">Tape Studio</span>
            <h1>Turn old tapes into songs.</h1>
            <p>Muzer can split long tape recordings into separate songs, with a name and artist for each one.</p>
          </div>
        </header>
        <div className="panel empty-state empty-state--large">
          <span className="empty-state__icon empty-state__icon--soft"><CassetteTape size={26} aria-hidden="true" /></span>
          <h2>No tape recordings found in this folder</h2>
          <p>Muzer looks for long recordings, and for files or folders with tape, cassette, reel or side A / B in the name. Add your tape captures to the music folder, then scan again.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="view tape-view">
      <header className="page-header page-header--tapes">
        <div>
          <span className="eyebrow">Tape Studio</span>
          <h1>Turn old tapes into songs.</h1>
          <p>Listen, check the quiet gaps, and give every song a name. Muzer cuts each song into its own tagged track when you make the clean copy. Your recordings are only read.</p>
        </div>
        {draft && selectedTrack && (
          <button type="button" className="button button--primary" onClick={savePlan}>
            <Save size={16} aria-hidden="true" />
            Save to clean copy
          </button>
        )}
      </header>

      {!tapeToolsAvailable && (
        <div className="inline-alert" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>Tape tools need FFmpeg. Install FFmpeg or run “npm install” again so the bundled copy is available. Then restart Muzer.</span>
        </div>
      )}

      <div className="tape-layout">
        <aside className="tape-list" aria-label="Tape recordings">
          <div className="tape-list__head">
            <span className="eyebrow">Tape recordings</span>
            <span className="count-pill">{tapes.length}</span>
          </div>
          <div className="tape-list__items">
            {tapes.map((track) => {
              const plan = savedPlans[track.id];
              const summary = planSummary(track, plan);
              const active = track.id === selectedId;
              return (
                <button
                  key={track.id}
                  type="button"
                  className={`tape-card ${active ? 'is-active' : ''}`}
                  onClick={() => selectTape(track.id)}
                  aria-current={active ? 'true' : undefined}
                >
                  <span className="tape-card__icon"><CassetteTape size={21} aria-hidden="true" /></span>
                  <span className="tape-card__body">
                    <strong>{tapeTitle(track)}</strong>
                    <span className="tape-card__meta">
                      {formatDuration(track.duration)} · {track.format} · {track.channels === 1 ? 'Mono' : 'Stereo'}
                    </span>
                    <span className="tape-card__path" title={track.relPath}>{track.relPath}</span>
                    <span className={`badge badge--${summary.tone} tape-card__status`}>
                      {summary.tone === 'moss' && <Check size={12} aria-hidden="true" />}
                      {summary.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="tape-list__hint">
            <Info size={14} aria-hidden="true" />
            <span>Muzer spots long recordings, and files with “tape”, “cassette”, “reel” or “side A / B” in the name.</span>
          </p>
        </aside>

        <section className="tape-main" aria-label="Tape details">
          {selectedTrack && (
            <div className="tape-title-row">
              <div>
                <span className="eyebrow">Now editing</span>
                <h2>{tapeTitle(selectedTrack)}</h2>
              </div>
              <span className="tape-title-row__meta">
                {selectedTrack.format} · {formatDuration(selectedTrack.duration)} · {selectedTrack.channels === 1 ? 'Mono' : 'Stereo'}
                {selectedTrack.tapeReason ? ` · ${selectedTrack.tapeReason}` : ''}
              </span>
            </div>
          )}

          {error && (
            <div className="inline-alert tape-error" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>{error}</span>
              {selectedTrack && !analyzing && !draft && (
                <button type="button" className="text-link" onClick={() => void loadTrack(selectedTrack.id)}>Try again</button>
              )}
            </div>
          )}

          {analyzing && !draft && (
            <div className="panel tape-loading" aria-live="polite">
              <LoaderCircle size={26} className="spin" aria-hidden="true" />
              <strong>Listening to the recording…</strong>
              <span>Muzer is measuring the loud and quiet parts to find the gaps between songs.</span>
            </div>
          )}

          {draft && analysis && selectedTrack && (
            <>
              <div className="panel tape-wave-panel">
                <div className="tape-transport">
                  <button
                    type="button"
                    className={`button ${playing && playScope === 'full' ? 'button--secondary' : 'button--primary'} button--small`}
                    onClick={() => void playFullTape()}
                  >
                    {playing && playScope === 'full' ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                    {playing && playScope === 'full' ? 'Pause tape' : 'Play tape'}
                  </button>
                  <span className="tape-clock" aria-live="off">
                    <strong>{formatDuration(playhead)}</strong>
                    <span>/ {formatDuration(duration)}</span>
                  </span>
                  <button
                    type="button"
                    className="button button--secondary button--small tape-split-button"
                    onClick={splitAtPlayhead}
                    disabled={!canSplitAtPlayhead}
                    title={canSplitAtPlayhead ? 'Cut a new song boundary at the playhead' : 'Move the playhead inside a song to split it'}
                  >
                    <Scissors size={15} aria-hidden="true" />
                    Split at playhead
                  </button>
                </div>

                <div
                  className="tape-wave"
                  role="slider"
                  tabIndex={0}
                  aria-label="Tape waveform. Click to move the playhead."
                  aria-valuemin={0}
                  aria-valuemax={Math.round(duration * 10) / 10}
                  aria-valuenow={Math.round(playhead * 10) / 10}
                  aria-valuetext={`${formatDuration(playhead)} of ${formatDuration(duration)}`}
                  onClick={onWaveClick}
                  onKeyDown={onWaveKeyDown}
                >
                  <svg viewBox="0 0 1000 132" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                    {waveformBars.map((bar, index) => {
                      const step = 1000 / Math.max(1, waveformBars.length);
                      const height = Math.max(4, bar.height * 122);
                      return (
                        <rect
                          key={index}
                          x={index * step + step * 0.12}
                          y={(132 - height) / 2}
                          width={Math.max(0.8, step * 0.72)}
                          height={height}
                          rx={Math.min(1.5, step * 0.3)}
                          className={`tape-wave__bar tape-wave__bar--${bar.tone}`}
                        />
                      );
                    })}
                  </svg>
                  {selectedSegments.map((segment, index) => {
                    const left = duration > 0 ? Math.max(0, (segment.start / duration) * 100) : 0;
                    const width = duration > 0 ? Math.min(100 - left, Math.max(0, ((segment.end - segment.start) / duration) * 100)) : 0;
                    return (
                      <div
                        key={segment.id}
                        className={`tape-wave__region ${segment.included ? '' : 'is-excluded'} ${playScope === `clip:${segment.id}` ? 'is-playing' : ''}`}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        aria-hidden="true"
                      >
                        {duration > 0 && (segment.end - segment.start) / duration > 0.035 && (
                          <span className="tape-wave__num">{index + 1}</span>
                        )}
                      </div>
                    );
                  })}
                  {duration > 0 && (
                    <div className="tape-wave__playhead" style={{ left: `${Math.min(100, Math.max(0, (playhead / duration) * 100))}%` }} aria-hidden="true" />
                  )}
                </div>
                <div className="tape-wave__ticks" aria-hidden="true">
                  {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
                    <span key={fraction}>{formatDuration(duration * fraction)}</span>
                  ))}
                </div>
                <div className="tape-legend">
                  <span><i className="tape-legend__swatch tape-legend__swatch--song" /> Song in the clean copy</span>
                  <span><i className="tape-legend__swatch tape-legend__swatch--quiet" /> Song left out</span>
                  <span><i className="tape-legend__swatch tape-legend__swatch--gap" /> Quiet gap or tape hiss</span>
                </div>
              </div>

              <div className="panel tape-detective">
                <div className="tape-detective__head">
                  <div>
                    <h3>How should Muzer find the songs?</h3>
                    <p>
                      {analysis.segments.length > 1
                        ? `Found ${pluralize(analysis.segments.length, 'song')}. The gaps are about ${Math.max(0, Math.round(analysis.contrastDb))} dB quieter than the music.`
                        : `No clear gap was found at these settings, so the tape is shown as one song. Lower the shortest gap, or split at the playhead.`}
                    </p>
                  </div>
                  <button type="button" className="button button--secondary button--small" onClick={() => void runDetect()} disabled={analyzing}>
                    {analyzing ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
                    {analyzing ? 'Listening…' : 'Find songs again'}
                  </button>
                </div>
                <div className="tape-detective__controls">
                  <div className="tape-control">
                    <span className="tape-control__label">How many songs?</span>
                    <div className="segmented" role="group" aria-label="Song detection sensitivity">
                      {SENSITIVITY_CHOICES.map((choice) => (
                        <button
                          key={choice.value}
                          type="button"
                          className={draft.params.sensitivity === choice.value ? 'is-active' : ''}
                          aria-pressed={draft.params.sensitivity === choice.value}
                          title={choice.hint}
                          onClick={() => updateDraft({ params: { ...draft.params, sensitivity: choice.value } })}
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="tape-control tape-control--select">
                    <span className="tape-control__label">Shortest quiet gap</span>
                    <select
                      value={draft.params.minGap}
                      onChange={(event) => updateDraft({ params: { ...draft.params, minGap: Number(event.target.value) } })}
                    >
                      {GAP_CHOICES.map((gap) => (
                        <option key={gap} value={gap}>{gap.toFixed(1)} seconds</option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className="panel tape-options">
                <label className="tape-switch">
                  <input
                    type="checkbox"
                    checked={draft.keepOriginal}
                    onChange={(event) => updateDraft({ keepOriginal: event.target.checked })}
                  />
                  <span aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
                  <span className="tape-switch__text">
                    <strong>Also keep the full tape as one file</strong>
                    <em>The original recording is copied into the clean copy as well as the separate songs.</em>
                  </span>
                </label>
                <label className="tape-switch">
                  <input
                    type="checkbox"
                    checked={draft.cleanup}
                    onChange={(event) => updateDraft({ cleanup: event.target.checked })}
                  />
                  <span aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
                  <span className="tape-switch__text">
                    <strong>Reduce tape hiss in the new songs</strong>
                    <em>Applies gentle noise reduction and a soft fade in and out to each cut song. Your recording is not changed.</em>
                  </span>
                </label>
              </div>

              <div className="tape-segments-head">
                <div>
                  <span className="eyebrow">Songs on this tape</span>
                  <h3>
                    {includedCount === 0
                      ? draft.keepOriginal ? 'No separate songs ticked' : 'No songs ticked yet'
                      : `${pluralize(includedCount, 'song')} will go into the clean copy`}
                  </h3>
                </div>
                <span className={`count-pill ${unnamedCount > 0 ? 'count-pill--amber' : ''}`}>
                  {unnamedCount > 0 ? `${unnamedCount} still ${unnamedCount === 1 ? 'needs' : 'need'} a name` : includedCount > 0 ? 'All named' : 'None ticked'}
                </span>
              </div>

              <div className="tape-segments">
                {draft.segments.map((segment, index) => {
                  const missing = missingFields(segment);
                  const clipScope = `clip:${segment.id}`;
                  const isClipPlaying = playing && playScope === clipScope;
                  return (
                    <article
                      key={segment.id}
                      className={`tape-seg ${segment.included ? '' : 'is-excluded'} ${segment.included && missing.length ? 'needs-name' : ''} ${isClipPlaying ? 'is-playing' : ''}`}
                    >
                      <div className="tape-seg__head">
                        <label className="check-control" title={segment.included ? 'Included in the clean copy' : 'Left out of the clean copy'}>
                          <input
                            type="checkbox"
                            checked={segment.included}
                            onChange={(event) => updateSegment(segment.id, { included: event.target.checked })}
                            aria-label={`Include song ${index + 1} in the clean copy`}
                          />
                          <span aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
                        </label>
                        <span className="tape-seg__num">{String(index + 1).padStart(2, '0')}</span>
                        <div className="tape-seg__time">
                          <strong>{formatDuration(segment.start)} – {formatDuration(segment.end)}</strong>
                          <span>{formatDuration(segment.end - segment.start)} long</span>
                        </div>
                        <div className="tape-seg__actions">
                          <button
                            type="button"
                            className={`button button--tiny ${isClipPlaying ? 'button--clay' : 'button--secondary'}`}
                            onClick={() => void playSegment(segment)}
                          >
                            {isClipPlaying ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                            {isClipPlaying ? 'Stop' : 'Play'}
                          </button>
                          <button
                            type="button"
                            className="button button--tiny button--secondary"
                            onClick={() => mergeWithNext(segment.id)}
                            disabled={index === draft.segments.length - 1}
                            title={index === draft.segments.length - 1 ? 'This is the last song on the tape' : 'Join this song with the one after it'}
                          >
                            <Combine size={13} aria-hidden="true" />
                            Merge with next
                          </button>
                        </div>
                      </div>

                      <div className="tape-seg__fields">
                        <label className="tape-field tape-field--title">
                          <span>Song title</span>
                          <input
                            type="text"
                            value={segment.title}
                            onChange={(event) => updateSegment(segment.id, { title: event.target.value })}
                            placeholder="Type the song title"
                            autoComplete="off"
                          />
                        </label>
                        <label className="tape-field">
                          <span>Artist</span>
                          <input
                            type="text"
                            value={segment.artist}
                            onChange={(event) => updateSegment(segment.id, { artist: event.target.value })}
                            placeholder="Who sings it?"
                            autoComplete="off"
                          />
                        </label>
                        <label className="tape-field">
                          <span>Album</span>
                          <input
                            type="text"
                            value={segment.album}
                            onChange={(event) => updateSegment(segment.id, { album: event.target.value })}
                            placeholder="Album name"
                            autoComplete="off"
                          />
                        </label>
                      </div>

                      <div className="tape-seg__foot">
                        {!segment.included ? (
                          <span className="badge badge--muted">Left out of the clean copy</span>
                        ) : missing.length > 0 ? (
                          <span className="badge badge--amber">Add the {missing.join(' and ')}</span>
                        ) : (
                          <span className="badge badge--moss"><Check size={12} aria-hidden="true" /> Ready · track {includedSegments.findIndex((item) => item.id === segment.id) + 1}</span>
                        )}
                        {(segment.year || segment.genre) && (
                          <span className="tape-seg__meta">{[segment.year, segment.genre].filter(Boolean).join(' · ')}</span>
                        )}
                        <button
                          type="button"
                          className="text-link tape-seg__lookup"
                          onClick={() => setLookupFor(lookupFor === segment.id ? null : segment.id)}
                        >
                          <Globe2 size={14} aria-hidden="true" />
                          {lookupFor === segment.id ? 'Close lookup' : 'Look up online'}
                        </button>
                      </div>

                      {lookupFor === segment.id && (
                        <SegmentLookup
                          key={segment.id}
                          segment={segment}
                          onApply={(candidate) => {
                            const current: TrackTags = {
                              title: segment.title,
                              artist: segment.artist,
                              albumArtist: segment.artist,
                              album: segment.album,
                              year: segment.year,
                              trackNumber: segment.trackNumber,
                              trackTotal: segment.trackTotal,
                              discNumber: null,
                              discTotal: null,
                              genre: segment.genre,
                            };
                            const next = fieldsFromCandidate(candidate, current, { kind: 'keep' });
                            updateSegment(segment.id, {
                              title: next.fields.title,
                              artist: next.fields.artist,
                              album: segment.album || next.fields.album,
                              year: next.fields.year,
                              genre: next.fields.genre,
                              trackNumber: next.fields.trackNumber,
                              trackTotal: next.fields.trackTotal,
                            });
                            setLookupFor(null);
                            notify(`Used “${candidate.title}” by ${candidate.artist || 'unknown artist'}.`, 'success');
                          }}
                        />
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="tape-save-bar">
                <div className="tape-save-bar__summary">
                  <Sparkles size={18} aria-hidden="true" />
                  <span>
                    {includedCount > 0
                      ? `${pluralize(includedCount, 'song')} from this tape will be cut as new ${selectedTrack.lossless ? 'FLAC' : 'MP3'} files with their own tags.`
                      : 'The full recording will be copied to the clean copy as it is.'}
                    {draft.cleanup && includedCount > 0 ? ' Hiss reduction is on.' : ''}
                  </span>
                </div>
                <div className="tape-save-bar__buttons">
                  {dirty && (
                    <button type="button" className="button button--ghost" onClick={resetDraft}>
                      <RotateCcw size={15} aria-hidden="true" />
                      Discard changes
                    </button>
                  )}
                  <button type="button" className="button button--primary" onClick={savePlan}>
                    <Save size={16} aria-hidden="true" />
                    Save to clean copy
                  </button>
                </div>
              </div>
            </>
          )}

          {selectedTrack && (
            <audio
              key={selectedTrack.id}
              ref={audioRef}
              src={`/api/scans/${encodeURIComponent(scanId)}/audio/${encodeURIComponent(selectedTrack.id)}`}
              preload="metadata"
              onTimeUpdate={onTimeUpdate}
              onEnded={() => {
                clipEndRef.current = null;
                setPlaying(false);
                setPlayScope(null);
              }}
              onPause={() => {
                clipEndRef.current = null;
                setPlaying(false);
                setPlayScope(null);
              }}
              onError={() => setError('The browser could not load this audio file. Check that it is still in the music folder.')}
            />
          )}
        </section>
      </div>
    </div>
  );
}

interface SegmentLookupProps {
  segment: TapeSegmentEdit;
  onApply: (candidate: LookupCandidate) => void;
}

function SegmentLookup({ segment, onApply }: SegmentLookupProps) {
  const initialQuery = useMemo(() => [segment.title, segment.artist].map(cleanText).filter(Boolean).join(' '), [segment.title, segment.artist]);
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<LookupCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  const runSearch = async (text: string) => {
    const q = cleanText(text);
    if (!q) {
      setError('Type a song title or artist to search.');
      return;
    }
    const request = ++requestRef.current;
    setSearching(true);
    setError('');
    setSearched(false);
    try {
      const response = await api.lookup({ q, manual: true });
      if (request !== requestRef.current) return;
      setResults(response.results.slice(0, 5));
      setSearched(true);
    } catch (err) {
      if (request !== requestRef.current) return;
      setError(err instanceof Error ? err.message : 'Online lookup failed.');
    } finally {
      if (request === requestRef.current) setSearching(false);
    }
  };

  useEffect(() => {
    if (initialQuery) void runSearch(initialQuery);
    // Search once when the lookup panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void runSearch(query);
  };

  return (
    <div className="tape-lookup">
      <form className="tape-lookup__form" onSubmit={submit}>
        <div className="search-box tape-lookup__box">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Type a song title or artist"
            aria-label="Search the music catalog"
          />
        </div>
        <button type="submit" className="button button--secondary button--small" disabled={searching}>
          {searching ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Globe2 size={14} aria-hidden="true" />}
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>
      <p className="tape-lookup__note">Only the text you type is sent to the music catalog. Your audio stays on your computer.</p>
      {error && <div className="inline-alert tape-lookup__error" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></div>}
      {searched && results.length === 0 && !searching && (
        <p className="tape-lookup__empty">No match found. Try a shorter search, or type the details by hand.</p>
      )}
      {results.length > 0 && (
        <ul className="tape-lookup__results">
          {results.map((candidate) => (
            <li key={candidate.id} className="tape-lookup__result">
              <div className="tape-lookup__result-text">
                <strong>{candidate.title}</strong>
                <span>{candidate.artist || 'Unknown artist'}</span>
                <em>
                  {[candidate.album, candidate.year, candidate.sourceLabel].filter(Boolean).join(' · ') || candidate.sourceLabel}
                  {candidate.confidence !== 'relevance' ? ` · ${confidenceLabel(candidate.confidence)}` : ''}
                </em>
              </div>
              <button type="button" className="button button--tiny button--primary" onClick={() => onApply(candidate)}>
                Use
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
