export type InfoPage = 'help' | 'about' | 'legal';

export type MediaKind = 'tape' | 'cd' | 'vinyl';

export interface AppSettings {
  scanMusicMuted: boolean;
}

export interface Health {
  ok: boolean;
  demoOnly: boolean;
  platform: string;
  version: string;
  tapeTools?: boolean;
  ffmpegTools?: boolean;
  waveforms?: boolean;
  converter?: boolean;
  history?: boolean;
  catalog?: boolean;
  acoustic?: boolean;
  safeFiles?: boolean;
  catalogVersion?: number;
}

export interface TrackTags {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  year: number | null;
  trackNumber: number | null;
  trackTotal: number | null;
  discNumber: number | null;
  discTotal: number | null;
  genre: string;
}

export type GuessFields = TrackTags;

export interface Issue {
  code: string;
  message: string;
  severity: 'warning' | 'info';
  field?: string;
}

export interface Track {
  id: string;
  relPath: string;
  dir: string;
  rootPath?: string;
  rootName?: string;
  localRel?: string;
  filename: string;
  ext: string;
  format: string;
  size: number;
  mtimeMs: number;
  hash: string;
  duration: number | null;
  bitrate: number | null;
  sampleRate: number | null;
  channels: number | null;
  lossless: boolean;
  codec: string;
  container: string;
  tagTypes: string[];
  writable: boolean;
  drmProtected?: boolean;
  drmReason?: string;
  coverKey: string | null;
  hasCover: boolean;
  tags: TrackTags;
  guessed: GuessFields;
  parseError: string | null;
  issues: Issue[];
  needsAttention: boolean;
  completeness: number;
  tapeCandidate: boolean;
  tapeReason: string;
  mediaKind?: MediaKind | '';
}

export interface ExactDuplicateGroup {
  id: string;
  hash: string;
  trackIds: string[];
  keeperId: string;
  size: number;
  wastedBytes: number;
}

export interface SimilarVariant {
  hash: string;
  representativeId: string;
  trackIds: string[];
  title: string;
  artist: string;
  album: string;
  bitrate: number | null;
  duration: number | null;
  format: string;
  completeness: number;
}

export interface SimilarGroup {
  id: string;
  title: string;
  artist: string;
  reason: string;
  variants: SimilarVariant[];
}

export interface FolderMember {
  folder: string;
  label: string;
  trackIds: string[];
  uniqueHashes: number;
  totalBytes: number;
  sharedWithKeeper: number;
  overlapPercent: number;
}

export interface FolderGroup {
  id: string;
  name: string;
  keeperFolder: string;
  members: FolderMember[];
  keeperHashes: string[];
  duplicateFiles: number;
  wastedBytes: number;
  folderCount: number;
}

export interface ScanStats {
  totalFiles: number;
  totalBytes: number;
  uniqueFiles: number;
  duplicateFiles: number;
  duplicateBytes: number;
  exactGroups: number;
  similarGroups: number;
  duplicateFolderGroups: number;
  rawNeedsAttention: number;
  writableFiles: number;
  tapeCandidates: number;
  cdCandidates?: number;
  vinylCandidates?: number;
  drmProtected?: number;
  skippedFolders: number;
  reusedFiles?: number;
  scannedFiles?: number;
  retriedFiles?: number;
  failedReads?: number;
  rootsCount?: number;
  skippedLinks?: number;
}

export interface RootInfo {
  path: string;
  name: string;
  addedAt?: string;
}

export interface ScanResult {
  id: string;
  rootPath: string;
  rootName: string;
  rootPaths?: string[];
  roots?: RootInfo[];
  restored?: boolean;
  demo: boolean;
  scannedAt: string;
  durationMs: number;
  suggestedOutput: string;
  demoOnly: boolean;
  tracks: Track[];
  duplicateGroups: ExactDuplicateGroup[];
  similarGroups: SimilarGroup[];
  duplicateFolders: FolderGroup[];
  stats: ScanStats;
  warnings: string[];
}

export interface ScanProgress {
  phase: string;
  processed: number;
  total: number;
  current: string;
}

export interface SavedChoices {
  keeperByHash: Record<string, string>;
  audioChoices: Record<string, string>;
  acousticChoices: Record<string, string>;
}

export type ScanStatusResponse =
  | { status: 'scanning'; progress: ScanProgress; rootPath: string; rootName: string; roots?: RootInfo[]; demo: boolean }
  | { status: 'error'; error: string }
  | {
      status: 'ready';
      result: ScanResult;
      initialAudioState?: AudioState | null;
      initialChoices?: SavedChoices | null;
      restoredFromCatalog?: boolean;
    };

export type CoverEdit =
  | { kind: 'keep' }
  | { kind: 'none' }
  | { kind: 'url'; url: string }
  | { kind: 'data'; dataUrl: string; format: 'image/jpeg' | 'image/png' };

export interface TrackEdit {
  fields: TrackTags;
  cover: CoverEdit;
  source?: string;
}

export type LookupConfidence = 'strong' | 'possible' | 'weak' | 'relevance';

export interface LookupCandidate {
  id: string;
  source: string;
  sourceLabel: string;
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  year: number | null;
  genre: string;
  trackNumber: number | null;
  trackTotal: number | null;
  discNumber: number | null;
  discTotal: number | null;
  durationSec: number | null;
  coverUrl: string | null;
  link: string | null;
  score: number;
  confidence: LookupConfidence;
}

export interface LookupResponse {
  query: string;
  provider: string;
  results: LookupCandidate[];
}

export type TapeConfidence = 'clear' | 'likely' | 'faint';

export interface TapeAnalysisParams {
  sensitivity: number;
  minGap: number;
  minTrack: number;
}

export interface TapeDetectedSegment {
  index: number;
  start: number;
  end: number;
  duration: number;
  confidence: TapeConfidence;
}

export interface TapeAnalysis {
  trackId: string;
  params: TapeAnalysisParams;
  threshold: number;
  noiseFloorDb: number;
  musicLevelDb: number;
  contrastDb: number;
  segments: TapeDetectedSegment[];
  waveform: number[];
  duration: number;
  frameSec: number;
  hasClearGap: boolean;
}

/** One song as edited in the Tape Studio. */
export interface TapeSegmentEdit {
  id: string;
  start: number;
  end: number;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  genre: string;
  trackNumber: number | null;
  trackTotal: number | null;
  included: boolean;
}

/** A saved tape plan for one recording. */
export interface TapePlanState {
  trackId: string;
  segments: TapeSegmentEdit[];
  keepOriginal: boolean;
  cleanup: boolean;
  params: TapeAnalysisParams;
}

export interface ExportTrackEntry {
  kind?: 'track';
  id: string;
  dirty: boolean;
  metadata: TrackTags & { cover: CoverEdit };
}

export interface ExportTapeEntry {
  kind: 'tapeSegment';
  sourceTrackId: string;
  start: number;
  end: number;
  cleanup: boolean;
  metadata: TrackTags & { cover: CoverEdit };
}

export type ExportEntry = ExportTrackEntry | ExportTapeEntry;

export interface ExportItem {
  trackId: string;
  kind?: 'track' | 'tapeSegment';
  mediaKind?: MediaKind | '';
  ok: boolean;
  from: string;
  to: string;
  metadata: Partial<TrackTags>;
  tagsUpdated?: boolean;
  warnings: string[];
  error?: string;
  note?: string;
  start?: number;
  end?: number;
  sha256?: string;
  size?: number;
}

export interface ExportResult {
  outputDir: string;
  exportedCount: number;
  failedCount: number;
  tagsUpdatedCount: number;
  unchangedCount: number;
  totalBytes: number;
  reportFile: string | null;
  manifestFile?: string | null;
  runId?: string | null;
  items: ExportItem[];
  warnings: string[];
}

export interface ExportProgress {
  processed: number;
  total: number;
  current: string;
}

export type ExportJobResponse =
  | { status: 'running'; progress: ExportProgress }
  | { status: 'error'; error: string }
  | { status: 'done'; result: ExportResult };

export interface AudioAnalysisMeta {
  audioKey: string;
  peaks: number[];
  frames: number;
  rate: number;
  channels: number;
  duration: number;
}

export interface AudioGroup {
  id: string;
  audioKey: string;
  trackIds: string[];
  fileHashCount: number;
  peaks: number[];
  frames: number;
  rate: number;
  channels: number;
  duration: number;
}

export interface AudioFailure {
  trackId: string;
  message: string;
}

export interface AcousticGroup {
  id: string;
  key: string;
  trackIds: string[];
  fileHashCount: number;
  score: number;
  alignment: number;
  confidence: 'strong' | 'likely';
  matchedPairs: number;
}

export interface AudioState {
  byTrack: Record<string, AudioAnalysisMeta>;
  groups: AudioGroup[];
  acousticGroups?: AcousticGroup[];
  analyzedCount: number;
  fingerprintedCount?: number;
}

export interface AudioJobResult {
  analyzed: number;
  failed: AudioFailure[];
  acousticFailed?: AudioFailure[];
  state: AudioState;
}

export type AudioJobResponse =
  | { status: 'running'; progress: ExportProgress }
  | { status: 'error'; error: string }
  | { status: 'done'; result: AudioJobResult };

export type ConvertFormatKey = 'mp3-320' | 'flac' | 'wav24' | 'm4a-aac';

export interface ConvertEntry {
  id: string;
  metadata?: Partial<TrackTags> & { cover?: CoverEdit };
}

export interface ConvertItem {
  trackId: string;
  ok: boolean;
  from: string;
  to: string;
  format: string;
  title?: string;
  artist?: string;
  album?: string;
  note?: string;
  error?: string;
  warnings: string[];
  tagsUpdated?: boolean;
  sha256?: string;
  size?: number;
}

export interface ConvertResult {
  outputDir: string;
  format: ConvertFormatKey;
  formatLabel: string;
  convertedCount: number;
  failedCount: number;
  totalBytes: number;
  reportFile: string | null;
  manifestFile: string | null;
  items: ConvertItem[];
  warnings: string[];
  runId?: string | null;
}

export type ConvertJobResponse =
  | { status: 'running'; progress: ExportProgress }
  | { status: 'error'; error: string }
  | { status: 'done'; result: ConvertResult };

export interface HistoryFileStamp {
  rel: string;
  sha256: string;
  size: number;
  mtimeMs?: number;
}

export interface HistoryRun {
  id: string;
  kind: 'clean-copy' | 'conversion';
  createdAt: string;
  outputDir: string;
  status: 'completed' | 'undone';
  recoveredTo?: string;
  undoneAt?: string;
  exportedCount?: number;
  convertedCount?: number;
  failedCount?: number;
  totalBytes?: number;
  format?: string;
  formatLabel?: string;
  manifestFile?: string | null;
  reportFile?: string | null;
  sourceRoot?: string;
  demo?: boolean;
  organize?: boolean;
  files: HistoryFileStamp[];
}

export interface HistoryEvent {
  id: string;
  at: string;
  type: string;
  message: string;
  detail: string;
}

export interface HistoryResponse {
  runs: HistoryRun[];
  events: HistoryEvent[];
  demoOnly: boolean;
}

export interface CatalogLatestScan {
  id: string;
  rootName: string;
  roots: RootInfo[];
  scannedAt: string;
  trackCount: number;
}

export interface CatalogResponse {
  ok: boolean;
  version: number;
  catalogFile: string;
  counts: Record<string, number>;
  roots: RootInfo[];
  latestScan: CatalogLatestScan | null;
  acoustic: { enabled: boolean; method: string };
  decoder: { enabled: boolean; method: string };
}

export interface CatalogOpenResponse {
  scanId: string;
  result: ScanResult;
  initialAudioState: AudioState | null;
  initialChoices: SavedChoices | null;
}

export type PreferenceRequest =
  | { kind: 'exact' | 'audio' | 'acoustic'; key: string; trackId: string | null }
  | { keeperByHash?: Record<string, string | null>; audioChoices?: Record<string, string | null>; acousticChoices?: Record<string, string | null> };

export type ViewName = 'overview' | 'library' | 'tapes' | 'cds' | 'vinyl' | 'duplicates' | 'waveforms' | 'convert' | 'history' | 'export';

export type ToastTone = 'success' | 'info' | 'error';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}
