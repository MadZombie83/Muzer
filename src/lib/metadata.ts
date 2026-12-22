import type {
  CoverEdit,
  Issue,
  LookupCandidate,
  MediaKind,
  Track,
  TrackEdit,
  TrackTags,
  ViewName,
} from '../types';

export const CURRENT_YEAR = new Date().getFullYear();

export interface FieldDraft {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  year: string;
  trackNumber: string;
  trackTotal: string;
  discNumber: string;
  discTotal: string;
  genre: string;
}

export interface TrackState {
  fields: TrackTags;
  cover: CoverEdit;
  coverUrl: string | null;
  hasCover: boolean;
  issues: Issue[];
  needsAttention: boolean;
  completeness: number;
  isEdited: boolean;
  source?: string;
}

export function cleanText(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

export function stripExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

export function isPlaceholderArtist(value: unknown): boolean {
  const s = cleanText(value).toLowerCase().replace(/[\[\]()]/g, '').trim();
  if (!s) return true;
  return /^(unknown( artist)?|artist unknown|untitled artist|artist|no artist|none|\?+)$/.test(s);
}

export function isPlaceholderAlbum(value: unknown): boolean {
  const s = cleanText(value).toLowerCase().replace(/[\[\]()]/g, '').trim();
  if (!s) return true;
  return /^(unknown( album)?|album unknown|untitled album|album|no album)$/.test(s);
}

export function titleProblem(value: unknown): 'missing' | 'placeholder' | 'filename' | null {
  const raw = cleanText(value);
  const s = raw.toLowerCase();
  if (!s) return 'missing';
  if (/^(track\s*)?\d{1,3}(?:\s*(?:\/|of)\s*\d+)?$/.test(s)) return 'placeholder';
  if (/^(unknown( title)?|untitled|audio track|track|title|song|new track)$/.test(s)) return 'placeholder';
  if (raw.includes('_') || /\.(mp3|wav|flac|m4a|ogg|wma|aac|opus)$/i.test(s)) return 'filename';
  if (/^\d{1,3}\s*[-–—._)]\s*\S/.test(raw)) return 'filename';
  return null;
}

export function isValidYear(value: unknown): boolean {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1900 && n <= CURRENT_YEAR + 1;
}

export function scoreFields(fields: TrackTags, hasCover: boolean): { issues: Issue[]; needsAttention: boolean; completeness: number } {
  const issues: Issue[] = [];
  const problem = titleProblem(fields.title);
  if (problem === 'missing') {
    issues.push({ code: 'missing-title', message: 'Add a song title', severity: 'warning', field: 'title' });
  } else if (problem === 'placeholder') {
    issues.push({ code: 'placeholder-title', message: 'Title looks like a placeholder', severity: 'warning', field: 'title' });
  } else if (problem === 'filename') {
    issues.push({ code: 'filename-title', message: 'Title looks like a file name', severity: 'warning', field: 'title' });
  }

  if (isPlaceholderArtist(fields.artist)) {
    issues.push({
      code: 'missing-artist',
      message: cleanText(fields.artist) ? 'Artist is marked unknown' : 'Add the artist',
      severity: 'warning',
      field: 'artist',
    });
  }
  if (isPlaceholderAlbum(fields.album)) {
    issues.push({
      code: 'missing-album',
      message: cleanText(fields.album) ? 'Album is marked unknown' : 'Add the album',
      severity: 'warning',
      field: 'album',
    });
  }
  if (!fields.trackNumber) {
    issues.push({ code: 'missing-track', message: 'Add the track number', severity: 'warning', field: 'trackNumber' });
  }
  if (fields.year && !isValidYear(fields.year)) {
    issues.push({ code: 'bad-year', message: 'Check the year', severity: 'warning', field: 'year' });
  } else if (!fields.year) {
    issues.push({ code: 'missing-year', message: 'Add a year', severity: 'info', field: 'year' });
  }
  if (!cleanText(fields.genre)) {
    issues.push({ code: 'missing-genre', message: 'Add a genre', severity: 'info', field: 'genre' });
  }
  if (!hasCover) {
    issues.push({ code: 'missing-cover', message: 'Add cover art', severity: 'info', field: 'cover' });
  }

  let points = 0;
  if (!problem) points += 3;
  if (!isPlaceholderArtist(fields.artist)) points += 3;
  if (!isPlaceholderAlbum(fields.album)) points += 2;
  if (fields.trackNumber) points += 1;
  if (fields.year && isValidYear(fields.year)) points += 1;
  if (cleanText(fields.genre)) points += 1;
  if (hasCover) points += 1;

  return {
    issues,
    needsAttention: issues.some((issue) => issue.severity === 'warning'),
    completeness: Math.round((points / 12) * 100),
  };
}

export function coverUrlFor(scanId: string, track: Track, cover: CoverEdit): string | null {
  if (cover.kind === 'url') return cover.url;
  if (cover.kind === 'data') return cover.dataUrl;
  if (cover.kind === 'none') return null;
  return track.coverKey ? `/api/scans/${encodeURIComponent(scanId)}/covers/${encodeURIComponent(track.coverKey)}` : null;
}

export function getTrackState(scanId: string, track: Track, edit?: TrackEdit): TrackState {
  const fields = edit ? edit.fields : track.tags;
  const cover: CoverEdit = edit ? edit.cover : { kind: 'keep' };
  const coverUrl = coverUrlFor(scanId, track, cover);
  const hasCover = cover.kind === 'none' ? false : cover.kind === 'keep' ? Boolean(track.coverKey) : true;
  const scoring = scoreFields(fields, hasCover);
  return {
    fields,
    cover,
    coverUrl,
    hasCover,
    ...scoring,
    isEdited: Boolean(edit),
    source: edit?.source,
  };
}

function normalizeFields(fields: TrackTags): TrackTags {
  return {
    title: cleanText(fields.title),
    artist: cleanText(fields.artist),
    albumArtist: cleanText(fields.albumArtist),
    album: cleanText(fields.album),
    year: Number.isFinite(Number(fields.year)) && Number(fields.year) > 0 ? Math.round(Number(fields.year)) : null,
    trackNumber: Number.isFinite(Number(fields.trackNumber)) && Number(fields.trackNumber) > 0 ? Math.round(Number(fields.trackNumber)) : null,
    trackTotal: Number.isFinite(Number(fields.trackTotal)) && Number(fields.trackTotal) > 0 ? Math.round(Number(fields.trackTotal)) : null,
    discNumber: Number.isFinite(Number(fields.discNumber)) && Number(fields.discNumber) > 0 ? Math.round(Number(fields.discNumber)) : null,
    discTotal: Number.isFinite(Number(fields.discTotal)) && Number(fields.discTotal) > 0 ? Math.round(Number(fields.discTotal)) : null,
    genre: cleanText(fields.genre),
  };
}

export function fieldsEqual(a: TrackTags, b: TrackTags): boolean {
  const x = normalizeFields(a);
  const y = normalizeFields(b);
  return (
    x.title === y.title &&
    x.artist === y.artist &&
    x.albumArtist === y.albumArtist &&
    x.album === y.album &&
    x.year === y.year &&
    x.trackNumber === y.trackNumber &&
    x.trackTotal === y.trackTotal &&
    x.discNumber === y.discNumber &&
    x.discTotal === y.discTotal &&
    x.genre === y.genre
  );
}

export function coverEqual(a: CoverEdit, b: CoverEdit): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'url' && b.kind === 'url') return a.url === b.url;
  if (a.kind === 'data' && b.kind === 'data') return a.dataUrl === b.dataUrl;
  return true;
}

export function normalizeEdit(track: Track, fields: TrackTags, cover: CoverEdit, source?: string): TrackEdit | null {
  const normalized = normalizeFields(fields);
  let normalizedCover: CoverEdit = cover;
  if (cover.kind === 'none' && !track.coverKey) normalizedCover = { kind: 'keep' };
  const fieldsChanged = !fieldsEqual(normalized, track.tags);
  const coverChanged = normalizedCover.kind !== 'keep' && !(normalizedCover.kind === 'none' && !track.coverKey);
  if (!fieldsChanged && !coverChanged) return null;
  const edit: TrackEdit = { fields: normalized, cover: normalizedCover };
  if (source) edit.source = source;
  return edit;
}

export function autoFillFields(track: Track, current: TrackTags): { fields: TrackTags; changed: number } {
  const next: TrackTags = { ...current };
  let changed = 0;
  const guess = track.guessed;

  if (titleProblem(next.title) && cleanText(guess.title) && cleanText(guess.title) !== next.title) {
    next.title = cleanText(guess.title);
    changed++;
  }
  if (isPlaceholderArtist(next.artist) && cleanText(guess.artist) && cleanText(guess.artist) !== next.artist) {
    next.artist = cleanText(guess.artist);
    changed++;
  }
  if (isPlaceholderAlbum(next.album) && cleanText(guess.album) && cleanText(guess.album) !== next.album) {
    next.album = cleanText(guess.album);
    changed++;
  }
  if (!cleanText(next.albumArtist) && cleanText(guess.albumArtist)) {
    next.albumArtist = cleanText(guess.albumArtist);
    changed++;
  }
  if (!isValidYear(next.year) && guess.year && guess.year !== next.year) {
    next.year = guess.year;
    changed++;
  }
  if (!next.trackNumber && guess.trackNumber) {
    next.trackNumber = guess.trackNumber;
    changed++;
  }
  return { fields: normalizeFields(next), changed };
}

export function draftFromFields(fields: TrackTags): FieldDraft {
  const str = (value: number | null | undefined) => (value == null ? '' : String(value));
  return {
    title: fields.title || '',
    artist: fields.artist || '',
    albumArtist: fields.albumArtist || '',
    album: fields.album || '',
    year: str(fields.year),
    trackNumber: str(fields.trackNumber),
    trackTotal: str(fields.trackTotal),
    discNumber: str(fields.discNumber),
    discTotal: str(fields.discTotal),
    genre: fields.genre || '',
  };
}

export function intFromText(text: string): number | null {
  const trimmed = cleanText(text);
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isInteger(n) ? n : null;
}

export function fieldsFromDraft(draft: FieldDraft): TrackTags {
  return normalizeFields({
    title: draft.title,
    artist: draft.artist,
    albumArtist: draft.albumArtist,
    album: draft.album,
    year: intFromText(draft.year),
    trackNumber: intFromText(draft.trackNumber),
    trackTotal: intFromText(draft.trackTotal),
    discNumber: intFromText(draft.discNumber),
    discTotal: intFromText(draft.discTotal),
    genre: draft.genre,
  });
}

export function validateDraft(draft: FieldDraft): Partial<Record<'year' | 'trackNumber' | 'trackTotal' | 'discNumber' | 'discTotal', string>> {
  const errors: Partial<Record<'year' | 'trackNumber' | 'trackTotal' | 'discNumber' | 'discTotal', string>> = {};
  const trimmed = (s: string) => s.trim();
  if (trimmed(draft.year)) {
    const n = Number(trimmed(draft.year));
    if (!Number.isInteger(n) || n < 1900 || n > CURRENT_YEAR + 1) errors.year = `Use a year from 1900 to ${CURRENT_YEAR + 1}.`;
  }
  if (trimmed(draft.trackNumber)) {
    const n = Number(trimmed(draft.trackNumber));
    if (!Number.isInteger(n) || n < 1 || n > 199) errors.trackNumber = 'Use a whole number from 1 to 199.';
  }
  if (trimmed(draft.trackTotal)) {
    const n = Number(trimmed(draft.trackTotal));
    if (!Number.isInteger(n) || n < 1 || n > 999) errors.trackTotal = 'Use a whole number from 1 to 999.';
  }
  if (trimmed(draft.discNumber)) {
    const n = Number(trimmed(draft.discNumber));
    if (!Number.isInteger(n) || n < 1 || n > 99) errors.discNumber = 'Use a whole number from 1 to 99.';
  }
  if (trimmed(draft.discTotal)) {
    const n = Number(trimmed(draft.discTotal));
    if (!Number.isInteger(n) || n < 1 || n > 99) errors.discTotal = 'Use a whole number from 1 to 99.';
  }
  return errors;
}

export function fieldsFromCandidate(candidate: LookupCandidate, current: TrackTags, currentCover: CoverEdit): { fields: TrackTags; cover: CoverEdit } {
  const fields: TrackTags = {
    title: cleanText(candidate.title) || current.title,
    artist: cleanText(candidate.artist) || current.artist,
    albumArtist: cleanText(candidate.albumArtist || candidate.artist) || current.albumArtist,
    album: cleanText(candidate.album) || current.album,
    year: candidate.year ?? current.year,
    trackNumber: candidate.trackNumber ?? current.trackNumber,
    trackTotal: candidate.trackTotal ?? current.trackTotal,
    discNumber: candidate.discNumber ?? current.discNumber,
    discTotal: candidate.discTotal ?? current.discTotal,
    genre: cleanText(candidate.genre) || current.genre,
  };
  const cover: CoverEdit = candidate.coverUrl ? { kind: 'url', url: candidate.coverUrl } : currentCover;
  return { fields: normalizeFields(fields), cover };
}

export function hintsForLookup(track: Track, fields: TrackTags): { title: string; artist: string; album: string; duration: number | null } {
  const title = !titleProblem(fields.title) ? cleanText(fields.title) : cleanText(track.guessed.title || fields.title);
  const artist = !isPlaceholderArtist(fields.artist) ? cleanText(fields.artist) : cleanText(track.guessed.artist || '');
  const album = !isPlaceholderAlbum(fields.album) ? cleanText(fields.album) : cleanText(track.guessed.album || '');
  return { title, artist, album, duration: track.duration };
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds + 0.0001);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatBitrate(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps)) return '—';
  return `${Math.max(1, Math.round(bps / 1000))} kbps`;
}

export function pluralize(count: number, singular: string, plural?: string): string {
  if (count === 1) return `${count} ${singular}`;
  if (plural) return `${count} ${plural}`;
  const words = singular.split(' ');
  const last = words.pop() || '';
  let changed = `${last}s`;
  if (/[^aeiou]y$/i.test(last)) changed = `${last.slice(0, -1)}ies`;
  else if (/(s|x|z|ch|sh)$/i.test(last)) changed = `${last}es`;
  return `${count} ${[...words, changed].join(' ')}`;
}

export function displayFolder(folder: string, rootName: string): string {
  if (!folder || folder === '.') return rootName;
  return folder.split('/').filter(Boolean).pop() || folder;
}

export function displayTitle(track: Track, fields: TrackTags): string {
  return cleanText(fields.title) || stripExtension(track.filename);
}

export function displayArtist(fields: TrackTags): string {
  return isPlaceholderArtist(fields.artist) ? '' : cleanText(fields.artist);
}

export function warningMessages(issues: Issue[]): string[] {
  return issues.filter((issue) => issue.severity === 'warning').map((issue) => issue.message);
}

export function infoMessages(issues: Issue[]): string[] {
  return issues.filter((issue) => issue.severity === 'info').map((issue) => issue.message);
}

export function searchableText(track: Track, fields: TrackTags): string {
  return [
    fields.title,
    fields.artist,
    fields.album,
    fields.albumArtist,
    fields.genre,
    track.filename,
    track.relPath,
    track.format,
  ]
    .join(' ')
    .toLowerCase();
}

export function confidenceLabel(confidence: LookupCandidate['confidence']): string {
  if (confidence === 'strong') return 'Strong match';
  if (confidence === 'possible') return 'Possible match';
  if (confidence === 'weak') return 'Weak match';
  return 'Search result';
}

export function pathLeaf(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || value;
}

export interface MediaKindInfo {
  kind: MediaKind;
  view: 'tapes' | 'cds' | 'vinyl';
  navLabel: string;
  studioLabel: string;
  title: string;
  intro: string;
  emptyTitle: string;
  emptyText: string;
  collectionLabel: string;
  recordingLabel: string;
  singular: string;
  plural: string;
  badgeLabel: string;
  openAction: string;
  playLabel: string;
  pauseLabel: string;
  keepFullLabel: string;
  cleanupLabel: string;
  cleanupHint: string;
  cleanupOn: string;
  songsOnLabel: string;
  hint: string;
  gapLegend: string;
  albumFallback: string;
  splitStepTitle: string;
  openStudioAction: string;
  splitAction: string;
}

export const CAPTURE_KIND_ORDER: MediaKind[] = ['tape', 'cd', 'vinyl'];

export const MEDIA_KINDS: Record<MediaKind, MediaKindInfo> = {
  tape: {
    kind: 'tape',
    view: 'tapes',
    navLabel: 'Tapes',
    studioLabel: 'Tape Studio',
    title: 'Turn old tapes into songs.',
    intro: 'Listen, check the quiet gaps, and give every song a name. Muzer cuts each song into its own tagged track when you make the clean copy. Your recordings are only read.',
    emptyTitle: 'No tape recordings found in this folder',
    emptyText: 'Muzer looks for long recordings, and for files or folders with tape, cassette, reel or side A / B in the name. Add your tape captures to the music folder, then scan again.',
    collectionLabel: 'Tape recordings',
    recordingLabel: 'tape recording',
    singular: 'tape',
    plural: 'tapes',
    badgeLabel: 'Tape recording',
    openAction: 'Open tape',
    playLabel: 'Play tape',
    pauseLabel: 'Pause tape',
    keepFullLabel: 'Also keep the full tape as one file',
    cleanupLabel: 'Reduce tape hiss in the new songs',
    cleanupHint: 'Applies gentle noise reduction and a soft fade in and out to each cut song. Your recording is not changed.',
    cleanupOn: 'Hiss reduction is on.',
    songsOnLabel: 'Songs on this tape',
    hint: 'Muzer spots long recordings, and files with “tape”, “cassette”, “reel” or “side A / B” in the name.',
    gapLegend: 'Quiet gap or tape hiss',
    albumFallback: 'Tape recordings',
    splitStepTitle: 'Split the old tapes',
    openStudioAction: 'Open Tape Studio',
    splitAction: 'Split tapes into songs',
  },
  cd: {
    kind: 'cd',
    view: 'cds',
    navLabel: 'CDs',
    studioLabel: 'CD Studio',
    title: 'Turn CD captures into songs.',
    intro: 'Listen, check the quiet gaps, and give every song a name on a long CD capture or mix. Muzer cuts each song into its own tagged track when you make the clean copy. Your recordings are only read.',
    emptyTitle: 'No CD captures found in this folder',
    emptyText: 'Muzer looks for long recordings, and for files or folders with CD, compact disc, CD 1, disc image, disc rip or CD mix in the name. Add your CD captures to the music folder, then scan again.',
    collectionLabel: 'CD recordings',
    recordingLabel: 'CD capture',
    singular: 'CD capture',
    plural: 'CD captures',
    badgeLabel: 'CD capture',
    openAction: 'Open CD',
    playLabel: 'Play CD',
    pauseLabel: 'Pause CD',
    keepFullLabel: 'Also keep the full CD capture as one file',
    cleanupLabel: 'Reduce noise in the new songs',
    cleanupHint: 'Applies gentle filtering, noise reduction and a soft fade in and out to each cut song. Your recording is not changed.',
    cleanupOn: 'Gentle noise reduction is on.',
    songsOnLabel: 'Songs on this CD',
    hint: 'Muzer spots long recordings, and files or folders with “CD”, “compact disc”, “CD 1”, “disc image”, “disc rip” or “CD mix” in the name.',
    gapLegend: 'Quiet gap or silence between songs',
    albumFallback: 'CD recordings',
    splitStepTitle: 'Split the CD captures',
    openStudioAction: 'Open CD Studio',
    splitAction: 'Split CD captures into songs',
  },
  vinyl: {
    kind: 'vinyl',
    view: 'vinyl',
    navLabel: 'Vinyl / Records',
    studioLabel: 'Vinyl & Records Studio',
    title: 'Turn vinyl and records into songs.',
    intro: 'Listen, check the quiet gaps between tracks, and give every song a name. Muzer cuts each song into its own tagged track when you make the clean copy. Your recordings are only read.',
    emptyTitle: 'No vinyl or record recordings found in this folder',
    emptyText: 'Muzer looks for long recordings, and for files or folders with vinyl, LP, record 1, record rip, record player, needle drop, turntable or RPM in the name. Add your vinyl and record captures to the music folder, then scan again.',
    collectionLabel: 'Vinyl & record recordings',
    recordingLabel: 'vinyl or record capture',
    singular: 'record capture',
    plural: 'vinyl and record captures',
    badgeLabel: 'Vinyl / record capture',
    openAction: 'Open record',
    playLabel: 'Play record',
    pauseLabel: 'Pause record',
    keepFullLabel: 'Also keep the full record side as one file',
    cleanupLabel: 'Reduce noise and rumble in the new songs',
    cleanupHint: 'Applies gentle rumble and noise reduction plus a soft fade in and out to each cut song. Your recording is not changed.',
    cleanupOn: 'Noise and rumble reduction is on.',
    songsOnLabel: 'Songs on this record',
    hint: 'Muzer spots long recordings, and files or folders with “vinyl”, “LP”, “record 1”, “record rip”, “needle drop” or “RPM” in the name.',
    gapLegend: 'Quiet gap or space between tracks',
    albumFallback: 'Vinyl recordings',
    splitStepTitle: 'Split the vinyl and records',
    openStudioAction: 'Open Vinyl & Records Studio',
    splitAction: 'Split vinyl and records into songs',
  },
};

export function captureKindOf(track: Pick<Track, 'mediaKind' | 'tapeCandidate'>): MediaKind {
  if (track.mediaKind === 'cd' || track.mediaKind === 'vinyl' || track.mediaKind === 'tape') return track.mediaKind;
  return 'tape';
}

export function captureKindForView(view: ViewName): MediaKind | null {
  if (view === 'tapes') return 'tape';
  if (view === 'cds') return 'cd';
  if (view === 'vinyl') return 'vinyl';
  return null;
}

export function captureTracksOf(tracks: Track[], kind: MediaKind): Track[] {
  return tracks.filter((track) => track.tapeCandidate && captureKindOf(track) === kind);
}

export function joinWithAnd(labels: string[]): string {
  if (labels.length === 0) return '';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}
