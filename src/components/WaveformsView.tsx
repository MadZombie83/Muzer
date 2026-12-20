import { usePage } from './usePage';
import { useMemo, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  Check,
  LoaderCircle,
  RotateCcw,
  ShieldAlert,
  TriangleAlert,
} from 'lucide-react';
import CoverArt from './CoverArt';
import type {
  AcousticGroup,
  AudioAnalysisMeta,
  AudioFailure,
  AudioGroup,
  AudioState,
  ExportProgress,
  ScanResult,
  Track,
} from '../types';
import {
  displayArtist,
  displayTitle,
  formatDuration,
  pathLeaf,
  pluralize,
  type TrackState,
} from '../lib/metadata';

interface WaveformsViewProps {
  scan: ScanResult;
  stateById: Record<string, TrackState>;
  audioState: AudioState | null;
  audioFailures: AudioFailure[];
  audioChoices: Record<string, string>;
  acousticChoices: Record<string, string>;
  running: boolean;
  progress: ExportProgress | null;
  notice: string;
  onAnalyze: (trackIds?: string[]) => void;
  onChooseAudio: (audioKey: string, trackId: string | null) => void;
  onChooseAcoustic: (groupKey: string, trackId: string | null) => void;
}

function barsFor(peaks: number[], maxBars = 420): number[] {
  if (peaks.length <= maxBars) return peaks;
  const bars: number[] = [];
  const bucket = peaks.length / maxBars;
  for (let i = 0; i < maxBars; i++) {
    const start = Math.floor(i * bucket);
    const end = Math.max(start + 1, Math.floor((i + 1) * bucket));
    let max = 0;
    for (let j = start; j < end && j < peaks.length; j++) {
      if (peaks[j] > max) max = peaks[j];
    }
    bars.push(max);
  }
  return bars;
}

function WaveRow({
  track,
  title,
  artist,
  label,
  color,
  data,
}: {
  track: Track;
  title: string;
  artist: string;
  label: 'A' | 'B';
  color: 'a' | 'b';
  data?: AudioAnalysisMeta;
}) {
  const bars = useMemo(() => (data ? barsFor(data.peaks) : []), [data]);
  return (
    <div className={`waves-rowwave waves-rowwave--${color}`}>
      <div className="waves-rowwave__head">
        <span className={`waves-letter waves-letter--${color}`} aria-hidden="true">{label}</span>
        <div className="waves-rowwave__name">
          <strong title={title}>{title}</strong>
          <span>{artist || 'Unknown artist'} · {track.format} · {track.relPath}</span>
        </div>
        <span className="waves-rowwave__facts">
          {data
            ? `${formatDuration(data.duration)} · ${data.rate.toLocaleString()} Hz · ${data.channels === 1 ? 'Mono' : data.channels === 2 ? 'Stereo' : `${data.channels} channels`}`
            : track.drmProtected
              ? 'Protected M4P'
              : 'Not checked yet'}
        </span>
      </div>
      {data ? (
        <svg
          className="waves-svg"
          viewBox="0 0 840 120"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Waveform for ${title}`}
        >
          <line x1="0" y1="60" x2="840" y2="60" className="waves-svg__axis" />
          {bars.map((value, index) => {
            const h = Math.max(1.4, Math.min(1, value) * 56);
            return (
              <rect
                key={index}
                x={index * 2}
                y={60 - h}
                width="1.5"
                height={h * 2}
                rx="0.7"
                className="waves-svg__bar"
              />
            );
          })}
        </svg>
      ) : (
        <div className="waves-svg waves-svg--empty">
          <span>Run a check to draw this waveform.</span>
        </div>
      )}
    </div>
  );
}

export default function WaveformsView({
  scan,
  stateById,
  audioState,
  audioFailures,
  audioChoices,
  acousticChoices,
  running,
  progress,
  notice,
  onAnalyze,
  onChooseAudio,
  onChooseAcoustic,
}: WaveformsViewProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const tracks = scan.tracks;
  const trackById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  const byTrack = audioState?.byTrack ?? {};
  const groups = audioState?.groups ?? [];
  const acousticGroups = audioState?.acousticGroups ?? [];
  const tracksView = usePage(tracks, 'tracks', 100);
  const groupsView = usePage(groups, 'exact matches', 20);
  const acousticGroupsView = usePage(acousticGroups, 'possible matches', 20);
  const failureByTrack = useMemo(() => new Map(audioFailures.map((item) => [item.trackId, item.message])), [audioFailures]);
  const analyzedCount = Object.keys(byTrack).length;
  const fingerprintedCount = audioState?.fingerprintedCount ?? analyzedCount;
  const hasResults = Boolean(audioState && (analyzedCount > 0 || fingerprintedCount > 0 || groups.length > 0 || acousticGroups.length > 0));

  const groupMembership = useMemo(() => {
    const map = new Map<string, { group: AudioGroup; index: number }>();
    groups.forEach((group, index) => {
      for (const id of group.trackIds) map.set(id, { group, index: index + 1 });
    });
    return map;
  }, [groups]);

  const acousticMembership = useMemo(() => {
    const map = new Map<string, { group: AcousticGroup; index: number }>();
    acousticGroups.forEach((group, index) => {
      for (const id of group.trackIds) map.set(id, { group, index: index + 1 });
    });
    return map;
  }, [acousticGroups]);

  const toggleSelect = (trackId: string) => {
    setSelected((previous) => {
      if (previous.includes(trackId)) return previous.filter((id) => id !== trackId);
      if (previous.length >= 2) return [previous[previous.length - 1], trackId];
      return [...previous, trackId];
    });
  };

  const displayIds = selected.length > 0
    ? selected
    : groups[0]?.trackIds.slice(0, 2) ?? acousticGroups[0]?.trackIds.slice(0, 2) ?? [];
  const displayTracks = displayIds
    .map((id) => trackById.get(id))
    .filter((track): track is Track => Boolean(track));

  const verdict = useMemo(() => {
    if (displayTracks.length === 0) return null;
    const [a, b] = displayTracks;
    const da = byTrack[a.id];
    const db = b ? byTrack[b.id] : undefined;
    if (!da || (b && !db)) {
      return {
        tone: 'idle' as const,
        label: running ? 'Checking decoded audio…' : 'Not checked yet',
        detail: 'Click “Check selected” to decode these songs, compare their exact audio and recognise the recording.',
        groupKey: '',
      };
    }
    if (a && b && da && db) {
      if (da.audioKey === db.audioKey) {
        return a.hash === b.hash
          ? {
              tone: 'same' as const,
              label: 'Identical files and audio',
              detail: 'The files are byte-for-byte identical, and every decoded sample matches.',
              groupKey: '',
            }
          : {
              tone: 'same' as const,
              label: 'Exact audio • file bytes differ',
              detail: 'The decoded sound is identical. Only the container, format or tags differ. Keep your favorite copy.',
              groupKey: '',
            };
      }
      const acousticGroup = acousticGroups.find((group) => group.trackIds.includes(a.id) && group.trackIds.includes(b.id));
      if (acousticGroup) {
        return {
          tone: 'acoustic' as const,
          label: 'Same recording • audio differs',
          detail: 'The samples differ (for example a remaster, another bitrate or a lossy copy), but sound recognition matched the same recording. Keep your favorite copy.',
          groupKey: acousticGroup.key,
        };
      }
      return {
        tone: 'different' as const,
        label: 'Different audio • keep both',
        detail: 'These two songs decode to different samples, and sound recognition did not match the same recording.',
        groupKey: '',
      };
    }
    return {
      tone: 'idle' as const,
      label: 'Select a second song to compare',
      detail: 'Song A is checked. Pick one more song in the list to compare the sound.',
      groupKey: '',
    };
  }, [displayTracks, byTrack, running, acousticGroups]);

  const percent = progress && progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;

  return (
    <div className="view waves-view">
      <header className="page-header">
        <div>
          <span className="eyebrow">Waveforms</span>
          <h1>Spot the same song, even in another format.</h1>
          <p>
            Muzer decodes each song to raw audio and compares the samples with a SHA-256 hash. Acoustic recognition also
            fingerprints every recording, so the same song at another bitrate or in a remastered copy can be matched even
            when the samples differ. The drawn peaks are only a picture. Nothing is uploaded or changed.
          </p>
        </div>
        <div className="waves-actions">
          <button
            type="button"
            className="button button--primary"
            onClick={() => onAnalyze()}
            disabled={running || tracks.length === 0}
          >
            {running ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Activity size={16} aria-hidden="true" />}
            {running ? 'Checking audio…' : hasResults ? 'Check all again' : 'Check all audio'}
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => onAnalyze(selected)}
            disabled={running || selected.length === 0}
          >
            <AudioWaveform size={16} aria-hidden="true" />
            Check selected ({selected.length})
          </button>
        </div>
      </header>

      {running && (
        <div className="panel waves-progress">
          <div className="waves-progress__head">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            <div>
              <strong>Decoding audio · {progress?.processed ?? 0} of {progress?.total ?? tracks.length}</strong>
              <span>{progress?.current ? pathLeaf(progress.current) : 'Comparing sample hashes, drawing peaks and recognising songs…'}</span>
            </div>
            <em>{percent}%</em>
          </div>
          <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Audio check progress">
            <div className="progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <p className="waves-progress__note">Songs already checked are skipped. Protected M4P files are reported, not decoded.</p>
        </div>
      )}

      {notice && (
        <div className="inline-alert waves-notice" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <section className="panel waves-panel" aria-labelledby="waves-compare-title">
        <div className="waves-panel__head">
          <div>
            <span className="eyebrow">Compare</span>
            <h2 id="waves-compare-title">Waveforms side by side</h2>
          </div>
          <span className="waves-hint">
            {selected.length > 0
              ? `${pluralize(selected.length, 'song')} selected in the list`
              : groups.length > 0 || acousticGroups.length > 0
                ? 'Showing the first match. Select any two songs to compare.'
                : 'Select up to two songs in the list to compare.'}
          </span>
        </div>

        {displayTracks.length === 0 ? (
          <div className="waves-placeholder">
            <span className="waves-placeholder__icon"><AudioWaveform size={26} aria-hidden="true" /></span>
            <strong>No comparison yet</strong>
            <p>
              Pick two songs in the list below and click “Check selected”, or click “Check all audio” to decode every song in
              this folder.
            </p>
          </div>
        ) : (
          <div className="waves-rows">
            {displayTracks.map((track, index) => {
              const state = stateById[track.id];
              const label = index === 0 ? 'A' : 'B';
              return (
                <WaveRow
                  key={track.id}
                  track={track}
                  title={displayTitle(track, state.fields)}
                  artist={displayArtist(state.fields)}
                  label={label}
                  color={index === 0 ? 'a' : 'b'}
                  data={byTrack[track.id]}
                />
              );
            })}
            {verdict && (
              <div className={`waves-verdict waves-verdict--${verdict.tone}`} role="status">
                <div className="waves-verdict__text">
                  <strong>{verdict.label}</strong>
                  <span>{verdict.detail}</span>
                </div>
                {verdict.tone === 'same' && displayTracks.length === 2 && (
                  <div className="waves-verdict__actions">
                    {(() => {
                      const group = groupMembership.get(displayTracks[0].id)?.group;
                      if (!group) return null;
                      const choice = audioChoices[group.audioKey] ?? null;
                      return (
                        <>
                          <button
                            type="button"
                            className="button button--small button--primary"
                            disabled={choice === displayTracks[0].id}
                            onClick={() => onChooseAudio(group.audioKey, displayTracks[0].id)}
                          >
                            {choice === displayTracks[0].id ? 'Keeping A' : 'Keep only A'}
                          </button>
                          <button
                            type="button"
                            className="button button--small button--secondary"
                            disabled={choice === displayTracks[1].id}
                            onClick={() => onChooseAudio(group.audioKey, displayTracks[1].id)}
                          >
                            {choice === displayTracks[1].id ? 'Keeping B' : 'Keep only B'}
                          </button>
                        </>
                      );
                    })()}
                  </div>
                )}
                {verdict.tone === 'acoustic' && displayTracks.length === 2 && verdict.groupKey && (
                  <div className="waves-verdict__actions">
                    {(() => {
                      const choice = acousticChoices[verdict.groupKey] ?? null;
                      return (
                        <>
                          <button
                            type="button"
                            className="button button--small button--primary"
                            disabled={choice === displayTracks[0].id}
                            onClick={() => onChooseAcoustic(verdict.groupKey, displayTracks[0].id)}
                          >
                            {choice === displayTracks[0].id ? 'Keeping A' : 'Keep only A'}
                          </button>
                          <button
                            type="button"
                            className="button button--small button--secondary"
                            disabled={choice === displayTracks[1].id}
                            onClick={() => onChooseAcoustic(verdict.groupKey, displayTracks[1].id)}
                          >
                            {choice === displayTracks[1].id ? 'Keeping B' : 'Keep only B'}
                          </button>
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {hasResults && (
        <section className="waves-section" aria-labelledby="waves-matches-title">
          <div className="waves-section__head">
            <div>
              <span className="eyebrow">Result</span>
              <h2 id="waves-matches-title">
                {groups.length > 0
                  ? `${pluralize(groups.length, 'audio match', 'audio matches')} found`
                  : 'No identical audio found'}
              </h2>
              <p>
                {groups.length > 0
                  ? 'Songs in the same match decode to the exact same sound. Choose one copy to keep in the clean copy, or leave them all in.'
                  : 'Every checked song has its own exact audio. Sound recognition below can still spot the same recording at another quality.'}
              </p>
            </div>
            <span className="count-pill">{analyzedCount} of {tracks.length} checked</span>
          </div>

          {groups.length > 0 && (
            <div className="waves-matches">
              {groupsView.nav}
              {groupsView.page.map((group, localIndex) => {
                  const index = localIndex + groupsView.offset;
                const members = group.trackIds
                  .map((id) => trackById.get(id))
                  .filter((track): track is Track => Boolean(track));
                const choice = audioChoices[group.audioKey] ?? null;
                const chosenTrack = choice ? trackById.get(choice) : undefined;
                const chosenTitle = chosenTrack ? displayTitle(chosenTrack, stateById[chosenTrack.id].fields) : '';
                return (
                  <article key={group.id} className={`panel wave-match ${choice ? 'is-decided' : ''}`}>
                    <div className="wave-match__head">
                      <div className="wave-match__title">
                        <span className="wave-match__num" aria-hidden="true">{index + 1}</span>
                        <div>
                          <strong>{pluralize(group.trackIds.length, 'file')} with identical audio</strong>
                          <span>
                            {formatDuration(group.duration)} · {group.rate.toLocaleString()} Hz · {group.channels === 1 ? 'Mono' : group.channels === 2 ? 'Stereo' : `${group.channels} channels`} ·{' '}
                            {group.fileHashCount === 1
                              ? 'same file bytes'
                              : `${group.fileHashCount} different file versions`}
                          </span>
                        </div>
                      </div>
                      <div className="wave-match__actions">
                        <button
                          type="button"
                          className="button button--tiny button--secondary"
                          onClick={() => setSelected(group.trackIds.slice(0, 2))}
                        >
                          <AudioWaveform size={13} aria-hidden="true" />
                          Compare
                        </button>
                        {choice && (
                          <button
                            type="button"
                            className="button button--tiny button--secondary"
                            onClick={() => onChooseAudio(group.audioKey, null)}
                          >
                            <RotateCcw size={13} aria-hidden="true" />
                            Reset group
                          </button>
                        )}
                      </div>
                    </div>

                    {choice && (
                      <div className="wave-match__decision">
                        <Check size={15} aria-hidden="true" />
                        <span>
                          Keeping only <strong>“{chosenTitle || 'one copy'}”</strong>. The other versions in this match stay out of
                          the clean copy; their original files are untouched.
                        </span>
                      </div>
                    )}

                    <ul className="wave-match__list">
                      {members.map((track) => {
                        const state = stateById[track.id];
                        const title = displayTitle(track, state.fields);
                        const kept = choice === track.id;
                        const leftOut = Boolean(choice) && !kept;
                        return (
                          <li key={track.id} className={`wave-match__item ${kept ? 'is-kept' : ''} ${leftOut ? 'is-left-out' : ''}`}>
                            <CoverArt src={state.coverUrl} alt={title} seed={track.filename} className="cover--thumb" />
                            <div className="wave-match__song">
                              <strong title={title}>{title}</strong>
                              <span>{displayArtist(state.fields) || 'Unknown artist'} · {track.relPath}</span>
                            </div>
                            <span className="wave-match__meta">{track.format} · {formatDuration(track.duration)}</span>
                            <div className="wave-match__choice">
                              {kept ? (
                                <span className="badge badge--moss"><Check size={12} aria-hidden="true" /> Kept</span>
                              ) : leftOut ? (
                                <span className="badge badge--muted">Left out</span>
                              ) : (
                                <button
                                  type="button"
                                  className="button button--tiny button--primary"
                                  onClick={() => onChooseAudio(group.audioKey, track.id)}
                                >
                                  Keep only this copy
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </article>
                );
              })}
            </div>
          )}

          {acousticGroups.length > 0 && (
            <div className="waves-acoustic">
              <div className="waves-subhead">
                <div>
                  <span className="eyebrow">Sound recognition</span>
                  <h3>{`${pluralize(acousticGroups.length, 'acoustic match', 'acoustic matches')} found`}</h3>
                  <p>
                    These files hold different audio samples — for example a remaster, another bitrate or a lossy copy — but
                    acoustic fingerprints matched the same recording at the same time positions. Choose one copy to keep, or
                    leave them all in.
                  </p>
                </div>
                <span className="count-pill">{fingerprintedCount} of {tracks.length} fingerprinted</span>
              </div>

              <div className="waves-matches">
                {acousticGroupsView.nav}
                {acousticGroupsView.page.map((group, localIndex) => {
                  const index = localIndex + acousticGroupsView.offset;
                  const members = group.trackIds
                    .map((id) => trackById.get(id))
                    .filter((track): track is Track => Boolean(track));
                  const choice = acousticChoices[group.key] ?? null;
                  const chosenTrack = choice ? trackById.get(choice) : undefined;
                  const chosenTitle = chosenTrack ? displayTitle(chosenTrack, stateById[chosenTrack.id].fields) : '';
                  return (
                    <article key={group.id} className={`panel wave-sound wave-acoustic ${choice ? 'is-decided' : ''}`}>
                      <div className="wave-match__head">
                        <div className="wave-match__title">
                          <span className="wave-match__num wave-match__num--acoustic" aria-hidden="true">{index + 1}</span>
                          <div>
                            <strong>{pluralize(group.trackIds.length, 'file')} matched by sound</strong>
                            <span>
                              Same recording · different audio · {group.confidence === 'strong' ? 'strong match' : 'likely match'} ·{' '}
                              {group.fileHashCount === 1
                                ? 'same file bytes'
                                : `${group.fileHashCount} different file versions`}
                            </span>
                          </div>
                        </div>
                        <div className="wave-match__actions">
                          <button
                            type="button"
                            className="button button--tiny button--secondary"
                            onClick={() => setSelected(group.trackIds.slice(0, 2))}
                          >
                            <AudioWaveform size={13} aria-hidden="true" />
                            Compare
                          </button>
                          {choice && (
                            <button
                              type="button"
                              className="button button--tiny button--secondary"
                              onClick={() => onChooseAcoustic(group.key, null)}
                            >
                              <RotateCcw size={13} aria-hidden="true" />
                              Reset group
                            </button>
                          )}
                        </div>
                      </div>

                      {choice && (
                        <div className="wave-match__decision">
                          <Check size={15} aria-hidden="true" />
                          <span>
                            Keeping only <strong>“{chosenTitle || 'one copy'}”</strong>. The other versions in this sound match stay
                            out of the clean copy; their original files are untouched.
                          </span>
                        </div>
                      )}

                      <ul className="wave-match__list">
                        {members.map((track) => {
                          const state = stateById[track.id];
                          const title = displayTitle(track, state.fields);
                          const kept = choice === track.id;
                          const leftOut = Boolean(choice) && !kept;
                          return (
                            <li key={track.id} className={`wave-match__item ${kept ? 'is-kept' : ''} ${leftOut ? 'is-left-out' : ''}`}>
                              <CoverArt src={state.coverUrl} alt={title} seed={track.filename} className="cover--thumb" />
                              <div className="wave-match__song">
                                <strong title={title}>{title}</strong>
                                <span>{displayArtist(state.fields) || 'Unknown artist'} · {track.relPath}</span>
                              </div>
                              <span className="wave-match__meta">{track.format} · {formatDuration(track.duration)}</span>
                              <div className="wave-match__choice">
                                {kept ? (
                                  <span className="badge badge--moss"><Check size={12} aria-hidden="true" /> Kept</span>
                                ) : leftOut ? (
                                  <span className="badge badge--muted">Left out</span>
                                ) : (
                                  <button
                                    type="button"
                                    className="button button--tiny button--primary"
                                    onClick={() => onChooseAcoustic(group.key, track.id)}
                                  >
                                    Keep only this copy
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {audioFailures.length > 0 && (
            <div className="panel waves-failed">
              <div className="waves-failed__head">
                <span className="waves-failed__icon"><ShieldAlert size={19} aria-hidden="true" /></span>
                <div>
                  <strong>{pluralize(audioFailures.length, 'file')} could not be checked</strong>
                  <span>
                    These files were skipped safely. A DRM-protected M4P file cannot be decoded without removing DRM, and
                    Muzer never removes DRM. Use a DRM-free copy for those songs.
                  </span>
                </div>
              </div>
              <ul>
                {audioFailures.map((item) => {
                  const track = trackById.get(item.trackId);
                  return (
                    <li key={item.trackId}>
                      <strong>{track ? track.relPath : item.trackId}</strong>
                      <span>{item.message}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="panel waves-tracks" aria-labelledby="waves-tracks-title">
        <div className="waves-panel__head">
          <div>
            <span className="eyebrow">Songs</span>
            <h2 id="waves-tracks-title">Pick songs to compare</h2>
            <p className="waves-tracks__help">Select one or two songs. Selecting a third replaces the oldest pick.</p>
          </div>
          <div className="waves-tracks__actions">
            {selected.length > 0 && (
              <button type="button" className="button button--tiny button--ghost" onClick={() => setSelected([])}>
                Clear selection
              </button>
            )}
            <span className="count-pill">{tracks.length} songs</span>
          </div>
        </div>

        {tracksView.nav}
        <div className="waves-tracklist" role="group" aria-label="Songs to compare">
          {tracksView.page.map((track) => {
            const state = stateById[track.id];
            const title = displayTitle(track, state.fields);
            const data = byTrack[track.id];
            const membership = groupMembership.get(track.id);
            const acoustic = acousticMembership.get(track.id);
            const failure = failureByTrack.get(track.id);
            const isSelected = selected.includes(track.id);
            const label = isSelected ? (selected[0] === track.id ? 'A' : 'B') : '';
            const keptAudio = Boolean(membership && audioChoices[membership.group.audioKey] === track.id);
            const keptAcoustic = Boolean(acoustic && acousticChoices[acoustic.group.key] === track.id);
            return (
              <button
                key={track.id}
                type="button"
                className={`waves-track ${isSelected ? 'is-selected' : ''}`}
                aria-pressed={isSelected}
                aria-label={`${isSelected ? 'Unselect' : 'Select'} ${title} for waveform comparison`}
                onClick={() => toggleSelect(track.id)}
              >
                <span className={`waves-check ${isSelected ? 'is-on' : ''}`} aria-hidden="true">
                  {isSelected ? (label || <Check size={13} strokeWidth={3} />) : null}
                </span>
                <CoverArt src={state.coverUrl} alt="" seed={track.filename} className="cover--thumb" />
                <span className="waves-track__song">
                  <strong title={title}>{title}</strong>
                  <span title={track.relPath}>{displayArtist(state.fields) || 'Unknown artist'} · {track.relPath}</span>
                </span>
                <span className="waves-track__meta">{track.format} · {formatDuration(track.duration)}</span>
                <span className="waves-track__status">
                  {failure ? (
                    <span className="badge badge--amber" title={failure}><TriangleAlert size={12} aria-hidden="true" /> Could not check</span>
                  ) : data && membership ? (
                    <span className="badge badge--blue">Audio match {membership.index}</span>
                  ) : data && acoustic ? (
                    <span className="badge badge--acoustic">Acoustic match {acoustic.index}</span>
                  ) : data ? (
                    <span className="badge badge--moss"><Check size={12} aria-hidden="true" /> Unique audio</span>
                  ) : track.drmProtected ? (
                    <span className="badge badge--amber"><ShieldAlert size={12} aria-hidden="true" /> Protected M4P</span>
                  ) : (
                    <span className="badge badge--muted">Not checked</span>
                  )}
                  {data && membership && acoustic && (
                    <span className="badge badge--acoustic">Acoustic match {acoustic.index}</span>
                  )}
                  {(keptAudio || keptAcoustic) && (
                    <span className="badge badge--moss">Kept copy</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
