import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Globe2,
  Lock,
  RefreshCw,
  SearchX,
  X,
} from 'lucide-react';
import CoverArt from './CoverArt';
import { api } from '../api';
import type { LookupCandidate, Track } from '../types';
import {
  confidenceLabel,
  displayArtist,
  displayTitle,
  formatDuration,
  hintsForLookup,
  pluralize,
  warningMessages,
  type TrackState,
} from '../lib/metadata';

interface LookupModalProps {
  queue: Track[];
  scanId: string;
  stateById: Record<string, TrackState>;
  onClose: () => void;
  onApply: (selections: Array<{ trackId: string; candidate: LookupCandidate }>) => void;
}

interface LookupRow {
  trackId: string;
  status: 'loading' | 'done' | 'empty' | 'error';
  candidate: LookupCandidate | null;
  selected: boolean;
  error?: string;
}

export default function LookupModal({ queue, scanId, stateById, onClose, onApply }: LookupModalProps) {
  const [rows, setRows] = useState<LookupRow[]>(() =>
    queue.map((track) => ({ trackId: track.id, status: 'loading', candidate: null, selected: false })),
  );
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const index = cursor++;
        if (index >= queue.length) return;
        const track = queue[index];
        await fetchRow(track);
      }
    };
    Promise.all([worker(), worker()]);

    return () => {
      alive.current = false;
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKeyDown);
    };
    // The queue is fixed for the lifetime of this modal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateRow = (trackId: string, patch: Partial<LookupRow>) => {
    if (!alive.current) return;
    setRows((previous) => previous.map((row) => (row.trackId === trackId ? { ...row, ...patch } : row)));
  };

  const fetchRow = async (track: Track) => {
    const state = stateById[track.id];
    if (!state) {
      updateRow(track.id, { status: 'empty', candidate: null, selected: false });
      return;
    }
    const hints = hintsForLookup(track, state.fields);
    if (!hints.title && !hints.artist) {
      updateRow(track.id, { status: 'empty', candidate: null, selected: false });
      return;
    }
    updateRow(track.id, { status: 'loading', error: undefined });
    try {
      const response = await api.lookup({ title: hints.title, artist: hints.artist, album: hints.album, duration: hints.duration });
      if (!alive.current) return;
      const top = response.results[0] || null;
      if (!top) {
        updateRow(track.id, { status: 'empty', candidate: null, selected: false });
        return;
      }
      updateRow(track.id, {
        status: 'done',
        candidate: top,
        selected: top.confidence === 'strong' || top.confidence === 'possible',
      });
    } catch (error) {
      updateRow(track.id, {
        status: 'error',
        candidate: null,
        selected: false,
        error: error instanceof Error ? error.message : 'Online lookup failed.',
      });
    }
  };

  const selectedCount = rows.filter((row) => row.selected && row.candidate).length;
  const loadingCount = rows.filter((row) => row.status === 'loading').length;
  const trackById = useMemo(() => new Map(queue.map((track) => [track.id, track])), [queue]);

  const toggle = (trackId: string, selected: boolean) => {
    setRows((previous) => previous.map((row) => (row.trackId === trackId ? { ...row, selected } : row)));
  };

  const apply = () => {
    const selections = rows
      .filter((row): row is LookupRow & { candidate: LookupCandidate } => row.selected && Boolean(row.candidate))
      .map((row) => ({ trackId: row.trackId, candidate: row.candidate }));
    if (selections.length) onApply(selections);
  };

  return (
    <div className="modal-layer" role="presentation">
      <button type="button" className="modal-backdrop" onClick={onClose} aria-label="Close online lookup" tabIndex={-1} />
      <div className="modal lookup-modal" role="dialog" aria-modal="true" aria-labelledby="lookup-title">
        <header className="lookup-modal__header">
          <span className="lookup-modal__icon"><Globe2 size={23} aria-hidden="true" /></span>
          <div className="lookup-modal__heading">
            <span className="eyebrow">Online lookup</span>
            <h2 id="lookup-title">Find the missing details</h2>
            <p>
              Searching the music catalog for {pluralize(queue.length, 'song')} that still {queue.length === 1 ? 'needs' : 'need'} attention.
              Untick any match that does not look right — you can always edit it by hand in the Library.
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close online lookup">
            <X size={20} />
          </button>
        </header>

        <div className="lookup-modal__progress">
          <span className="lookup-modal__progress-label">
            {loadingCount > 0 ? `Looking up songs · ${rows.length - loadingCount} of ${rows.length} checked` : `${rows.length} of ${rows.length} checked`}
          </span>
          <span className="progress-track progress-track--thin" aria-hidden="true">
            <span className="progress-fill" style={{ width: `${Math.round(((rows.length - loadingCount) / Math.max(1, rows.length)) * 100)}%` }} />
          </span>
        </div>

        <div className="lookup-modal__body">
          {rows.map((row) => {
            const track = trackById.get(row.trackId);
            const state = stateById[row.trackId];
            if (!track || !state) return null;
            const title = displayTitle(track, state.fields);
            const artist = displayArtist(state.fields);
            const warnings = warningMessages(state.issues);
            const candidate = row.candidate;
            return (
              <div key={row.trackId} className="lookup-row">
                <div className="lookup-row__current">
                  <CoverArt src={state.coverUrl} alt={title} seed={track.filename} className="cover--lookup" />
                  <div className="lookup-row__current-text">
                    <strong>{title}</strong>
                    <span>{artist || 'Artist unknown'}</span>
                    <em>{warnings.slice(0, 2).join(' · ') || 'Needs a quick look'}</em>
                  </div>
                </div>

                <span className="lookup-row__arrow" aria-hidden="true"><ArrowRight size={17} /></span>

                <div className="lookup-row__result">
                  {row.status === 'loading' && (
                    <div className="lookup-row__loading" aria-label={`Searching for ${title}`}>
                      <span className="skeleton skeleton--cover" />
                      <span className="lookup-row__loading-lines">
                        <span className="skeleton skeleton--line skeleton--long" />
                        <span className="skeleton skeleton--line skeleton--medium" />
                        <span className="skeleton skeleton--line skeleton--short" />
                      </span>
                    </div>
                  )}

                  {row.status === 'error' && (
                    <div className="lookup-row__problem">
                      <span>{row.error || 'Online lookup failed.'}</span>
                      <button type="button" className="button button--small button--secondary" onClick={() => fetchRow(track)}>
                        <RefreshCw size={14} aria-hidden="true" />
                        Try again
                      </button>
                    </div>
                  )}

                  {row.status === 'empty' && (
                    <div className="lookup-row__problem lookup-row__problem--empty">
                      <SearchX size={18} aria-hidden="true" />
                      <span>No match found. Close this and edit the song by hand in the Library.</span>
                    </div>
                  )}

                  {row.status === 'done' && candidate && (
                    <label className={`lookup-match ${row.selected ? 'is-selected' : ''} ${candidate.confidence === 'weak' ? 'is-weak' : ''}`}>
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(event) => toggle(row.trackId, event.target.checked)}
                        aria-label={`Use the match “${candidate.title}” by ${candidate.artist}`}
                      />
                      <CoverArt src={candidate.coverUrl} alt={`${candidate.title} cover`} seed={candidate.title + candidate.artist} className="cover--match" />
                      <span className="lookup-match__body">
                        <span className="lookup-match__title">
                          <strong>{candidate.title}</strong>
                          <span className={`confidence confidence--${candidate.confidence}`}>{confidenceLabel(candidate.confidence)}</span>
                        </span>
                        <span className="lookup-match__artist">{candidate.artist || 'Unknown artist'}</span>
                        <span className="lookup-match__album">{[candidate.album, candidate.year].filter(Boolean).join(' · ') || 'Album not listed'}</span>
                        <span className="lookup-match__meta">
                          {[
                            candidate.sourceLabel,
                            candidate.trackNumber ? `Track ${candidate.trackNumber}${candidate.trackTotal ? ` of ${candidate.trackTotal}` : ''}` : '',
                            candidate.genre,
                            candidate.durationSec ? formatDuration(candidate.durationSec) : '',
                          ].filter(Boolean).join(' · ')}
                        </span>
                        {candidate.confidence === 'weak' && (
                          <span className="lookup-match__warning">Not a clear match. If you use it, check the details in the Library afterward.</span>
                        )}
                      </span>
                    </label>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <footer className="lookup-modal__footer">
          <span className="lookup-modal__privacy">
            <Lock size={13} aria-hidden="true" />
            Only song text is sent. Your audio stays on your computer.
          </span>
          <div className="lookup-modal__buttons">
            <button type="button" className="button button--ghost" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="button button--primary"
              onClick={apply}
              disabled={loadingCount > 0 || selectedCount === 0}
            >
              {loadingCount > 0
                ? `Looking up… ${rows.length - loadingCount} of ${rows.length}`
                : selectedCount > 0
                  ? `Use ${selectedCount} selected ${selectedCount === 1 ? 'match' : 'matches'}`
                  : 'Select a match to use'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
