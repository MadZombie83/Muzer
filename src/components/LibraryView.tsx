import { usePage } from './usePage';
import { useDeferredValue, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  FileAudio,
  Globe2,
  Lock,
  PackageCheck,
  Search,
  SearchX,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
  X,
} from 'lucide-react';
import CoverArt from './CoverArt';
import MediaIcon from './MediaIcon';
import type { MediaKind, ScanResult, TapePlanState, Track, ViewName } from '../types';
import {
  captureKindOf,
  displayArtist,
  displayTitle,
  formatBitrate,
  formatBytes,
  formatDuration,
  infoMessages,
  MEDIA_KINDS,
  pluralize,
  searchableText,
  stripExtension,
  warningMessages,
} from '../lib/metadata';
import type { TrackState } from '../lib/metadata';

type FilterKey = 'all' | 'attention' | 'edited' | 'good' | 'excluded';
type SortKey = 'folder' | 'title' | 'artist' | 'issues';

interface LibraryViewProps {
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  includedIds: Set<string>;
  editedCount: number;
  autoFillCandidateCount: number;
  totalIncludedCount: number;
  includedSegmentCount: number;
  tapePlans: Record<string, TapePlanState>;
  onOpenTrack: (trackId: string) => void;
  onOpenTape: (trackId: string, kind?: MediaKind) => void;
  onToggleIncluded: (trackId: string, included: boolean) => void;
  onAutoFill: () => void;
  onOpenLookup: () => void;
  onNavigate: (view: ViewName) => void;
}

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All songs' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'good', label: 'Looks good' },
  { key: 'edited', label: 'Edited' },
  { key: 'excluded', label: 'Not exported' },
];

export default function LibraryView({
  scan,
  stateById,
  includedIds,
  editedCount,
  autoFillCandidateCount,
  totalIncludedCount,
  includedSegmentCount,
  tapePlans,
  onOpenTrack,
  onOpenTape,
  onToggleIncluded,
  onAutoFill,
  onOpenLookup,
  onNavigate,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sort, setSort] = useState<SortKey>('folder');

  const tracks = scan.tracks;

  const counts = useMemo(() => {
    const result: Record<FilterKey, number> = { all: tracks.length, attention: 0, good: 0, edited: 0, excluded: 0 };
    for (const track of tracks) {
      const state = stateById[track.id];
      const plan = tapePlans[track.id];
      const split = plan && plan.segments.some((segment) => segment.included) ? plan : null;
      const included = split ? split.keepOriginal : includedIds.has(track.id);
      const attention = included && state.needsAttention;
      if (!included) result.excluded++;
      if (attention) result.attention++;
      if (included && !attention) result.good++;
      if (state.isEdited) result.edited++;
    }
    return result;
  }, [tracks, stateById, includedIds, tapePlans]);

  const includedTracks = useMemo(() => tracks.filter((track) => includedIds.has(track.id)), [tracks, includedIds]);
  const includedBytes = useMemo(() => includedTracks.reduce((sum, track) => sum + track.size, 0), [includedTracks]);

  const deferredQuery = useDeferredValue(query);
  const compare = useMemo(() => new Intl.Collator(undefined, { sensitivity: 'base' }).compare, []);
  const searchIndex = useMemo(() => {
    const index = new Map<string, string>();
    for (const track of tracks) index.set(track.id, searchableText(track, stateById[track.id].fields));
    return index;
  }, [tracks, stateById]);

  const visible = useMemo(() => {
    const terms = deferredQuery.toLowerCase().split(/\s+/).filter(Boolean);
    let list = tracks.filter((track) => {
      const state = stateById[track.id];
      const plan = tapePlans[track.id];
      const split = plan && plan.segments.some((segment) => segment.included) ? plan : null;
      const included = split ? split.keepOriginal : includedIds.has(track.id);
      const attention = included && state.needsAttention;
      if (filter === 'attention' && !attention) return false;
      if (filter === 'good' && !(included && !attention)) return false;
      if (filter === 'edited' && !state.isEdited) return false;
      if (filter === 'excluded' && included) return false;
      if (terms.length) {
        const haystack = searchIndex.get(track.id) ?? '';
        if (!terms.every((term) => haystack.includes(term))) return false;
      }
      return true;
    });
    if (sort !== 'folder') {
      list = [...list].sort((a, b) => {
        const sa = stateById[a.id];
        const sb = stateById[b.id];
        if (sort === 'title') return compare(displayTitle(a, sa.fields), displayTitle(b, sb.fields));
        if (sort === 'artist') {
          const artistDiff = compare(displayArtist(sa.fields) || 'zzz', displayArtist(sb.fields) || 'zzz');
          return artistDiff || compare(displayTitle(a, sa.fields), displayTitle(b, sb.fields));
        }
        const warnA = sa.issues.filter((i) => i.severity === 'warning').length;
        const warnB = sb.issues.filter((i) => i.severity === 'warning').length;
        return Number(sb.needsAttention) - Number(sa.needsAttention) || warnB - warnA || compare(displayTitle(a, sa.fields), displayTitle(b, sb.fields));
      });
    }
    return list;
  }, [tracks, stateById, includedIds, tapePlans, filter, deferredQuery, sort, searchIndex, compare]);

  const visibleView = usePage(visible, 'songs', 100, JSON.stringify([filter,query,sort]));
  const needsLookupCount = counts.attention;

  const resetFilters = () => {
    setFilter('all');
    setQuery('');
    setSort('folder');
  };

  return (
    <div className="view library-view">
      <header className="page-header page-header--library">
        <div>
          <span className="eyebrow">Library</span>
          <h1>Every song, in one place.</h1>
          <p>Search, fix details, and choose which copies belong in the clean copy.</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="button button--secondary"
            onClick={onAutoFill}
            disabled={autoFillCandidateCount === 0}
            title={autoFillCandidateCount === 0 ? 'There are no obvious clues left in the file or folder names.' : 'Fill missing or unclear details using clues from file and folder names.'}
          >
            <WandSparkles size={16} aria-hidden="true" />
            Fill gaps from names
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={onOpenLookup}
            disabled={needsLookupCount === 0}
            title={needsLookupCount === 0 ? 'No included songs need attention right now.' : 'Search music catalogs for songs that still need details.'}
          >
            <Globe2 size={16} aria-hidden="true" />
            {needsLookupCount > 0 ? `Look up ${needsLookupCount === 1 ? '1 song' : `${needsLookupCount} songs`}` : 'Look up online'}
          </button>
          <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
            <PackageCheck size={16} aria-hidden="true" />
            Export clean copy
          </button>
        </div>
      </header>

      {counts.attention > 0 && (
        <div className="library-coach">
          <span className="library-coach__icon"><Sparkles size={17} aria-hidden="true" /></span>
          <p>
            <strong>{pluralize(counts.attention, 'song')} still {counts.attention === 1 ? 'needs' : 'need'} attention.</strong>{' '}
            Use <em>Fill gaps from names</em> for quick wins, then <em>Look up online</em> for the rest. Click any song to edit it by hand.
          </p>
        </div>
      )}

      <div className="panel library-panel">
        <div className="library-toolbar">
          <div className="search-box">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search songs, artists or albums"
              aria-label="Search songs"
            />
            {query && (
              <button type="button" className="search-box__clear" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={15} />
              </button>
            )}
          </div>

          <label className="sort-select">
            <ArrowUpDown size={15} aria-hidden="true" />
            <span className="sr-only">Sort songs</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)} aria-label="Sort songs">
              <option value="folder">Folder order</option>
              <option value="title">Title A–Z</option>
              <option value="artist">Artist A–Z</option>
              <option value="issues">Needs attention first</option>
            </select>
          </label>

          <div className="filter-chips" role="group" aria-label="Filter songs">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`filter-chip ${filter === item.key ? 'is-active' : ''}`}
                onClick={() => setFilter(item.key)}
                aria-pressed={filter === item.key}
              >
                {item.label}
                <span>{counts[item.key]}</span>
              </button>
            ))}
          </div>
        </div>

        {visibleView.nav}
        <div className="track-table" role="table" aria-label="Songs in this folder">
          <div className="track-row track-row--head" role="row">
            <div className="cell cell--check" role="columnheader"><span className="sr-only">In clean copy</span></div>
            <div className="cell cell--song" role="columnheader">Song</div>
            <div className="cell cell--artist" role="columnheader">Artist</div>
            <div className="cell cell--album" role="columnheader">Album</div>
            <div className="cell cell--track" role="columnheader">Track</div>
            <div className="cell cell--status" role="columnheader">Details</div>
            <div className="cell cell--action" role="columnheader"><span className="sr-only">Edit</span></div>
          </div>

          {visible.length === 0 ? (
            <div className="table-empty">
              <span className="table-empty__icon"><SearchX size={24} aria-hidden="true" /></span>
              <h3>No songs match these filters</h3>
              <p>Try a different search or show all songs again.</p>
              <button type="button" className="button button--secondary button--small" onClick={resetFilters}>
                <SlidersHorizontal size={15} aria-hidden="true" />
                Clear search and filters
              </button>
            </div>
          ) : (
            visibleView.page.map((track) => (
              <TrackRow
                key={track.id}
                track={track}
                state={stateById[track.id]}
                included={includedIds.has(track.id)}
                tapePlan={tapePlans[track.id]}
                onOpen={() => (track.tapeCandidate ? onOpenTape(track.id, captureKindOf(track)) : onOpenTrack(track.id))}
                onToggle={(checked) => onToggleIncluded(track.id, checked)}
              />
            ))
          )}
        </div>

        <div className="table-footer">
          <span>
            Matched <strong>{visible.length}</strong> of {pluralize(tracks.length, 'song')}
            {query || filter !== 'all' ? ' with these filters' : ''}
          </span>
          <span className="table-footer__right">
            <Check size={14} aria-hidden="true" />
            <strong>{totalIncludedCount}</strong> in the clean copy
            {includedSegmentCount > 0
              ? <> · {pluralize(includedSegmentCount, 'song')} cut from recordings</>
              : <> · about {formatBytes(includedBytes)}</>}
            {editedCount > 0 && <> · {pluralize(editedCount, 'edit')} saved</>}
          </span>
        </div>
      </div>
    </div>
  );
}

interface TrackRowProps {
  track: Track;
  state: TrackState;
  included: boolean;
  tapePlan?: TapePlanState;
  onOpen: () => void;
  onToggle: (checked: boolean) => void;
}

function TrackRow({ track, state, included: baseIncluded, tapePlan, onOpen, onToggle }: TrackRowProps) {
  const title = displayTitle(track, state.fields);
  const artist = displayArtist(state.fields);
  const warnings = warningMessages(state.issues);
  const optional = infoMessages(state.issues)
    .map((message) => message.replace(/^Add\s+/i, '').replace(/^./, (char) => char.toLowerCase()))
    .slice(0, 2);
  const splitSegments = tapePlan ? tapePlan.segments.filter((segment) => segment.included) : [];
  const split = splitSegments.length > 0 ? tapePlan : undefined;
  const included = split ? Boolean(split.keepOriginal) : baseIncluded;
  const attention = included && state.needsAttention;
  const captureInfo = track.tapeCandidate ? MEDIA_KINDS[captureKindOf(track)] : null;
  const captureName = captureInfo?.singular ?? 'recording';
  const actionLabel = captureInfo ? captureInfo.openAction : attention ? 'Fix' : 'Edit';

  let detailText = '';
  if (split) {
    detailText = `${split.keepOriginal ? `Full ${captureName} kept as well` : `Original ${captureName} stays out; its songs go in`}${split.keepOriginal && attention ? ` · The full ${captureName} still needs details` : ''}`;
  } else if (!included) {
    detailText = warnings.length ? `Left out · ${warnings[0]}` : 'Left out of the clean copy';
  } else if (warnings.length) {
    detailText = `${captureInfo ? `${captureInfo.badgeLabel} · ` : ''}${warnings.slice(0, 2).join(' · ')}`;
  } else if (captureInfo) {
    detailText = `${captureInfo.badgeLabel} · open ${captureInfo.studioLabel} to split it into songs`;
  } else if (optional.length) {
    detailText = `Optional: ${optional.join(', ')}`;
  } else {
    detailText = 'All key details are present';
  }

  const trackLine = state.fields.trackNumber
    ? `${state.fields.discNumber && state.fields.discNumber > 1 ? `Disc ${state.fields.discNumber} · ` : ''}Track ${state.fields.trackNumber}${state.fields.trackTotal ? ` of ${state.fields.trackTotal}` : ''}`
    : 'No track no.';
  const formatLine = [track.format, formatBitrate(track.bitrate), formatDuration(track.duration)].join(' · ');

  return (
    <div
      className={`track-row ${included ? '' : 'is-excluded'} ${attention ? 'needs-attention' : ''} ${state.isEdited ? 'is-edited' : ''}`}
      role="row"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      aria-label={`${title}. ${included ? 'In clean copy' : 'Not in clean copy'}. ${attention ? 'Needs attention.' : ''}`}
    >
      <div className="cell cell--check" role="cell" onClick={(event) => event.stopPropagation()}>
        <label
          className="check-control"
          title={
            split
              ? split.keepOriginal ? `The full ${captureName} is kept as well as its songs` : `Only the split songs go in the clean copy. Change this in ${captureInfo?.studioLabel ?? 'the studio'}.`
              : included ? 'Included in the clean copy' : 'Left out of the clean copy'
          }
        >
          <input
            type="checkbox"
            checked={included}
            disabled={Boolean(split)}
            onChange={(event) => onToggle(event.target.checked)}
            aria-label={`Include ${title} in the clean copy`}
          />
          <span aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
        </label>
      </div>

      <div className="cell cell--song" role="cell">
        <CoverArt src={state.coverUrl} alt={title} seed={track.filename} className="cover--thumb" />
        <div className="song-info">
          <strong title={title}>
            {title}
            {!state.fields.title && <em className="song-info__fallback"> (from file name)</em>}
          </strong>
          <span className="song-path" title={track.relPath}>{track.relPath}</span>
        </div>
      </div>

      <div className="cell cell--artist" role="cell" data-label="Artist">
        {artist ? <span>{artist}</span> : <span className="muted-dash">Unknown artist</span>}
      </div>

      <div className="cell cell--album" role="cell" data-label="Album">
        {state.fields.album && !/^(unknown( album)?|album)$/i.test(state.fields.album.trim()) ? (
          <span>{state.fields.album}</span>
        ) : (
          <span className="muted-dash">No album</span>
        )}
      </div>

      <div className="cell cell--track" role="cell" data-label="Track">
        <strong className={state.fields.trackNumber ? '' : 'muted-dash'}>{trackLine}</strong>
        <span>{formatLine}</span>
      </div>

      <div className="cell cell--status" role="cell" data-label="Details">
        <div className="badge-row">
          {split && (
            <span className="badge badge--blue">
              <MediaIcon kind={captureKindOf(track)} size={12} aria-hidden />
              Split into {pluralize(splitSegments.length, 'song')}{split.keepOriginal ? ` + full ${captureName}` : ''}
            </span>
          )}
          {!split && !included && <span className="badge badge--muted">Not in clean copy</span>}
          {included && attention && <span className="badge badge--amber">Needs details</span>}
          {included && !attention && !split && <span className="badge badge--moss">Looks good</span>}
          {!split && track.tapeCandidate && captureInfo && <span className="badge badge--muted"><MediaIcon kind={captureKindOf(track)} size={12} aria-hidden /> {captureInfo.badgeLabel}</span>}
          {track.drmProtected && (
            <span className="badge badge--amber" title={track.drmReason || 'DRM-protected M4P. Use a DRM-free copy for conversion.'}>
              <Lock size={12} aria-hidden="true" /> Protected M4P
            </span>
          )}
          {track.ext === 'm4p' && !track.drmProtected && (
            <span className="badge badge--blue"><FileAudio size={12} aria-hidden="true" /> M4P · DRM-free</span>
          )}
          {state.isEdited && <span className="badge badge--blue">Edited</span>}
        </div>
        <span className="status-detail">{detailText}</span>
      </div>

      <div className="cell cell--action" role="cell" onClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className={`button button--tiny ${attention ? 'button--clay' : 'button--secondary'}`}
          onClick={onOpen}
          aria-label={`${actionLabel} ${title}`}
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
}
