import { usePage } from './usePage';
import { useMemo } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Disc3,
  Folder,
  FolderCheck,
  Layers3,
  Repeat2,
  ShieldCheck,
  Sparkles,
  Waves,
} from 'lucide-react';
import CoverArt from './CoverArt';
import type { ExactDuplicateGroup, FolderGroup, ScanResult, SimilarGroup, ViewName } from '../types';
import {
  displayArtist,
  displayFolder,
  displayTitle,
  formatBitrate,
  formatBytes,
  formatDuration,
  isPlaceholderAlbum,
  pluralize,
  titleProblem,
} from '../lib/metadata';
import type { TrackState } from '../lib/metadata';

interface DuplicatesViewProps {
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  includedIds: Set<string>;
  includedCount: number;
  keeperByHash: Record<string, string>;
  similarChoices: Record<string, string | null>;
  audioChoiceCount: number;
  audioExcludedCount: number;
  soundExcludedIds: Set<string>;
  onKeepCopy: (hash: string, trackId: string) => void;
  onKeepFolder: (group: FolderGroup, folder: string) => void;
  onChooseSimilar: (groupId: string, hash: string | null) => void;
  onNavigate: (view: ViewName) => void;
}

export default function DuplicatesView({
  scan,
  stateById,
  includedIds,
  includedCount,
  keeperByHash,
  similarChoices,
  audioChoiceCount,
  audioExcludedCount,
  soundExcludedIds,
  onKeepCopy,
  onKeepFolder,
  onChooseSimilar,
  onNavigate,
}: DuplicatesViewProps) {
  const duplicateFoldersView = usePage(scan.duplicateFolders, 'folder groups', 20);
  const duplicateGroupsView = usePage(scan.duplicateGroups, 'exact groups', 20);
  const similarGroupsView = usePage(scan.similarGroups, 'possible groups', 20);
  const trackById = useMemo(() => new Map(scan.tracks.map((track) => [track.id, track])), [scan.tracks]);
  const exactByHash = useMemo(() => new Map(scan.duplicateGroups.map((group) => [group.hash, group])), [scan.duplicateGroups]);

  const excludedTracks = scan.tracks.filter((track) => !includedIds.has(track.id));
  const excludedBytes = excludedTracks.reduce((sum, track) => sum + track.size, 0);
  const hasAnything = scan.duplicateGroups.length > 0 || scan.similarGroups.length > 0 || scan.duplicateFolders.length > 0;

  const keeperFor = (trackId: string): string | null => {
    const track = trackById.get(trackId);
    if (!track) return null;
    const keeper = keeperByHash[track.hash] || exactByHash.get(track.hash)?.keeperId || track.id;
    return includedIds.has(keeper) ? keeper : null;
  };

  return (
    <div className="view duplicates-view">
      <header className="page-header">
        <div>
          <span className="eyebrow">Duplicates</span>
          <h1>Keep the best copy, leave the rest.</h1>
          <p>Copies left out stay safe in their original folders. They are simply skipped when Muzer makes the clean copy.</p>
        </div>
        <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
          Continue to export
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </header>

      {audioChoiceCount > 0 && (
        <div className="inline-note inline-note--soft dup-audio-note dup-audio-active">
          <Waves size={16} aria-hidden="true" />
          <span>
            <strong>{pluralize(audioChoiceCount, 'Waveforms match', 'Waveforms matches')} decided.</strong>{' '}
            {audioExcludedCount > 0 ? `${pluralize(audioExcludedCount, 'song is', 'songs are')} kept out by Waveforms choices. ` : ''}
            Changing an exact copy, folder or version on this page resets the audio match it touches.{' '}
            <button type="button" className="text-link" onClick={() => onNavigate('waveforms')}>Review in Waveforms</button>
          </span>
        </div>
      )}
      <div className="inline-note inline-note--soft dup-audio-note">
        <Waves size={16} aria-hidden="true" />
        <span>
          This page lists byte-for-byte copies. To check whether the same sound is saved in another format or bitrate, use{' '}
          <button type="button" className="text-link" onClick={() => onNavigate('waveforms')}>Waveforms</button>.
        </span>
      </div>

      <div className="dup-summary">
        <div className="dup-summary__item">
          <span className="dup-summary__icon dup-summary__icon--clay"><Copy size={18} aria-hidden="true" /></span>
          <div>
            <strong>{pluralize(excludedTracks.length, 'copy', 'copies')} left out</strong>
            <span>{formatBytes(excludedBytes)} stays out of the clean copy right now</span>
          </div>
        </div>
        <div className="dup-summary__item">
          <span className="dup-summary__icon dup-summary__icon--amber"><Folder size={18} aria-hidden="true" /></span>
          <div>
            <strong>{pluralize(scan.duplicateFolders.length, 'duplicate folder group')}</strong>
            <span>{scan.duplicateFolders.length === 0 ? 'No folders mostly repeat each other' : 'Folders that mostly repeat the same songs'}</span>
          </div>
        </div>
        <div className="dup-summary__item">
          <span className="dup-summary__icon dup-summary__icon--blue"><Repeat2 size={18} aria-hidden="true" /></span>
          <div>
            <strong>{pluralize(scan.similarGroups.length, 'possible duplicate')}</strong>
            <span>Same song, different audio quality or length</span>
          </div>
        </div>
      </div>

      {!hasAnything && (
        <div className="panel empty-state empty-state--large">
          <span className="empty-state__icon empty-state__icon--success"><Check size={26} aria-hidden="true" /></span>
          <h2>No duplicates here — that is tidy.</h2>
          <p>Every song in this folder appears to be unique. You can head straight to the export step.</p>
          <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
            Make a clean copy
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {scan.duplicateFolders.length > 0 && (
        <section className="dup-section" aria-labelledby="dup-folders-title">
          <div className="dup-section__head">
            <div>
              <span className="eyebrow">Step one</span>
              <h2 id="dup-folders-title">Duplicate folders</h2>
              <p>These folders share many of the same files. Choose which folder should win where they overlap.</p>
            </div>
          </div>

          {duplicateFoldersView.nav}
          <div className="folder-compare-grid">
            {duplicateFoldersView.page.map((group) => {
              const hashesByMember = new Map<string, Set<string>>();
              for (const member of group.members) {
                const set = new Set<string>();
                for (const id of member.trackIds) {
                  const track = trackById.get(id);
                  if (track) set.add(track.hash);
                }
                hashesByMember.set(member.folder, set);
              }
              let activeMember = group.members[0];
              let bestScore = -1;
              for (const member of group.members) {
                let kept = 0;
                for (const id of member.trackIds) {
                  if (keeperFor(id) === id) kept++;
                }
                if (kept > bestScore || (kept === bestScore && member.uniqueHashes > activeMember.uniqueHashes)) {
                  bestScore = kept;
                  activeMember = member;
                }
              }
              const activeHashes = hashesByMember.get(activeMember.folder) || new Set<string>();

              return (
                <article key={group.id} className="panel folder-compare">
                  <div className="folder-compare__head">
                    <span className="folder-compare__icon"><Layers3 size={20} aria-hidden="true" /></span>
                    <div className="folder-compare__title">
                      <h3>{group.name}</h3>
                      <p>
                        {pluralize(group.members.length, 'folder')} · {pluralize(group.duplicateFiles, 'overlapping file')} · {formatBytes(group.wastedBytes)} repeated
                      </p>
                    </div>
                    <span className="badge badge--moss"><FolderCheck size={13} aria-hidden="true" /> Keeping {activeMember.label}</span>
                  </div>

                  <div className="folder-options" role="radiogroup" aria-label={`Choose which folder to keep for ${group.name}`}>
                    {group.members.map((member) => {
                      const isActive = member.folder === activeMember.folder;
                      const memberHashes = hashesByMember.get(member.folder) || new Set<string>();
                      let shared = 0;
                      for (const hash of memberHashes) if (activeHashes.has(hash)) shared++;
                      const percent = Math.round((shared / Math.max(1, member.uniqueHashes)) * 100);
                      const isSuggested = member.folder === group.keeperFolder;
                      return (
                        <label key={member.folder} className={`folder-option ${isActive ? 'is-selected' : ''}`}>
                          <input
                            type="radio"
                            name={`folder-${group.id}`}
                            checked={isActive}
                            onChange={() => onKeepFolder(group, member.folder)}
                          />
                          <span className="radio-mark" aria-hidden="true" />
                          <span className="folder-option__icon"><Folder size={19} aria-hidden="true" /></span>
                          <span className="folder-option__body">
                            <span className="folder-option__title">
                              <strong>{member.label}</strong>
                              {isSuggested && <em className="mini-tag mini-tag--moss">Suggested</em>}
                              {isActive && <em className="mini-tag mini-tag--ink">Keeping</em>}
                            </span>
                            <span className="folder-option__path">{member.folder === '.' ? scan.rootName : member.folder}</span>
                            <span className="folder-option__meta">
                              {isActive
                                ? `${pluralize(member.uniqueHashes, 'different song')} · ${pluralize(member.trackIds.length, 'file')}`
                                : `${shared} of ${member.uniqueHashes} songs also in ${activeMember.label}`}
                            </span>
                            <span className="overlap-bar" aria-hidden="true">
                              <span style={{ width: `${isActive ? 100 : percent}%` }} />
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  <p className="folder-compare__note">
                    <ShieldCheck size={15} aria-hidden="true" />
                    Songs that exist only in another folder still go into the clean copy. Only overlapping copies are left out.
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {scan.duplicateGroups.length > 0 && (
        <section className="dup-section" aria-labelledby="dup-exact-title">
          <div className="dup-section__head">
            <div>
              <span className="eyebrow">{scan.duplicateFolders.length > 0 ? 'Step two' : 'Exact copies'}</span>
              <h2 id="dup-exact-title">Exact copies</h2>
              <p>These files are byte-for-byte identical. Pick the copy with the folder and file name you like best; the others stay out.</p>
            </div>
            <span className="count-pill">{scan.duplicateGroups.length} groups</span>
          </div>

          {duplicateGroupsView.nav}
          <div className="exact-grid">
            {duplicateGroupsView.page.map((group) => (
              <ExactCopyCard
                key={group.id}
                group={group}
                scan={scan}
                stateById={stateById}
                trackById={trackById}
                keeperId={keeperByHash[group.hash] || group.keeperId}
                soundExcludedIds={soundExcludedIds}
                onKeep={onKeepCopy}
              />
            ))}
          </div>
        </section>
      )}

      {scan.similarGroups.length > 0 && (
        <section className="dup-section" aria-labelledby="dup-similar-title">
          <div className="dup-section__head">
            <div>
              <span className="eyebrow">{scan.duplicateFolders.length > 0 || scan.duplicateGroups.length > 0 ? 'Step three' : 'Possible duplicates'}</span>
              <h2 id="dup-similar-title">Possible duplicates</h2>
              <p>These files have the same title and artist, but different audio. By default both stay in your clean copy — choose one only if you are sure.</p>
            </div>
            <span className="count-pill count-pill--blue">{scan.similarGroups.length} possible</span>
          </div>

          {similarGroupsView.nav}
          <div className="similar-grid">
            {similarGroupsView.page.map((group) => (
              <SimilarCard
                key={group.id}
                group={group}
                scan={scan}
                stateById={stateById}
                trackById={trackById}
                keeperFor={keeperFor}
                choice={similarChoices[group.id] ?? null}
                onChoose={onChooseSimilar}
              />
            ))}
          </div>
        </section>
      )}

      {hasAnything && (
        <div className="dup-footer-bar">
          <div className="dup-footer-bar__icon"><Sparkles size={19} aria-hidden="true" /></div>
          <div>
            <strong>{pluralize(includedCount, 'song')} will go into the clean copy.</strong>
            <span>{excludedTracks.length === 0 ? 'Every file is currently included.' : `${pluralize(excludedTracks.length, 'copy', 'copies')} (${formatBytes(excludedBytes)}) will stay out.`} Change any choice above, or click a checkbox in the Library. Songs cut from recordings are counted too.</span>
          </div>
          <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
            Go to export
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

interface ExactCopyCardProps {
  group: ExactDuplicateGroup;
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  trackById: Map<string, ScanResult['tracks'][number]>;
  keeperId: string;
  soundExcludedIds: Set<string>;
  onKeep: (hash: string, trackId: string) => void;
}

function ExactCopyCard({ group, scan, stateById, trackById, keeperId, soundExcludedIds, onKeep }: ExactCopyCardProps) {
  const members = group.trackIds.map((id) => trackById.get(id)).filter(Boolean) as ScanResult['tracks'];
  const keeperTrack = trackById.get(keeperId) || members[0];
  const keeperState = stateById[keeperTrack.id];
  const title = displayTitle(keeperTrack, keeperState.fields);
  const artist = displayArtist(keeperState.fields);

  return (
    <article className="panel exact-card">
      <div className="exact-card__head">
        <CoverArt src={keeperState.coverUrl} alt={title} seed={keeperTrack.filename} className="cover--thumb" />
        <div className="exact-card__title">
          <strong>{title}</strong>
          <span>{artist || 'Artist unknown'}</span>
        </div>
        <div className="exact-card__tags">
          <span className="badge badge--muted"><Copy size={12} aria-hidden="true" /> {members.length} copies</span>
          <span className="exact-card__extra">{formatBytes(group.wastedBytes)} extra</span>
        </div>
      </div>

      <div className="copy-options" role="radiogroup" aria-label={`Choose which copy of ${title} to keep`}>
        {members.map((member) => {
          const state = stateById[member.id];
          const soundOut = soundExcludedIds.has(member.id);
          const checked = member.id === keeperId && !soundOut;
          const suggested = member.id === group.keeperId;
          return (
            <label key={member.id} className={`copy-option ${checked ? 'is-selected' : ''}`}>
              <input
                type="radio"
                name={`copy-${group.id}`}
                checked={checked}
                onChange={() => onKeep(group.hash, member.id)}
              />
              <span className="radio-mark" aria-hidden="true" />
              <span className="copy-option__body">
                <span className="copy-option__folder">
                  <Folder size={13} aria-hidden="true" />
                  {displayFolder(member.dir, scan.rootName)}
                </span>
                <span className="copy-option__file" title={member.relPath}>{member.filename}</span>
                <span className="copy-option__meta">
                  {member.format} · {formatBitrate(member.bitrate)} · {formatDuration(member.duration)}
                  {state.isEdited ? ' · Edited' : ''}
                </span>
              </span>
              <span className="copy-option__tags">
                {checked && <span className="mini-tag mini-tag--moss">Keeping</span>}
                {!checked && soundOut && <span className="mini-tag">Left out by sound match</span>}
                {!checked && !soundOut && suggested && <span className="mini-tag">Suggested</span>}
              </span>
            </label>
          );
        })}
      </div>
    </article>
  );
}

interface SimilarCardProps {
  group: SimilarGroup;
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  trackById: Map<string, ScanResult['tracks'][number]>;
  keeperFor: (trackId: string) => string | null;
  choice: string | null;
  onChoose: (groupId: string, hash: string | null) => void;
}

function SimilarCard({ group, scan, stateById, trackById, keeperFor, choice, onChoose }: SimilarCardProps) {
  return (
    <article className="panel similar-card">
      <div className="similar-card__head">
        <span className="similar-card__icon"><Repeat2 size={20} aria-hidden="true" /></span>
        <div>
          <h3>{group.title} <span>· {group.artist || 'Unknown artist'}</span></h3>
          <p>{group.reason}</p>
        </div>
        <span className={`badge ${choice ? 'badge--amber' : 'badge--moss'}`}>
          {choice ? 'Keeping one version' : 'Keeping both versions'}
        </span>
      </div>
      <p className="similar-card__help">
        {choice
          ? 'One version is in the clean copy and the other is left out. You can bring both back at any time.'
          : 'Both versions are in the clean copy. If one is simply a lower-quality copy, choose the version you want to keep.'}
      </p>

      <div className="variant-grid">
        {group.variants.map((variant) => {
          const repId = keeperFor(variant.representativeId) || variant.representativeId;
          const repTrack = trackById.get(repId) || trackById.get(variant.representativeId);
          if (!repTrack) return null;
          const state = stateById[repTrack.id];
          const selected = choice === variant.hash;
          const leftOut = choice !== null && !selected;
          const title = !titleProblem(state.fields.title) ? state.fields.title : variant.title || displayTitle(repTrack, state.fields);
          const artist = displayArtist(state.fields) || variant.artist || 'Unknown artist';
          const album = !isPlaceholderAlbum(state.fields.album) ? state.fields.album : variant.album || 'No album';
          const copyCount = variant.trackIds.length;
          return (
            <div key={variant.hash} className={`variant-card ${selected ? 'is-selected' : ''} ${leftOut ? 'is-left-out' : ''}`}>
              <div className="variant-card__top">
                <CoverArt src={state.coverUrl} alt={title} seed={repTrack.filename} className="cover--variant" />
                <div className="variant-card__info">
                  <strong>{title}</strong>
                  <span>{artist}</span>
                  <span>{album}</span>
                </div>
              </div>
              <div className="variant-card__meta">
                <span>{repTrack.format}</span>
                <span>{formatBitrate(repTrack.bitrate ?? variant.bitrate)}</span>
                <span>{formatDuration(repTrack.duration ?? variant.duration)}</span>
                <span>{pluralize(copyCount, 'file')}</span>
              </div>
              {leftOut ? (
                <>
                  <div className="variant-card__status variant-card__status--out">
                    <span className="badge badge--muted">Left out of the clean copy</span>
                  </div>
                  <button type="button" className="button button--secondary button--small variant-card__button" onClick={() => onChoose(group.id, variant.hash)}>
                    Keep this version instead
                  </button>
                </>
              ) : selected ? (
                <>
                  <div className="variant-card__status">
                    <span className="badge badge--moss"><Check size={13} aria-hidden="true" /> In the clean copy</span>
                  </div>
                  <button type="button" className="button button--secondary button--small variant-card__button" onClick={() => onChoose(group.id, null)}>
                    Keep both versions
                  </button>
                </>
              ) : (
                <>
                  <div className="variant-card__status">
                    <span className="badge badge--moss"><Check size={13} aria-hidden="true" /> Included</span>
                  </div>
                  <button type="button" className="button button--secondary button--small variant-card__button" onClick={() => onChoose(group.id, variant.hash)}>
                    Keep only this version
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="similar-card__foot">
        <Disc3 size={14} aria-hidden="true" />
        <span>Copies of the left-out version in other folders are left out too.</span>
      </div>
    </article>
  );
}
