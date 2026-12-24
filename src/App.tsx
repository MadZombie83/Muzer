import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import type {
  AudioFailure,
  AudioState,
  ConvertEntry,
  ConvertFormatKey,
  ConvertResult,
  ExportProgress,
  FolderGroup,
  Health,
  InfoPage as InfoPageName,
  LookupCandidate,
  MediaKind,
  SavedChoices,
  ScanProgress,
  ScanResult,
  TapePlanState,
  ToastMessage,
  ToastTone,
  Track,
  TrackEdit,
  ViewName,
} from './types';
import {
  autoFillFields,
  CAPTURE_KIND_ORDER,
  captureKindForView,
  captureTracksOf,
  displayTitle,
  fieldsFromCandidate,
  getTrackState,
  MEDIA_KINDS,
  normalizeEdit,
  pluralize,
  type TrackState,
} from './lib/metadata';
import HomeScreen from './components/HomeScreen';
import ScanningScreen from './components/ScanningScreen';
import Sidebar from './components/Sidebar';
import OverviewView from './components/OverviewView';
import LibraryView from './components/LibraryView';
import DuplicatesView from './components/DuplicatesView';
import ExportView from './components/ExportView';
import WaveformsView from './components/WaveformsView';
import ConvertView from './components/ConvertView';
import HistoryView from './components/HistoryView';
import TapeStudio from './components/TapeStudio';
import TrackDrawer from './components/TrackDrawer';
import LookupModal from './components/LookupModal';
import InfoPage from './components/InfoPage';
import Toasts from './components/Toasts';
import BugReportDialog from './components/BugReportDialog';
import { installErrorCapture } from './lib/bug-report';

type Screen = 'home' | 'scanning' | 'workspace';

function infoPageFromPath(pathname: string): InfoPageName | null {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/help') return 'help';
  if (clean === '/about') return 'about';
  if (clean === '/legal') return 'legal';
  return null;
}

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [screen, setScreen] = useState<Screen>('home');
  const [infoPage, setInfoPage] = useState<InfoPageName | null>(() => infoPageFromPath(window.location.pathname));
  const [homeError, setHomeError] = useState('');
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [scanningLabel, setScanningLabel] = useState('');
  const [scanningDemo, setScanningDemo] = useState(false);
  const scanRun = useRef(0);
  const activeScanId = useRef<string | null>(null);

  const [scan, setScan] = useState<ScanResult | null>(null);
  const [view, setView] = useState<ViewName>('overview');
  const [edits, setEdits] = useState<Record<string, TrackEdit>>({});
  const [keeperByHash, setKeeperByHash] = useState<Record<string, string>>({});
  const [similarChoices, setSimilarChoices] = useState<Record<string, string | null>>({});
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [tapePlans, setTapePlans] = useState<Record<string, TapePlanState>>({});
  const [tapeDirty, setTapeDirty] = useState(false);
  const [tapeFocusId, setTapeFocusId] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [bugReportOpen, setBugReportOpen] = useState(false);
  const [audioState, setAudioState] = useState<AudioState | null>(null);
  const [audioFailures, setAudioFailures] = useState<AudioFailure[]>([]);
  const [audioChoices, setAudioChoices] = useState<Record<string, string>>({});
  const [acousticChoices, setAcousticChoices] = useState<Record<string, string>>({});
  const [audioRunning, setAudioRunning] = useState(false);
  const [audioProgress, setAudioProgress] = useState<ExportProgress | null>(null);
  const [audioNotice, setAudioNotice] = useState('');
  const [convertRunning, setConvertRunning] = useState(false);
  const [convertProgress, setConvertProgress] = useState<ExportProgress | null>(null);
  const [convertResult, setConvertResult] = useState<ConvertResult | null>(null);
  const [convertError, setConvertError] = useState('');

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastId = useRef(0);

  useEffect(() => {
    api.health()
      .then((value) => setHealth(value))
      .catch(() => setHealth({ ok: false, demoOnly: false, platform: 'unknown', version: '2.0.0', tapeTools: true, ffmpegTools: true, waveforms: true, converter: true, history: true }));
  }, []);

  useEffect(() => installErrorCapture(), []);

  const openInfoPage = useCallback((page: InfoPageName) => {
    if (infoPage) window.history.replaceState({}, '', `/${page}`);
    else if (window.location.pathname !== `/${page}`) window.history.pushState({}, '', `/${page}`);
    setInfoPage(page);
  }, [infoPage]);

  const closeInfoPage = useCallback(() => {
    setInfoPage(null);
    if (infoPageFromPath(window.location.pathname)) window.history.replaceState({}, '', '/');
  }, []);

  const bugReportOpener = useRef<HTMLElement | null>(null);
  const openBugReport = useCallback(() => {
    bugReportOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBugReportOpen(true);
  }, []);
  const closeBugReport = useCallback(() => setBugReportOpen(false), []);

  useEffect(() => {
    const onPopState = () => setInfoPage(infoPageFromPath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const notify = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = ++toastId.current;
    setToasts((previous) => [...previous.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((toast) => toast.id !== id));
    }, tone === 'error' ? 5600 : 3800);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const initializeWorkspace = useCallback((result: ScanResult, extra?: {
    initialAudioState?: AudioState | null;
    initialChoices?: SavedChoices | null;
    restoredFromCatalog?: boolean;
  }) => {
    activeScanId.current = result.id;
    setScan(result);
    setView('overview');
    setEdits({});
    const defaults = Object.fromEntries(result.duplicateGroups.map((group) => [group.hash, group.keeperId]));
    const savedKeeper = extra?.initialChoices?.keeperByHash || {};
    const knownIds = new Set(result.tracks.map((track) => track.id));
    const restoredKeeper: Record<string, string> = {};
    for (const [hash, trackId] of Object.entries(savedKeeper)) {
      if (knownIds.has(trackId)) restoredKeeper[hash] = trackId;
    }
    setKeeperByHash({ ...defaults, ...restoredKeeper });
    setSimilarChoices(Object.fromEntries(result.similarGroups.map((group) => [group.id, null])));
    setOverrides({});
    setTapePlans({});
    setTapeDirty(false);
    setTapeFocusId(null);
    setActiveTrackId(null);
    setLookupOpen(false);
    const initialAudio = extra?.initialAudioState || null;
    const savedAudio: Record<string, string> = {};
    for (const [key, trackId] of Object.entries(extra?.initialChoices?.audioChoices || {})) {
      if (knownIds.has(trackId)) savedAudio[key] = trackId;
    }
    const savedAcoustic: Record<string, string> = {};
    for (const [key, trackId] of Object.entries(extra?.initialChoices?.acousticChoices || {})) {
      if (knownIds.has(trackId)) savedAcoustic[key] = trackId;
    }
    setAudioState(initialAudio);
    setAudioFailures([]);
    setAudioChoices(savedAudio);
    setAcousticChoices(savedAcoustic);
    setAudioRunning(false);
    setAudioProgress(null);
    setAudioNotice('');
    setConvertRunning(false);
    setConvertProgress(null);
    setConvertResult(null);
    setConvertError('');
    setScreen('workspace');
    window.scrollTo(0, 0);
  }, []);

  const beginScan = async (options: { path?: string; paths?: string[]; demo?: boolean }) => {
    const run = ++scanRun.current;
    const paths = options.paths && options.paths.length ? options.paths : options.path ? [options.path] : [];
    setHomeError('');
    setScanningDemo(Boolean(options.demo));
    setScanningLabel(options.demo ? 'Demo library' : paths.join(' · '));
    setScanProgress({ phase: options.demo ? 'Opening the demo library' : 'Looking for music files', processed: 0, total: 0, current: '' });
    setScreen('scanning');
    window.scrollTo(0, 0);
    try {
      const { scanId } = await api.startScan(options.demo ? { demo: true } : { paths });
      for (;;) {
        if (run !== scanRun.current) return;
        const status = await api.getScan(scanId);
        if (run !== scanRun.current) return;
        if (status.status === 'scanning') {
          setScanProgress(status.progress);
          await new Promise((resolve) => window.setTimeout(resolve, 260));
          continue;
        }
        if (status.status === 'error') throw new Error(status.error);
        initializeWorkspace(status.result, {
          initialAudioState: status.initialAudioState || null,
          initialChoices: status.initialChoices || null,
          restoredFromCatalog: Boolean((status as { restoredFromCatalog?: boolean }).restoredFromCatalog),
        });
        return;
      }
    } catch (error) {
      if (run !== scanRun.current) return;
      setHomeError(error instanceof Error ? error.message : 'The scan failed. Please try again.');
      setScreen('home');
    }
  };

  const openSavedCatalog = async () => {
    setHomeError('');
    try {
      const opened = await api.openCatalog();
      scanRun.current++;
      initializeWorkspace(opened.result, {
        initialAudioState: opened.initialAudioState,
        initialChoices: opened.initialChoices,
        restoredFromCatalog: true,
      });
    } catch (error) {
      setHomeError(error instanceof Error ? error.message : 'The saved catalog could not be opened.');
      setScreen('home');
    }
  };

  const cancelScan = () => {
    scanRun.current++;
    setScanProgress(null);
    setScreen('home');
  };

  const changeFolder = () => {
    const captureKind = captureKindForView(view);
    if (captureKind && tapeDirty && !window.confirm(`You have unsaved changes in the ${MEDIA_KINDS[captureKind].studioLabel}. Leave this folder and lose them?`)) return;
    scanRun.current++;
    activeScanId.current = null;
    setScan(null);
    setEdits({});
    setKeeperByHash({});
    setSimilarChoices({});
    setOverrides({});
    setTapePlans({});
    setTapeDirty(false);
    setTapeFocusId(null);
    setActiveTrackId(null);
    setLookupOpen(false);
    setAudioState(null);
    setAudioFailures([]);
    setAudioChoices({});
    setAcousticChoices({});
    setAudioRunning(false);
    setAudioProgress(null);
    setAudioNotice('');
    setConvertRunning(false);
    setConvertProgress(null);
    setConvertResult(null);
    setConvertError('');
    setView('overview');
    setScreen('home');
    window.scrollTo(0, 0);
  };

  const changeView = (next: ViewName) => {
    const captureKind = captureKindForView(view);
    if (captureKind && next !== view && tapeDirty) {
      const leave = window.confirm(`You have unsaved changes in the ${MEDIA_KINDS[captureKind].studioLabel}. Leave without saving them?`);
      if (!leave) return;
      setTapeDirty(false);
    }
    if (captureKindForView(next) === null) setTapeFocusId(null);
    else if (next !== view) setTapeFocusId(null);
    setView(next);
    window.scrollTo(0, 0);
  };

  const openTape = useCallback((trackId: string, kind: MediaKind = 'tape') => {
    setTapeFocusId(trackId);
    setView(MEDIA_KINDS[kind].view);
    window.scrollTo(0, 0);
  }, []);

  const tracks = useMemo(() => scan?.tracks ?? [], [scan]);
  const trackById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  const exactByHash = useMemo(() => new Map((scan?.duplicateGroups ?? []).map((group) => [group.hash, group])), [scan]);

  const similarMembership = useMemo(() => {
    const map = new Map<string, { groupId: string; variantHash: string }>();
    for (const group of scan?.similarGroups ?? []) {
      for (const variant of group.variants) {
        for (const id of variant.trackIds) map.set(id, { groupId: group.id, variantHash: variant.hash });
      }
    }
    return map;
  }, [scan]);

  // Reuse derived tags and validation results when another song is edited.
  const derived = useMemo(() => new WeakMap<Track, { edit: TrackEdit | undefined; state: TrackState }>(), [scan]);
  const stateById = useMemo(() => {
    const result: Record<string, TrackState> = {};
    if (scan) {
      for (const track of scan.tracks) {
        const edit = edits[track.id];
        let entry = derived.get(track);
        if (!entry || entry.edit !== edit) {
          entry = { edit, state: getTrackState(scan.id, track, edit) };
          derived.set(track, entry);
        }
        result[track.id] = entry.state;
      }
    }
    return result;
  }, [scan, edits, derived]);

  const acousticMembership = useMemo(() => {
    const map = new Map<string, { groupKey: string; groupId: string }>();
    for (const group of audioState?.acousticGroups ?? []) {
      for (const id of group.trackIds) map.set(id, { groupKey: group.key, groupId: group.id });
    }
    return map;
  }, [audioState]);

  const isIncluded = useCallback((track: Track): boolean => {
    const override = overrides[track.id];
    if (override !== undefined) return override;
    // Sound-choice decisions take priority over duplicate picks.
    const acoustic = acousticMembership.get(track.id);
    if (acoustic) {
      const chosen = acousticChoices[acoustic.groupKey];
      if (chosen) return chosen === track.id;
    }
    const analysis = audioState?.byTrack[track.id];
    if (analysis) {
      const chosen = audioChoices[analysis.audioKey];
      if (chosen) return chosen === track.id;
    }
    const similar = similarMembership.get(track.id);
    if (similar) {
      const choice = similarChoices[similar.groupId] ?? null;
      if (choice !== null && choice !== similar.variantHash) return false;
    }
    const exact = exactByHash.get(track.hash);
    if (exact) {
      const keeper = keeperByHash[track.hash] || exact.keeperId;
      return keeper === track.id;
    }
    return true;
  }, [overrides, audioState, audioChoices, acousticChoices, acousticMembership, similarMembership, similarChoices, exactByHash, keeperByHash]);

  const includedIds = useMemo(() => new Set(tracks.filter((track) => isIncluded(track)).map((track) => track.id)), [tracks, isIncluded]);
  const soundExcludedIds = useMemo(() => {
    const excluded = new Set<string>();
    if (!audioState) return excluded;
    for (const track of tracks) {
      const acoustic = acousticMembership.get(track.id);
      const acousticChosen = acoustic ? acousticChoices[acoustic.groupKey] : undefined;
      if (acousticChosen && acousticChosen !== track.id) excluded.add(track.id);
      const analysis = audioState.byTrack[track.id];
      const chosen = analysis ? audioChoices[analysis.audioKey] : undefined;
      if (chosen && chosen !== track.id) excluded.add(track.id);
    }
    return excluded;
  }, [tracks, audioState, audioChoices, acousticChoices, acousticMembership]);
  const audioExcludedCount = soundExcludedIds.size;
  const audioChoiceCount = Object.keys(audioChoices).length + Object.keys(acousticChoices).length;
  const tapeTracks = useMemo(() => tracks.filter((track) => track.tapeCandidate), [tracks]);
  const captureTracksByKind = useMemo<Record<MediaKind, Track[]>>(() => ({
    tape: captureTracksOf(tracks, 'tape'),
    cd: captureTracksOf(tracks, 'cd'),
    vinyl: captureTracksOf(tracks, 'vinyl'),
  }), [tracks]);
  const captureCounts = useMemo<Record<MediaKind, { total: number; open: number }>>(() => {
    const counts = {} as Record<MediaKind, { total: number; open: number }>;
    for (const kind of CAPTURE_KIND_ORDER) {
      const list = captureTracksByKind[kind];
      const open = list.filter((track) => {
        const plan = tapePlans[track.id];
        if (!plan) return true;
        return plan.segments.some((segment) => segment.included && (!segment.title.trim() || !segment.artist.trim()));
      }).length;
      counts[kind] = { total: list.length, open };
    }
    return counts;
  }, [captureTracksByKind, tapePlans]);
  const includedTracks = useMemo(
    () =>
      tracks.filter((track) => {
        const plan = tapePlans[track.id];
        if (plan) {
          const hasIncludedSegments = plan.segments.some((segment) => segment.included);
          if (hasIncludedSegments) return plan.keepOriginal;
          if (plan.keepOriginal) return true;
        }
        return includedIds.has(track.id);
      }),
    [tracks, tapePlans, includedIds],
  );
  const needsAttentionTracks = useMemo(
    () => includedTracks.filter((track) => stateById[track.id]?.needsAttention),
    [includedTracks, stateById],
  );
  const includedSegmentCount = useMemo(
    () =>
      tapeTracks.reduce((sum, track) => {
        const plan = tapePlans[track.id];
        return sum + (plan ? plan.segments.filter((segment) => segment.included).length : 0);
      }, 0),
    [tapeTracks, tapePlans],
  );
  const totalIncludedCount = includedTracks.length + includedSegmentCount;
  const excludedCount = tracks.length - includedIds.size;
  const editedIncludedCount = includedTracks.filter((track) => Boolean(edits[track.id])).length + includedSegmentCount;
  const editedCount = Object.keys(edits).length;

  const autoFillCandidateCount = useMemo(() => {
    let count = 0;
    for (const track of includedTracks) {
      const state = stateById[track.id];
      if (state && autoFillFields(track, state.fields).changed > 0) count++;
    }
    return count;
  }, [includedTracks, stateById]);

  const toggleIncluded = useCallback((trackId: string, included: boolean) => {
    setOverrides((previous) => ({ ...previous, [trackId]: included }));
  }, []);

  const saveTapePlan = useCallback((trackId: string, plan: TapePlanState) => {
    setTapePlans((previous) => ({ ...previous, [trackId]: plan }));
  }, []);

  const persistPreference = useCallback((kind: 'exact' | 'audio' | 'acoustic', key: string, trackId: string | null) => {
    if (!scan) return;
    void api.savePreference(scan.id, { kind, key, trackId }).catch(() => {
      // Saving a preference is helpful, not required for the current view to work.
    });
  }, [scan]);

  // Changing a copy, folder or version pick resets any sound-choice decision it touches,
  // so the Duplicates page and the Waveforms page never contradict each other.
  const clearAudioChoicesFor = useCallback((trackIds: string[]) => {
    if (!audioState) return;
    const keys = new Set<string>();
    const acousticKeys = new Set<string>();
    for (const id of trackIds) {
      const analysis = audioState.byTrack[id];
      if (analysis) keys.add(analysis.audioKey);
      const acoustic = acousticMembership.get(id);
      if (acoustic) acousticKeys.add(acoustic.groupKey);
    }
    if (keys.size === 0 && acousticKeys.size === 0) return;
    for (const key of keys) persistPreference('audio', key, null);
    for (const key of acousticKeys) persistPreference('acoustic', key, null);
    setAudioChoices((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const key of keys) {
        if (key in next) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
    setAcousticChoices((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const key of acousticKeys) {
        if (key in next) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [audioState, acousticMembership, persistPreference]);

  const keepCopy = useCallback((hash: string, trackId: string) => {
    const group = exactByHash.get(hash);
    if (!group) return;
    setKeeperByHash((previous) => ({ ...previous, [hash]: trackId }));
    setOverrides((previous) => {
      const next = { ...previous };
      for (const id of group.trackIds) delete next[id];
      return next;
    });
    clearAudioChoicesFor(group.trackIds);
    persistPreference('exact', hash, trackId);
  }, [exactByHash, clearAudioChoicesFor, persistPreference]);

  const keepFolder = useCallback((group: FolderGroup, folder: string) => {
    const member = group.members.find((item) => item.folder === folder);
    if (!member) return;
    const folderIds = new Set(member.trackIds);
    const updates: Record<string, string> = {};
    const clearIds: string[] = [];
    for (const id of member.trackIds) {
      const track = trackById.get(id);
      if (!track) continue;
      const exact = exactByHash.get(track.hash);
      if (!exact) continue;
      const candidate = exact.trackIds.find((memberId) => folderIds.has(memberId));
      if (candidate) {
        updates[track.hash] = candidate;
        clearIds.push(...exact.trackIds);
      }
    }
    if (clearIds.length === 0) return;
    setKeeperByHash((previous) => ({ ...previous, ...updates }));
    for (const [hash, chosenId] of Object.entries(updates)) persistPreference('exact', hash, chosenId);
    setOverrides((previous) => {
      const next = { ...previous };
      for (const id of clearIds) delete next[id];
      return next;
    });
    clearAudioChoicesFor(clearIds);
    // A folder choice that affects a "possible duplicate" should not stay locked
    // to the other version. Go back to keeping both versions for that group.
    const updatedHashes = Object.keys(updates);
    setSimilarChoices((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const similarGroup of scan?.similarGroups ?? []) {
        const choice = next[similarGroup.id];
        if (!choice) continue;
        const affectedOther = similarGroup.variants.some((variant) => variant.hash !== choice && updatedHashes.includes(variant.hash));
        if (affectedOther && similarGroup.variants.some((variant) => variant.hash === choice)) {
          next[similarGroup.id] = null;
          changed = true;
        }
      }
      return changed ? next : previous;
    });
    notify(`Keeping copies from “${member.label}” where the folders overlap.`, 'info');
  }, [trackById, exactByHash, scan, notify, clearAudioChoicesFor, persistPreference]);

  const runAudioAnalysis = useCallback(async (trackIds?: string[]) => {
    if (!scan || audioRunning) return;
    const scanId = scan.id;
    setAudioRunning(true);
    setAudioNotice('');
    setAudioProgress({ processed: 0, total: trackIds?.length ?? scan.tracks.length, current: '' });
    try {
      const { jobId } = await api.analyzeAudio(scanId, trackIds);
      for (;;) {
        if (activeScanId.current !== scanId) return;
        const job = await api.getAudioJob(jobId);
        if (activeScanId.current !== scanId) return;
        if (job.status === 'running') {
          setAudioProgress(job.progress);
          await new Promise((resolve) => window.setTimeout(resolve, 320));
          continue;
        }
        if (job.status === 'error') throw new Error(job.error);
        setAudioState(job.result.state);
        setAudioFailures(job.result.failed);
        setAudioProgress(null);
        const count = Object.keys(job.result.state.byTrack).length;
        if (job.result.failed.length > 0) {
          const message = `${pluralize(job.result.failed.length, 'audio file')} could not be checked. See the note under the matches.`;
          setAudioNotice(message);
          notify(message, 'info');
        } else {
          notify(`Audio checked: ${pluralize(count, 'file')} decoded and compared.`, 'success');
        }
        return;
      }
    } catch (error) {
      if (activeScanId.current !== scanId) return;
      notify(error instanceof Error ? error.message : 'The audio check failed.', 'error');
    } finally {
      if (activeScanId.current === scanId) {
        setAudioRunning(false);
        setAudioProgress(null);
      }
    }
  }, [scan, audioRunning, notify]);

  const chooseAudioKeeper = useCallback((audioKey: string, trackId: string | null) => {
    const group = audioState?.groups.find((item) => item.audioKey === audioKey);
    if (!group) return;
    setAudioChoices((previous) => {
      const next = { ...previous };
      if (trackId === null) delete next[audioKey];
      else next[audioKey] = trackId;
      return next;
    });
    setOverrides((previous) => {
      const next = { ...previous };
      for (const id of group.trackIds) delete next[id];
      return next;
    });
    const acousticKeys = new Set<string>();
    for (const id of group.trackIds) {
      const membership = acousticMembership.get(id);
      if (membership) acousticKeys.add(membership.groupKey);
    }
    if (acousticKeys.size > 0) {
      for (const key of acousticKeys) persistPreference('acoustic', key, null);
      setAcousticChoices((previous) => {
        let changed = false;
        const next = { ...previous };
        for (const key of acousticKeys) {
          if (key in next) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : previous;
      });
    }
    persistPreference('audio', audioKey, trackId);
    if (trackId === null) {
      notify('Keeping every version of this audio match.', 'info');
    } else {
      const track = trackById.get(trackId);
      // Keep the byte-identical duplicate pick aligned with the chosen audio copy.
      const exact = track ? exactByHash.get(track.hash) : undefined;
      if (track && exact) {
        setKeeperByHash((previous) => ({ ...previous, [track.hash]: track.id }));
        persistPreference('exact', track.hash, track.id);
      }
      const title = track ? displayTitle(track, stateById[trackId].fields) : 'one copy';
      notify(`Keeping only “${title}” from this audio match.`, 'info');
    }
  }, [audioState, acousticMembership, trackById, stateById, exactByHash, notify, persistPreference]);

  const chooseAcousticKeeper = useCallback((groupKey: string, trackId: string | null) => {
    const group = audioState?.acousticGroups?.find((item) => item.key === groupKey);
    if (!group) return;
    setAcousticChoices((previous) => {
      const next = { ...previous };
      if (trackId === null) delete next[groupKey];
      else next[groupKey] = trackId;
      return next;
    });
    setOverrides((previous) => {
      const next = { ...previous };
      for (const id of group.trackIds) delete next[id];
      return next;
    });
    const audioKeys = new Set<string>();
    for (const id of group.trackIds) {
      const analysis = audioState?.byTrack[id];
      if (analysis) audioKeys.add(analysis.audioKey);
    }
    if (audioKeys.size > 0) {
      for (const key of audioKeys) persistPreference('audio', key, null);
      setAudioChoices((previous) => {
        let changed = false;
        const next = { ...previous };
        for (const key of audioKeys) {
          if (key in next) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : previous;
      });
    }
    persistPreference('acoustic', groupKey, trackId);
    if (trackId === null) {
      notify('Keeping every version from this sound match.', 'info');
    } else {
      const track = trackById.get(trackId);
      if (track) {
        const exact = exactByHash.get(track.hash);
        if (exact) {
          setKeeperByHash((previous) => ({ ...previous, [track.hash]: track.id }));
          persistPreference('exact', track.hash, track.id);
        }
      }
      const title = track ? displayTitle(track, stateById[trackId].fields) : 'one copy';
      notify(`Keeping only “${title}” from this sound match.`, 'info');
    }
  }, [audioState, trackById, stateById, exactByHash, notify, persistPreference]);

  const runConversion = useCallback(async (format: ConvertFormatKey, outputDir: string | undefined, entries: ConvertEntry[]) => {
    if (!scan || convertRunning) return;
    const scanId = scan.id;
    setConvertRunning(true);
    setConvertError('');
    setConvertResult(null);
    setConvertProgress({ processed: 0, total: entries.length, current: '' });
    try {
      const { jobId } = await api.startConvert(scanId, { format, outputDir, entries });
      for (;;) {
        if (activeScanId.current !== scanId) return;
        const job = await api.getConvertJob(jobId);
        if (activeScanId.current !== scanId) return;
        if (job.status === 'running') {
          setConvertProgress(job.progress);
          await new Promise((resolve) => window.setTimeout(resolve, 320));
          continue;
        }
        if (job.status === 'error') throw new Error(job.error);
        setConvertResult(job.result);
        setConvertProgress(null);
        notify(
          job.result.failedCount > 0
            ? `Converted ${pluralize(job.result.convertedCount, 'song')}; ${pluralize(job.result.failedCount, 'file')} could not be converted.`
            : `Converted ${pluralize(job.result.convertedCount, 'song')} to ${job.result.formatLabel}.`,
          job.result.failedCount > 0 ? 'info' : 'success',
        );
        return;
      }
    } catch (error) {
      if (activeScanId.current !== scanId) return;
      const message = error instanceof Error ? error.message : 'The conversion failed. Please try again.';
      setConvertError(message);
      notify(message, 'error');
    } finally {
      if (activeScanId.current === scanId) {
        setConvertRunning(false);
        setConvertProgress(null);
      }
    }
  }, [scan, convertRunning, notify]);

  const resetConversion = useCallback(() => {
    setConvertResult(null);
    setConvertError('');
    setConvertProgress(null);
  }, []);

  const chooseSimilar = useCallback((groupId: string, hash: string | null) => {
    const group = scan?.similarGroups.find((item) => item.id === groupId);
    if (!group) return;
    setSimilarChoices((previous) => ({ ...previous, [groupId]: hash }));
    setOverrides((previous) => {
      const next = { ...previous };
      for (const variant of group.variants) {
        for (const id of variant.trackIds) delete next[id];
      }
      return next;
    });
    clearAudioChoicesFor(group.variants.flatMap((variant) => variant.trackIds));
    if (hash === null) {
      notify('Keeping both versions in the clean copy.', 'info');
    } else {
      const variant = group.variants.find((item) => item.hash === hash);
      notify(variant?.album ? `Keeping only the “${variant.album}” version.` : 'Keeping only one version.', 'info');
    }
  }, [scan, notify, clearAudioChoicesFor]);

  const autoFill = useCallback(() => {
    if (!scan) return;
    const nextEdits: Record<string, TrackEdit> = { ...edits };
    let changedFields = 0;
    let changedTracks = 0;
    for (const track of includedTracks) {
      const state = stateById[track.id];
      if (!state) continue;
      const filled = autoFillFields(track, state.fields);
      if (filled.changed <= 0) continue;
      const edit = normalizeEdit(track, filled.fields, state.cover, edits[track.id]?.source);
      if (!edit) continue;
      nextEdits[track.id] = edit;
      changedFields += filled.changed;
      changedTracks++;
    }
    if (changedTracks === 0) {
      notify('No obvious clues left in the file or folder names.', 'info');
      return;
    }
    setEdits(nextEdits);
    notify(
      `Filled ${changedFields} ${changedFields === 1 ? 'detail' : 'details'} in ${pluralize(changedTracks, 'song')} from file and folder names. Review them before exporting.`,
      'success',
    );
  }, [scan, edits, includedTracks, stateById, notify]);

  const applyLookupSelections = useCallback((selections: Array<{ trackId: string; candidate: LookupCandidate }>) => {
    const nextEdits: Record<string, TrackEdit> = { ...edits };
    let applied = 0;
    for (const selection of selections) {
      const track = trackById.get(selection.trackId);
      const state = stateById[selection.trackId];
      if (!track || !state) continue;
      const next = fieldsFromCandidate(selection.candidate, state.fields, state.cover);
      const edit = normalizeEdit(track, next.fields, next.cover, selection.candidate.sourceLabel);
      if (!edit) continue;
      nextEdits[selection.trackId] = edit;
      applied++;
    }
    setEdits(nextEdits);
    setLookupOpen(false);
    if (applied === 0) {
      notify('Those matches did not change any details.', 'info');
    } else {
      notify(`${applied} ${applied === 1 ? 'song' : 'songs'} updated with catalog details. Review them before exporting.`, 'success');
    }
  }, [edits, trackById, stateById, notify]);

  const saveEdit = useCallback((trackId: string, edit: TrackEdit | null, goNext: boolean) => {
    if (!scan) return;
    const track = trackById.get(trackId);
    const hadEdit = Boolean(edits[trackId]);
    setEdits((previous) => {
      const next = { ...previous };
      if (edit) next[trackId] = edit;
      else delete next[trackId];
      return next;
    });

    const currentState = stateById[trackId];
    const title = track && currentState ? displayTitle(track, edit ? edit.fields : currentState.fields) : 'song';
    if (edit) notify(`Details saved for “${title}”.`, 'success');
    else if (hadEdit) notify(`Changes reverted for “${title}”.`, 'info');
    else notify('No changes to save.', 'info');

    if (goNext) {
      const remaining = includedTracks.filter((candidate) => {
        if (candidate.id === trackId) return false;
        return getTrackState(scan.id, candidate, edits[candidate.id]).needsAttention;
      });
      setActiveTrackId(remaining.length > 0 ? remaining[0].id : null);
    } else {
      setActiveTrackId(null);
    }
  }, [scan, trackById, edits, stateById, includedTracks, notify]);

  const activeTrack = activeTrackId ? trackById.get(activeTrackId) : undefined;
  const activeState = activeTrackId ? stateById[activeTrackId] : undefined;
  const hasNextAttention = needsAttentionTracks.some((track) => track.id !== activeTrackId);

  const infoOverlay = infoPage ? (
    <div inert={bugReportOpen ? true : undefined} aria-hidden={bugReportOpen ? true : undefined}>
      <InfoPage
        page={infoPage}
        version={health?.version || '2.0.0'}
        onNavigate={openInfoPage}
        onClose={closeInfoPage}
        onReportBug={openBugReport}
      />
    </div>
  ) : null;

  const bugReportView = screen === 'home' ? 'home' : screen === 'scanning' ? 'scanning' : view;
  const bugReportDemo = screen === 'workspace' ? Boolean(scan?.demo) : screen === 'scanning' ? scanningDemo : Boolean(health?.demoOnly);
  const bugOverlay = bugReportOpen ? (
    <BugReportDialog
      version={health?.version || '2.0.0'}
      view={bugReportView}
      demo={bugReportDemo}
      serverPlatform={health?.platform}
      returnFocusRef={bugReportOpener}
      onClose={closeBugReport}
    />
  ) : null;

  if (screen === 'home') {
    return (
      <>
        <div className="app-shell" inert={infoPage || bugReportOpen ? true : undefined} aria-hidden={infoPage || bugReportOpen ? true : undefined}>
          <HomeScreen
            health={health}
            error={homeError}
            onScan={(paths) => beginScan({ paths })}
            onDemo={() => beginScan({ demo: true })}
            onOpenCatalog={openSavedCatalog}
            onOpenInfo={openInfoPage}
            onReportBug={openBugReport}
          />
        </div>
        {infoOverlay}
        {bugOverlay}
      </>
    );
  }

  if (screen === 'scanning') {
    return (
      <>
        <div className="app-shell" inert={infoPage || bugReportOpen ? true : undefined} aria-hidden={infoPage || bugReportOpen ? true : undefined}>
          <ScanningScreen
            rootLabel={scanningLabel}
            demo={scanningDemo}
            progress={scanProgress}
            onCancel={cancelScan}
          />
        </div>
        {infoOverlay}
        {bugOverlay}
      </>
    );
  }

  if (!scan) return null;

  return (
    <>
      <div className="app-shell" inert={infoPage || bugReportOpen ? true : undefined} aria-hidden={infoPage || bugReportOpen ? true : undefined}>
      <div className="workspace">
        <Sidebar
          scan={scan}
          view={view}
          onNavigate={changeView}
          includedCount={totalIncludedCount}
          needsAttentionCount={needsAttentionTracks.length}
          excludedCount={excludedCount}
          captureCounts={captureCounts}
          onChangeFolder={changeFolder}
          onOpenInfo={openInfoPage}
          onReportBug={openBugReport}
        />
        <main className="main">
          <div className="main__inner">
            {view === 'overview' && (
              <OverviewView
                scan={scan}
                stateById={stateById}
                needsAttentionTracks={needsAttentionTracks}
                excludedCount={excludedCount}
                editedIncludedCount={editedIncludedCount}
                includedCount={totalIncludedCount}
                tapeTracks={tapeTracks}
                tapePlans={tapePlans}
                includedSegmentCount={includedSegmentCount}
                onNavigate={changeView}
                onOpenTrack={(trackId) => setActiveTrackId(trackId)}
              />
            )}
            {view === 'library' && (
              <LibraryView
                scan={scan}
                stateById={stateById}
                includedIds={includedIds}
                editedCount={editedCount}
                autoFillCandidateCount={autoFillCandidateCount}
                totalIncludedCount={totalIncludedCount}
                includedSegmentCount={includedSegmentCount}
                tapePlans={tapePlans}
                onOpenTrack={(trackId) => setActiveTrackId(trackId)}
                onOpenTape={openTape}
                onToggleIncluded={toggleIncluded}
                onAutoFill={autoFill}
                onOpenLookup={() => setLookupOpen(true)}
                onNavigate={changeView}
              />
            )}
            {CAPTURE_KIND_ORDER.map((kind) => view === MEDIA_KINDS[kind].view && (
              <TapeStudio
                key={kind}
                mediaKind={kind}
                scanId={scan.id}
                tapes={captureTracksByKind[kind]}
                savedPlans={tapePlans}
                initialTrackId={tapeFocusId}
                tapeToolsAvailable={health?.tapeTools !== false}
                onSavePlan={saveTapePlan}
                onDirtyChange={setTapeDirty}
                notify={notify}
              />
            ))}
            {view === 'duplicates' && (
              <DuplicatesView
                scan={scan}
                stateById={stateById}
                includedIds={includedIds}
                includedCount={totalIncludedCount}
                keeperByHash={keeperByHash}
                similarChoices={similarChoices}
                audioChoiceCount={audioChoiceCount}
                audioExcludedCount={audioExcludedCount}
                soundExcludedIds={soundExcludedIds}
                onKeepCopy={keepCopy}
                onKeepFolder={keepFolder}
                onChooseSimilar={chooseSimilar}
                onNavigate={changeView}
              />
            )}
            {view === 'waveforms' && (
              <WaveformsView
                scan={scan}
                stateById={stateById}
                audioState={audioState}
                audioFailures={audioFailures}
                audioChoices={audioChoices}
                acousticChoices={acousticChoices}
                running={audioRunning}
                progress={audioProgress}
                notice={audioNotice}
                onAnalyze={runAudioAnalysis}
                onChooseAudio={chooseAudioKeeper}
                onChooseAcoustic={chooseAcousticKeeper}
              />
            )}
            {view === 'convert' && (
              <ConvertView
                scan={scan}
                stateById={stateById}
                health={health}
                notify={notify}
                onNavigate={changeView}
                convertRunning={convertRunning}
                convertProgress={convertProgress}
                convertResult={convertResult}
                convertError={convertError}
                onStartConvert={runConversion}
                onResetConvert={resetConversion}
              />
            )}
            {view === 'history' && (
              <HistoryView
                health={health}
                notify={notify}
                onNavigate={changeView}
              />
            )}
            {view === 'export' && (
              <ExportView
                scan={scan}
                stateById={stateById}
                edits={edits}
                includedTracks={includedTracks}
                excludedCount={excludedCount}
                editedIncludedCount={editedIncludedCount}
                tapeTracks={tapeTracks}
                tapePlans={tapePlans}
                health={health}
                onNavigate={changeView}
                notify={notify}
              />
            )}
          </div>
        </main>
      </div>

      {activeTrack && activeState && (
        <TrackDrawer
          key={activeTrack.id}
          scanId={scan.id}
          track={activeTrack}
          state={activeState}
          hasNextAttention={hasNextAttention}
          onClose={() => setActiveTrackId(null)}
          onSave={(edit, goNext) => saveEdit(activeTrack.id, edit, goNext)}
          notify={notify}
        />
      )}

      {lookupOpen && needsAttentionTracks.length > 0 && (
        <LookupModal
          queue={needsAttentionTracks}
          scanId={scan.id}
          stateById={stateById}
          onClose={() => setLookupOpen(false)}
          onApply={applyLookupSelections}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
      </div>
      {infoOverlay}
      {bugOverlay}
    </>
  );
}
