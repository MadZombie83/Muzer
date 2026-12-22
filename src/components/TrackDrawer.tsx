import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Check,
  ChevronRight,
  ImageUp,
  Lightbulb,
  Lock,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import AudioPlayer from './AudioPlayer';
import CoverArt from './CoverArt';
import { api } from '../api';
import type { CoverEdit, LookupCandidate, Track, TrackEdit, ToastTone } from '../types';
import {
  cleanText,
  confidenceLabel,
  coverEqual,
  coverUrlFor,
  draftFromFields,
  fieldsEqual,
  fieldsFromCandidate,
  fieldsFromDraft,
  formatBitrate,
  formatDuration,
  hintsForLookup,
  isPlaceholderAlbum,
  isPlaceholderArtist,
  isValidYear,
  normalizeEdit,
  stripExtension,
  titleProblem,
  validateDraft,
  type FieldDraft,
  type TrackState,
} from '../lib/metadata';

interface TrackDrawerProps {
  scanId: string;
  track: Track;
  state: TrackState;
  hasNextAttention: boolean;
  onClose: () => void;
  onSave: (edit: TrackEdit | null, goNext: boolean) => void;
  notify: (message: string, tone?: ToastTone) => void;
}

type HintField = 'title' | 'artist' | 'album' | 'year' | 'trackNumber';

export default function TrackDrawer({ scanId, track, state, hasNextAttention, onClose, onSave, notify }: TrackDrawerProps) {
  const initialDraft = useMemo(() => draftFromFields(state.fields), [state.fields]);
  const [draft, setDraft] = useState<FieldDraft>(initialDraft);
  const [cover, setCover] = useState<CoverEdit>(state.cover);
  const [source, setSource] = useState<string | undefined>(state.source);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const [coverError, setCoverError] = useState('');

  const hints = useMemo(() => hintsForLookup(track, state.fields), [track, state.fields]);
  const initialSearch = useMemo(() => {
    const generated = [hints.artist, hints.title].filter(Boolean).join(' ');
    return generated || cleanText(state.fields.title) || stripExtension(track.filename).replace(/_/g, ' ');
  }, [hints, state.fields.title, track.filename]);

  const [searchText, setSearchText] = useState(initialSearch);
  const [candidates, setCandidates] = useState<LookupCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const searchRequest = useRef(0);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const validation = validateDraft(draft);
  const draftFields = fieldsFromDraft(draft);
  const draftCoverPreview = coverUrlFor(scanId, track, cover);
  const titleForHeader = cleanText(draft.title) || stripExtension(track.filename).replace(/_/g, ' ');
  const artistForHeader = isPlaceholderArtist(draft.artist) ? '' : cleanText(draft.artist);
  const hasUnsaved = !fieldsEqual(draftFields, state.fields) || !coverEqual(cover, state.cover);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Search once when the panel opens, using the best title and artist we know.
  useEffect(() => {
    if (!hints.title && !hints.artist) return;
    let cancelled = false;
    const requestId = ++searchRequest.current;
    setSearching(true);
    setSearchError('');
    api.lookup({ title: hints.title, artist: hints.artist, album: hints.album, duration: hints.duration })
      .then((response) => {
        if (cancelled || requestId !== searchRequest.current) return;
        setCandidates(response.results.slice(0, 5));
      })
      .catch((error: unknown) => {
        if (cancelled || requestId !== searchRequest.current) return;
        setSearchError(error instanceof Error ? error.message : 'Online lookup failed.');
      })
      .finally(() => {
        if (!cancelled && requestId === searchRequest.current) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
    // Intentionally runs only when a new song panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const requestClose = () => {
    if (hasUnsaved) {
      const leave = window.confirm('Close this song without saving your changes?');
      if (!leave) return;
    }
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const updateField = (key: keyof FieldDraft, value: string) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setAppliedId(null);
    setSource(undefined);
  };

  const applyHint = (key: HintField) => {
    const value = hintFor(key);
    if (value) updateField(key, value);
  };

  const hintFor = (key: HintField): string => {
    const guess = track.guessed[key];
    if (guess == null || cleanText(String(guess)) === '') return '';
    const guessText = String(guess);
    const current = draft[key].trim();
    if (key === 'title' && titleProblem(current) && guessText !== current) return guessText;
    if (key === 'artist' && isPlaceholderArtist(current) && guessText !== current) return guessText;
    if (key === 'album' && isPlaceholderAlbum(current) && guessText !== current) return guessText;
    if (key === 'year' && !isValidYear(current) && guessText !== current) return guessText;
    if (key === 'trackNumber' && !current && guessText !== current) return guessText;
    return '';
  };

  const submitSearch = async (event: FormEvent) => {
    event.preventDefault();
    const query = searchText.trim();
    if (!query) {
      setSearchError('Type a song title or artist to search.');
      return;
    }
    const requestId = ++searchRequest.current;
    setSearching(true);
    setSearchError('');
    try {
      const response = await api.lookup({ q: query, manual: true });
      if (requestId !== searchRequest.current) return;
      setCandidates(response.results.slice(0, 6));
    } catch (error) {
      if (requestId !== searchRequest.current) return;
      setCandidates([]);
      setSearchError(error instanceof Error ? error.message : 'Online lookup failed.');
    } finally {
      if (requestId === searchRequest.current) setSearching(false);
    }
  };

  const applyCandidate = (candidate: LookupCandidate) => {
    const next = fieldsFromCandidate(candidate, draftFields, cover);
    setDraft(draftFromFields(next.fields));
    setCover(next.cover);
    setSource(candidate.sourceLabel);
    setAppliedId(candidate.id);
    setCoverError('');
  };

  const handleUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
      setCoverError('Choose a JPEG or PNG image for the cover.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setCoverError('Choose an image smaller than 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      if (!result.startsWith('data:image/')) {
        setCoverError('That image could not be read.');
        return;
      }
      setCover({ kind: 'data', dataUrl: result, format: file.type === 'image/png' ? 'image/png' : 'image/jpeg' });
      setCoverError('');
      setSource(undefined);
      setAppliedId(null);
    };
    reader.onerror = () => setCoverError('That image could not be read.');
    reader.readAsDataURL(file);
  };

  const save = (goNext: boolean) => {
    if (Object.keys(validation).length > 0) {
      notify('Check the highlighted fields before saving.', 'error');
      return;
    }
    const edit = normalizeEdit(track, draftFields, cover, source);
    onSave(edit, goNext);
  };

  return (
    <div className="drawer-layer" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={requestClose} aria-label="Close song details" tabIndex={-1} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <header className="drawer__header">
          <div>
            <span className="eyebrow">Song details</span>
            <h2 id="drawer-title">{titleForHeader}</h2>
          </div>
          <button type="button" className="icon-button" onClick={requestClose} aria-label="Close song details">
            <X size={20} />
          </button>
        </header>

        <div className="drawer__scroll">
          <section className="drawer-hero">
            <CoverArt src={draftCoverPreview} alt={titleForHeader} seed={track.filename} className="cover--drawer" />
            <div className="drawer-hero__info">
              <h3>{titleForHeader}</h3>
              <p>{artistForHeader || 'Artist not set yet'}</p>
              <AudioPlayer src={`/api/scans/${encodeURIComponent(scanId)}/audio/${encodeURIComponent(track.id)}`} label={titleForHeader} />
              <div className="drawer-hero__file">
                {track.format} · {formatBitrate(track.bitrate)} · {formatDuration(track.duration)}
                {track.lossless && ' · Lossless'}
              </div>
              <div className="cover-actions">
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={handleUpload}
                  className="sr-only"
                  aria-label="Upload cover art"
                />
                <button type="button" className="mini-action" onClick={() => fileInput.current?.click()}>
                  <ImageUp size={14} aria-hidden="true" />
                  Upload cover
                </button>
                {cover.kind !== 'keep' && track.coverKey && (
                  <button
                    type="button"
                    className="mini-action"
                    onClick={() => {
                      setCover({ kind: 'keep' });
                      setCoverError('');
                      setSource(undefined);
                    }}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Use original cover
                  </button>
                )}
                {cover.kind !== 'none' && (track.coverKey || cover.kind === 'url' || cover.kind === 'data') && (
                  <button
                    type="button"
                    className="mini-action mini-action--danger"
                    onClick={() => {
                      setCover({ kind: 'none' });
                      setCoverError('');
                      setSource(undefined);
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Remove cover
                  </button>
                )}
                {cover.kind === 'none' && (
                  <button
                    type="button"
                    className="mini-action"
                    onClick={() => {
                      setCover({ kind: 'keep' });
                      setCoverError('');
                    }}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Undo remove
                  </button>
                )}
              </div>
              {coverError && <div className="cover-error" role="alert">{coverError}</div>}
            </div>
          </section>

          <section className="drawer-section" aria-labelledby="drawer-tags-title">
            <div className="drawer-section__head">
              <div>
                <h3 id="drawer-tags-title">Tags</h3>
                <p>These details are saved into the clean copy of this song.</p>
              </div>
              {source && (
                <span className="source-pill"><Check size={13} aria-hidden="true" /> Details from {source}</span>
              )}
            </div>

            <div className="form-grid">
              <Field
                id="field-title"
                label="Title"
                className="field--span-4"
                value={draft.title}
                onChange={(value) => updateField('title', value)}
                placeholder="Song title"
                hint={hintFor('title')}
                onUseHint={() => applyHint('title')}
              />
              <Field
                id="field-artist"
                label="Artist"
                className="field--span-4"
                value={draft.artist}
                onChange={(value) => updateField('artist', value)}
                placeholder="Who sings or plays it?"
                hint={hintFor('artist')}
                onUseHint={() => applyHint('artist')}
              />
              <Field
                id="field-album"
                label="Album"
                className="field--span-3"
                value={draft.album}
                onChange={(value) => updateField('album', value)}
                placeholder="Album name"
                hint={hintFor('album')}
                onUseHint={() => applyHint('album')}
              />
              <Field
                id="field-year"
                label="Year"
                className="field--span-1"
                value={draft.year}
                onChange={(value) => updateField('year', value)}
                placeholder="1967"
                inputMode="numeric"
                error={validation.year}
                hint={hintFor('year')}
                onUseHint={() => applyHint('year')}
              />
              <Field
                id="field-album-artist"
                label="Album artist"
                className="field--span-2"
                value={draft.albumArtist}
                onChange={(value) => updateField('albumArtist', value)}
                placeholder="Often the same as artist"
              />
              <Field
                id="field-genre"
                label="Genre"
                className="field--span-2"
                value={draft.genre}
                onChange={(value) => updateField('genre', value)}
                placeholder="Jazz, Rock, Soul…"
              />
              <Field
                id="field-track-number"
                label="Track no."
                className="field--span-1"
                value={draft.trackNumber}
                onChange={(value) => updateField('trackNumber', value)}
                placeholder="1"
                inputMode="numeric"
                error={validation.trackNumber}
                hint={hintFor('trackNumber')}
                onUseHint={() => applyHint('trackNumber')}
              />
              <Field
                id="field-track-total"
                label="Of"
                className="field--span-1"
                value={draft.trackTotal}
                onChange={(value) => updateField('trackTotal', value)}
                placeholder="12"
                inputMode="numeric"
                error={validation.trackTotal}
              />
              <Field
                id="field-disc-number"
                label="Disc no."
                className="field--span-1"
                value={draft.discNumber}
                onChange={(value) => updateField('discNumber', value)}
                placeholder="1"
                inputMode="numeric"
                error={validation.discNumber}
              />
              <Field
                id="field-disc-total"
                label="Of"
                className="field--span-1"
                value={draft.discTotal}
                onChange={(value) => updateField('discTotal', value)}
                placeholder="1"
                inputMode="numeric"
                error={validation.discTotal}
              />
            </div>
          </section>

          <section className="drawer-section drawer-section--lookup" aria-labelledby="drawer-lookup-title">
            <div className="drawer-section__head">
              <div>
                <h3 id="drawer-lookup-title">Look up online</h3>
                <p>Search a music catalog and use the details that fit this song.</p>
              </div>
              <span className="provider-pill">Apple iTunes · Deezer</span>
            </div>

            <form className="lookup-search" onSubmit={submitSearch}>
              <Search size={17} aria-hidden="true" />
              <input
                type="text"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Song title and artist"
                aria-label="Search music catalogs"
                spellCheck={false}
              />
              <button type="submit" className="button button--secondary button--small" disabled={searching}>
                {searching ? 'Searching…' : 'Search'}
              </button>
            </form>

            {searchError && (
              <div className="inline-alert" role="alert">
                <span>{searchError}</span>
              </div>
            )}

            {searching && (
              <div className="candidate-skeletons" aria-label="Searching music catalogs">
                <div className="candidate-skeleton" />
                <div className="candidate-skeleton" />
              </div>
            )}

            {!searching && !searchError && candidates.length === 0 && (
              <div className="lookup-empty">
                <Search size={18} aria-hidden="true" />
                <p>No matches came back. Try adding the artist name, or fill in the fields above by hand.</p>
              </div>
            )}

            {!searching && candidates.length > 0 && (
              <div className="candidate-list">
                {candidates.map((candidate, index) => (
                  <article key={candidate.id} className={`candidate-card ${appliedId === candidate.id ? 'is-applied' : ''}`}>
                    <CoverArt
                      src={candidate.coverUrl}
                      alt={`${candidate.title} cover`}
                      seed={candidate.title + candidate.artist}
                      className="cover--candidate"
                    />
                    <div className="candidate-card__body">
                      <div className="candidate-card__title">
                        <strong>{candidate.title}</strong>
                        {appliedId === candidate.id && <span className="mini-tag mini-tag--moss"><Check size={12} aria-hidden="true" /> Used</span>}
                      </div>
                      <span className="candidate-card__artist">{candidate.artist || 'Unknown artist'}</span>
                      <span className="candidate-card__album">
                        {[candidate.album, candidate.year].filter(Boolean).join(' · ') || 'Album not listed'}
                      </span>
                      <span className="candidate-card__meta">
                        {[
                          candidate.sourceLabel,
                          candidate.trackNumber ? `Track ${candidate.trackNumber}${candidate.trackTotal ? ` of ${candidate.trackTotal}` : ''}` : '',
                          candidate.genre,
                          candidate.durationSec ? formatDuration(candidate.durationSec) : '',
                        ].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <div className="candidate-card__side">
                      {candidate.confidence !== 'relevance' && (
                        <span className={`confidence confidence--${candidate.confidence}`}>
                          {index === 0 ? confidenceLabel(candidate.confidence) : `${confidenceLabel(candidate.confidence)}`}
                        </span>
                      )}
                      <button type="button" className="button button--small button--secondary" onClick={() => applyCandidate(candidate)}>
                        {appliedId === candidate.id ? 'Use again' : 'Use details'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <p className="lookup-privacy">
              <Lock size={12} aria-hidden="true" />
              Only the words in the search box are sent to the catalog. Your audio is never uploaded.
            </p>
          </section>
        </div>

        <footer className="drawer__footer">
          <button type="button" className="button button--ghost" onClick={requestClose}>
            Cancel
          </button>
          <div className="drawer__footer-right">
            {hasNextAttention && (
              <button type="button" className="button button--secondary" onClick={() => save(false)}>
                Save &amp; close
              </button>
            )}
            <button type="button" className="button button--primary" onClick={() => save(hasNextAttention)}>
              {hasNextAttention ? 'Save & next song' : 'Save details'}
              {hasNextAttention && <ChevronRight size={17} aria-hidden="true" />}
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputMode?: 'text' | 'numeric';
  error?: string;
  hint?: string;
  onUseHint?: () => void;
}

function Field({ id, label, value, onChange, placeholder, className = '', inputMode, error, hint, onUseHint }: FieldProps) {
  return (
    <div className={`field ${className} ${error ? 'is-invalid' : ''} ${hint ? 'has-hint' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
      />
      {error && <span className="field__error" id={`${id}-error`}>{error}</span>}
      {hint && onUseHint && (
        <div className="field-hint" id={`${id}-hint`}>
          <Lightbulb size={12} aria-hidden="true" />
          <span>Suggested:</span>
          <button type="button" onClick={onUseHint} title={`Use “${hint}”`}>
            Use “{hint}”
          </button>
        </div>
      )}
    </div>
  );
}
