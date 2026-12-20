import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Disc3,
  Folder,
  Layers3,
  ListMusic,
  PackageCheck,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from 'lucide-react';
import CoverArt from './CoverArt';
import MediaIcon from './MediaIcon';
import type { MediaKind, ScanResult, TapePlanState, Track, ViewName } from '../types';
import {
  CAPTURE_KIND_ORDER,
  captureKindOf,
  displayArtist,
  displayTitle,
  formatBytes,
  joinWithAnd,
  MEDIA_KINDS,
  pluralize,
  warningMessages,
} from '../lib/metadata';
import type { TrackState } from '../lib/metadata';

interface OverviewViewProps {
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  needsAttentionTracks: Track[];
  excludedCount: number;
  editedIncludedCount: number;
  includedCount: number;
  tapeTracks: Track[];
  tapePlans: Record<string, TapePlanState>;
  includedSegmentCount: number;
  onNavigate: (view: ViewName) => void;
  onOpenTrack: (trackId: string) => void;
}

export default function OverviewView({
  scan,
  stateById,
  needsAttentionTracks,
  excludedCount,
  editedIncludedCount,
  includedCount,
  tapeTracks,
  tapePlans,
  includedSegmentCount,
  onNavigate,
  onOpenTrack,
}: OverviewViewProps) {
  const folderCount = new Set(scan.tracks.map((track) => track.dir || '.')).size;
  const captureSummaries = CAPTURE_KIND_ORDER.flatMap((kind) => {
    const tracks = tapeTracks.filter((track) => captureKindOf(track) === kind);
    if (tracks.length === 0) return [];
    const info = MEDIA_KINDS[kind];
    const splitCount = tracks.filter((track) => tapePlans[track.id]?.segments.some((segment) => segment.included)).length;
    const segmentCount = tracks.reduce(
      (sum, track) => sum + (tapePlans[track.id]?.segments.filter((segment) => segment.included).length ?? 0),
      0,
    );
    const openCount = tracks.filter((track) => {
      const plan = tapePlans[track.id];
      if (!plan) return true;
      return plan.segments.some((segment) => segment.included && (!segment.title.trim() || !segment.artist.trim()));
    }).length;
    return [{ kind, info, tracks, splitCount, segmentCount, openCount }];
  });
  const captureKindLabels = captureSummaries.map(({ kind }) => (kind === 'cd' ? 'CDs' : kind === 'vinyl' ? 'records' : 'tapes'));
  const stepsClass = captureSummaries.length === 1 ? 'next-steps next-steps--four' : 'next-steps';
  const attentionCount = needsAttentionTracks.length;
  const regularShown = needsAttentionTracks.slice(0, 4);
  const duplicateCopiesLeftOut = excludedCount;
  const scanSeconds = Math.max(0.1, scan.durationMs / 1000);
  const timeLabel = scan.durationMs < 1500 ? 'less than 2 seconds' : `${Math.round(scanSeconds)} seconds`;
  const reusedFiles = scan.stats.reusedFiles || 0;
  const catalogNote = scan.restored
    ? 'Loaded from the saved catalog.'
    : reusedFiles > 0
      ? `${pluralize(reusedFiles, 'unchanged file')} reused from the saved catalog.`
      : '';

  return (
    <div className="view overview-view">
      <header className="page-header">
        <div>
          <span className="eyebrow">{scan.demo ? 'Demo library' : 'Music folder'} · {pluralize(scan.stats.totalFiles, 'file')}</span>
          <h1>Your collection, at a glance.</h1>
          <p>
            Scanned <strong>{scan.rootName}</strong> in {timeLabel}. {catalogNote ? `${catalogNote} ` : ''}Here is what could use a little care.
          </p>
        </div>
        <button type="button" className="button button--primary" onClick={() => onNavigate('export')}>
          Make a clean copy
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </header>

      {scan.warnings.length > 0 && (
        <div className="inline-note inline-note--warn overview-warning">
          <CircleAlert size={17} aria-hidden="true" />
          <span>{scan.warnings.join(' ')}</span>
        </div>
      )}

      <section className="stat-grid" aria-label="Collection summary">
        <article className="stat-card">
          <div className="stat-card__top">
            <span className="stat-card__icon stat-card__icon--ink"><Disc3 size={19} aria-hidden="true" /></span>
            <span className="stat-card__label">Unique songs</span>
          </div>
          <div className="stat-card__value">{scan.stats.uniqueFiles}</div>
          <p>{pluralize(scan.stats.totalFiles, 'file')} across {pluralize(folderCount, 'folder')}</p>
        </article>

        <article className="stat-card">
          <div className="stat-card__top">
            <span className="stat-card__icon stat-card__icon--clay"><Copy size={19} aria-hidden="true" /></span>
            <span className="stat-card__label">Exact copies</span>
          </div>
          <div className="stat-card__value">{scan.stats.duplicateFiles}</div>
          <p>{formatBytes(scan.stats.duplicateBytes)} of repeat files</p>
        </article>

        <article className={`stat-card ${attentionCount === 0 ? 'stat-card--good' : 'stat-card--warn'}`}>
          <div className="stat-card__top">
            <span className={`stat-card__icon ${attentionCount === 0 ? 'stat-card__icon--moss' : 'stat-card__icon--amber'}`}>
              {attentionCount === 0 ? <CheckCircle2 size={19} aria-hidden="true" /> : <CircleAlert size={19} aria-hidden="true" />}
            </span>
            <span className="stat-card__label">Need attention</span>
          </div>
          <div className="stat-card__value">{attentionCount}</div>
          <p>{attentionCount === 0 ? 'All included songs look good' : 'Missing or unclear details'}</p>
        </article>

        <article className="stat-card">
          <div className="stat-card__top">
            <span className="stat-card__icon stat-card__icon--moss"><PackageCheck size={19} aria-hidden="true" /></span>
            <span className="stat-card__label">In the clean copy</span>
          </div>
          <div className="stat-card__value">{includedCount}</div>
          <p>
            {editedIncludedCount > 0
              ? `${pluralize(editedIncludedCount, 'song')} with your changes`
              : includedSegmentCount > 0
                ? `Includes ${pluralize(includedSegmentCount, 'song')} from ${joinWithAnd(captureKindLabels)}`
                : 'Songs selected for export'}
          </p>
        </article>
      </section>

      <section className={stepsClass} aria-label="Next steps">
        <StepCard
          step="Step 1"
          title="Check the details"
          icon={WandSparkles}
          tone={attentionCount === 0 ? 'moss' : 'amber'}
          done={attentionCount === 0}
          text={attentionCount === 0 ? 'Every included song has a title, artist, album and track number.' : `${pluralize(attentionCount, 'song')} still ${attentionCount === 1 ? 'needs' : 'need'} attention. Missing artists and wrong titles are worth a look.`}
          actionLabel={attentionCount === 0 ? 'Open library' : 'Review songs'}
          onClick={() => onNavigate('library')}
        />
        {captureSummaries.map(({ kind, info, tracks, splitCount, segmentCount, openCount }, index) => (
          <StepCard
            key={kind}
            step={`Step ${index + 2}`}
            title={info.splitStepTitle}
            iconKind={kind}
            tone={openCount === 0 ? 'moss' : 'blue'}
            done={openCount === 0}
            text={
              openCount === 0
                ? `All ${pluralize(tracks.length, info.recordingLabel)} are set up. ${segmentCount > 0 ? `${pluralize(segmentCount, 'song')} will be cut from them.` : ''}`.trim()
                : splitCount === 0
                  ? `${pluralize(tracks.length, info.recordingLabel)} found. Find the quiet gaps, name each song, and add the songs to the clean copy.`
                  : `${pluralize(splitCount, info.singular)} split into ${pluralize(segmentCount, 'song')}. ${pluralize(openCount, info.recordingLabel)} still ${openCount === 1 ? 'needs' : 'need'} a check.`
            }
            actionLabel={openCount === 0 ? info.openStudioAction : info.splitAction}
            onClick={() => onNavigate(info.view)}
          />
        ))}
        <StepCard
          step={`Step ${2 + captureSummaries.length}`}
          title="Sort out duplicates"
          icon={Layers3}
          tone={duplicateCopiesLeftOut === 0 && scan.duplicateFolders.length === 0 ? 'moss' : 'clay'}
          done={duplicateCopiesLeftOut === 0 && scan.duplicateFolders.length === 0}
          text={
            scan.stats.duplicateFiles === 0
              ? 'No exact copies were found.'
              : `${pluralize(duplicateCopiesLeftOut, 'copy', 'copies')} left out of the clean copy, across ${pluralize(scan.duplicateFolders.length, 'duplicate folder group')}.`
          }
          actionLabel={scan.stats.duplicateFiles === 0 ? 'Open duplicates' : 'Sort duplicates'}
          onClick={() => onNavigate('duplicates')}
        />
        <StepCard
          step={`Step ${3 + captureSummaries.length}`}
          title="Make a clean copy"
          icon={PackageCheck}
          tone="ink"
          done={false}
          text={`${pluralize(includedCount, 'song')} ready to copy into neat Artist / Album folders. Nothing in the original folders is changed.`}
          actionLabel="Choose export settings"
          onClick={() => onNavigate('export')}
        />
      </section>

      <section className="overview-columns">
        <article className="panel overview-attention">
          <div className="panel__head">
            <div>
              <h2>Songs that need attention</h2>
              <p>These included songs have missing or unclear details.</p>
            </div>
            {attentionCount > 0 && <span className="count-pill count-pill--amber">{attentionCount}</span>}
          </div>

          {attentionCount === 0 ? (
            <div className="empty-state empty-state--success">
              <span className="empty-state__icon"><Check size={24} aria-hidden="true" /></span>
              <h3>All caught up</h3>
              <p>Every included song has the key details. You can still open any song in the Library to polish the year, genre or cover art.</p>
              <button type="button" className="button button--secondary" onClick={() => onNavigate('library')}>
                <ListMusic size={16} aria-hidden="true" />
                Open library
              </button>
            </div>
          ) : (
            <>
              <ul className="attention-list">
                {regularShown.map((track) => {
                  const state = stateById[track.id];
                  const warnings = warningMessages(state.issues);
                  const captureInfo = track.tapeCandidate ? MEDIA_KINDS[captureKindOf(track)] : null;
                  const isCaptureOriginal = Boolean(captureInfo && !tapePlans[track.id]);
                  return (
                    <li key={track.id} className="attention-row">
                      <CoverArt
                        src={state.coverUrl}
                        alt={displayTitle(track, state.fields)}
                        seed={track.filename}
                        className="cover--thumb"
                      />
                      <div className="attention-row__body">
                        <strong>{displayTitle(track, state.fields)}</strong>
                        <span>{isCaptureOriginal && captureInfo ? `${captureInfo.badgeLabel} · split it or tag it` : displayArtist(state.fields) || 'Artist unknown'}</span>
                        <em>{isCaptureOriginal && captureInfo ? `Open ${captureInfo.studioLabel} to split it into songs or keep it as one file` : warnings.slice(0, 2).join(' · ') || 'Needs a quick look'}</em>
                      </div>
                      <button
                        type="button"
                        className="button button--small button--secondary"
                        onClick={() => (isCaptureOriginal && captureInfo ? onNavigate(captureInfo.view) : onOpenTrack(track.id))}
                      >
                        {isCaptureOriginal && captureInfo ? captureInfo.openAction : 'Fix'}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {attentionCount > 4 && (
                <button type="button" className="panel__link" onClick={() => onNavigate('library')}>
                  Show all {attentionCount} songs in the library
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              )}
              {attentionCount <= 4 && (
                <button type="button" className="panel__link" onClick={() => onNavigate('library')}>
                  Open the full library
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </article>

        <article className="panel overview-folders">
          <div className="panel__head">
            <div>
              <h2>Duplicate folders</h2>
              <p>Folders that hold many of the same songs.</p>
            </div>
            {scan.duplicateFolders.length > 0 && <span className="count-pill">{scan.duplicateFolders.length}</span>}
          </div>

          {scan.duplicateFolders.length === 0 ? (
            <div className="empty-state">
              <span className="empty-state__icon empty-state__icon--soft"><Folder size={23} aria-hidden="true" /></span>
              <h3>No duplicate folders</h3>
              <p>None of your folders mostly repeat the same songs. That is one less thing to sort out.</p>
            </div>
          ) : (
            <>
              <div className="folder-briefs">
                {scan.duplicateFolders.slice(0, 3).map((group) => {
                  const keeper = group.members.find((member) => member.folder === group.keeperFolder) || group.members[0];
                  return (
                    <div key={group.id} className="folder-brief">
                      <div className="folder-brief__head">
                        <span className="folder-brief__icon"><Folder size={16} aria-hidden="true" /></span>
                        <div>
                          <strong>{group.name}</strong>
                          <span>{pluralize(group.members.length, 'folder')} · {pluralize(group.duplicateFiles, 'repeat file')} · {formatBytes(group.wastedBytes)}</span>
                        </div>
                      </div>
                      <div className="folder-brief__rows">
                        {group.members.map((member) => {
                          const isKeeper = member.folder === group.keeperFolder;
                          return (
                            <div key={member.folder} className="folder-brief__row">
                              <span className="folder-brief__name" title={member.folder}>{member.label}</span>
                              <span className="folder-brief__bar" aria-hidden="true">
                                <span style={{ width: `${isKeeper ? 100 : member.overlapPercent}%` }} />
                              </span>
                              <span className={`mini-tag ${isKeeper ? 'mini-tag--moss' : ''}`}>
                                {isKeeper ? 'Best to keep' : `${member.sharedWithKeeper} of ${member.uniqueHashes} match`}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <span className="sr-only">Recommended: keep {keeper.label}</span>
                    </div>
                  );
                })}
              </div>
              <button type="button" className="panel__link" onClick={() => onNavigate('duplicates')}>
                Compare folders and choose what to keep
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </>
          )}
        </article>
      </section>

      <div className="reassure-banner">
        <span className="reassure-banner__icon"><ShieldCheck size={21} aria-hidden="true" /></span>
        <div>
          <strong>Nothing here touches your original music.</strong>
          <span>Muzer only reads your files. When you export, it creates a brand-new folder for the clean copy. Tape, CD and record captures are cut into new songs there; the recordings stay as they are.</span>
        </div>
        <button type="button" className="button button--ghost reassure-banner__action" onClick={() => onNavigate('export')}>
          <Sparkles size={16} aria-hidden="true" />
          Export
        </button>
      </div>
    </div>
  );
}

interface StepCardProps {
  step: string;
  title: string;
  icon?: typeof WandSparkles;
  iconKind?: MediaKind;
  tone: 'moss' | 'amber' | 'clay' | 'ink' | 'blue';
  done: boolean;
  text: string;
  actionLabel: string;
  onClick: () => void;
}

function StepCard({ step, title, icon: Icon, iconKind, tone, done, text, actionLabel, onClick }: StepCardProps) {
  return (
    <button type="button" className={`step-action step-action--${tone}`} onClick={onClick}>
      <div className="step-action__top">
        <span className="step-action__step">{done ? <Check size={13} strokeWidth={2.8} aria-hidden="true" /> : step}</span>
        <span className="step-action__icon">
          {iconKind ? <MediaIcon kind={iconKind} size={21} aria-hidden /> : Icon ? <Icon size={21} aria-hidden="true" /> : null}
        </span>
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      <span className="step-action__cta">
        {actionLabel}
        <ArrowRight size={15} aria-hidden="true" />
      </span>
    </button>
  );
}
