// Bug report helpers for Muzer.
//
// Everything collected here is on an allowlist: app version, platform details
// and recent error messages. Music paths, file names, catalog/history data,
// tokens and account details are never read. Free-text values are redacted
// before they reach the report.

export const APP_NAME = 'Muzer';
export const GITHUB_ISSUE_URL = 'https://github.com/MadZombie83/Muzer/issues/new';
export const MAX_ERRORS = 5;
export const MAX_ERROR_MESSAGE_LENGTH = 200;
export const MAX_ERROR_EVENT_LENGTH = 1000;
export const MAX_NOTES_LENGTH = 4000;
export const MAX_ISSUE_BODY = 6000;
export const MAX_ISSUE_TITLE = 100;
export const MAX_ISSUE_URL_LENGTH = 7500;

export interface BugReportEnvironment {
  userAgent: string;
  platform: string;
  language: string;
  online: boolean;
  standalone: boolean;
  screen: string;
  viewport: string;
  devicePixelRatio: number;
  electron: boolean;
}

export interface BugReportInput {
  version: string;
  view?: string;
  demo?: boolean;
  serverPlatform?: string;
  notes?: string;
  errors?: string[];
  now?: Date;
  environment?: BugReportEnvironment;
}

interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  language?: string;
  onLine?: boolean;
  standalone?: boolean;
}

interface ScreenLike {
  width?: number;
  height?: number;
}

interface WindowLike {
  navigator?: NavigatorLike;
  screen?: ScreenLike;
  innerWidth?: number;
  innerHeight?: number;
  devicePixelRatio?: number;
  matchMedia?: (query: string) => { matches: boolean };
}

export interface ErrorCaptureTarget {
  addEventListener(type: 'error' | 'unhandledrejection', listener: (event: Event) => void): void;
  removeEventListener(type: 'error' | 'unhandledrejection', listener: (event: Event) => void): void;
}

const recentErrors: string[] = [];

function singleLine(value: unknown, maxLength: number): string {
  const text = typeof value === 'string' ? value : String(value ?? '');
  const flattened = text.replace(/\s+/g, ' ').trim();
  return flattened.length > maxLength ? flattened.slice(0, maxLength) : flattened;
}

/**
 * Remove common private values from an automatically collected string.
 * This is a safety net, not a guarantee: the report never includes library,
 * catalog, history or account data in the first place.
 */
export function redactSensitive(value: unknown): string {
  let text = typeof value === 'string' ? value : String(value ?? '');

  // Web and file URLs (query strings and tokens disappear with the URL).
  text = text.replace(/\b(?:https?|ftp|file|ws|wss):\/\/[^\s<>"']+/gi, '[url]');
  // Email addresses.
  text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]');
  // Windows UNC paths and drive paths.
  text = text.replace(/\\\\[^\s"'<>|]+/g, '[path]');
  text = text.replace(/\b[A-Za-z]:\\(?:[^\\\s"'<>|]+\\)*[^\\\s"'<>|]*/g, '[path]');
  // Home-relative paths (~/folder or ~\folder).
  text = text.replace(/(^|\s)~(?:[\\/][^\s"'<>]*)+/g, '$1[path]');
  // POSIX absolute paths such as /home/name/Music or /Users/name/file.txt.
  text = text.replace(/(^|[\s"'(=,:])\/[^\s/"'<>()]+(?:\/[^\s/"'<>()]*)*/g, '$1[path]');
  // IPv4 addresses.
  text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]');
  // IPv6 addresses: full form (at least three colons) and compressed "::" form.
  text = text.replace(/\b(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}\b/g, '[ip]');
  text = text.replace(/\b(?:[0-9a-fA-F]{1,4}:){1,7}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?\b/g, '[ip]');
  text = text.replace(/(^|[\s"'(=])::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?\b/g, '$1[ip]');
  // Long token-like strings and hashes.
  text = text.replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[token]');
  text = text.replace(/[A-Za-z0-9+/]{32,}={0,2}/g, '[token]');

  return text;
}

export function sanitizeErrorMessage(value: unknown): string {
  const raw = value instanceof Error ? value.message : typeof value === 'string' ? value : value == null ? '' : String(value);
  return singleLine(redactSensitive(raw), MAX_ERROR_MESSAGE_LENGTH);
}

export function recordAppError(value: unknown): void {
  const message = sanitizeErrorMessage(value);
  if (!message) return;
  recentErrors.push(message);
  while (recentErrors.length > MAX_ERRORS) recentErrors.shift();
}

export function getRecentErrors(): string[] {
  return [...recentErrors];
}

export function clearRecentErrors(): void {
  recentErrors.length = 0;
}

/**
 * Listen for uncaught script errors and unhandled promise rejections so the
 * bug report can include short, redacted error messages. Returns a cleanup
 * function.
 */
export function installErrorCapture(target?: ErrorCaptureTarget): () => void {
  const host = target ?? (typeof window !== 'undefined' ? (window as unknown as ErrorCaptureTarget) : null);
  if (!host) return () => {};

  const onError = (event: Event) => {
    const errorEvent = event as ErrorEvent;
    const detail = errorEvent.error instanceof Error
      ? errorEvent.error.message
      : typeof errorEvent.message === 'string' && errorEvent.message
        ? errorEvent.message
        : 'Unknown script error';
    recordAppError(detail);
  };
  const onRejection = (event: Event) => {
    const reason = (event as PromiseRejectionEvent).reason;
    const detail = reason instanceof Error
      ? reason.message
      : typeof reason === 'string' && reason
        ? reason
        : 'Unhandled promise rejection';
    recordAppError(detail);
  };

  host.addEventListener('error', onError);
  host.addEventListener('unhandledrejection', onRejection);
  return () => {
    host.removeEventListener('error', onError);
    host.removeEventListener('unhandledrejection', onRejection);
  };
}

export function collectEnvironment(source?: WindowLike): BugReportEnvironment {
  const view: WindowLike = source ?? (typeof window !== 'undefined' ? (window as unknown as WindowLike) : {});
  const nav: NavigatorLike = view.navigator ?? {};
  const screen: ScreenLike = view.screen ?? {};

  let standalone = false;
  if (typeof view.matchMedia === 'function') {
    try {
      standalone = view.matchMedia('(display-mode: standalone)').matches === true;
    } catch {
      standalone = false;
    }
  }
  if (!standalone && nav.standalone === true) standalone = true;

  const userAgent = typeof nav.userAgent === 'string' ? nav.userAgent : '';
  const width = typeof screen.width === 'number' && Number.isFinite(screen.width) ? Math.round(screen.width) : 0;
  const height = typeof screen.height === 'number' && Number.isFinite(screen.height) ? Math.round(screen.height) : 0;
  const viewportWidth = typeof view.innerWidth === 'number' && Number.isFinite(view.innerWidth) ? Math.round(view.innerWidth) : 0;
  const viewportHeight = typeof view.innerHeight === 'number' && Number.isFinite(view.innerHeight) ? Math.round(view.innerHeight) : 0;
  const ratio = typeof view.devicePixelRatio === 'number' && Number.isFinite(view.devicePixelRatio) ? view.devicePixelRatio : 1;

  return {
    userAgent: singleLine(redactSensitive(userAgent), 240),
    platform: singleLine(redactSensitive(typeof nav.platform === 'string' ? nav.platform : ''), 80),
    language: singleLine(redactSensitive(typeof nav.language === 'string' ? nav.language : ''), 20),
    online: nav.onLine !== false,
    standalone,
    screen: `${width}x${height}`,
    viewport: `${viewportWidth}x${viewportHeight}`,
    devicePixelRatio: Math.round(ratio * 100) / 100,
    electron: /electron/i.test(userAgent),
  };
}

export function normalizeNotes(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  return text.replace(/\r\n?/g, '\n').trim().slice(0, MAX_NOTES_LENGTH);
}

export function formatReport(input: BugReportInput): string {
  const version = singleLine(input.version || 'unknown', 40);
  const environment = input.environment ?? collectEnvironment();
  const errors = (input.errors ?? getRecentErrors())
    .map((value) => sanitizeErrorMessage(value))
    .filter(Boolean)
    .slice(-MAX_ERRORS);
  const notes = normalizeNotes(input.notes);
  const now = input.now ?? new Date();
  const timestamp = Number.isNaN(now.getTime()) ? new Date(0) : now;

  const lines = [
    `${APP_NAME} bug report`,
    '='.repeat(`${APP_NAME} bug report`.length),
    '',
    `App: ${APP_NAME} ${version}`,
    `Generated (UTC): ${timestamp.toISOString()}`,
    `Shell: ${environment.electron ? 'Desktop (Electron)' : 'Web browser'}`,
    `Server platform: ${singleLine(redactSensitive(input.serverPlatform || 'unknown'), 40)}`,
    `Current view: ${singleLine(redactSensitive(input.view || 'unknown'), 40)}`,
    `Demo mode: ${input.demo ? 'yes' : 'no'}`,
    '',
    'Environment',
    '-----------',
    `User agent: ${environment.userAgent || 'unknown'}`,
    `Platform: ${environment.platform || 'unknown'}`,
    `Language: ${environment.language || 'unknown'}`,
    `Online: ${environment.online ? 'yes' : 'no'}`,
    `Standalone: ${environment.standalone ? 'yes' : 'no'}`,
    `Screen: ${environment.screen}`,
    `Viewport: ${environment.viewport}`,
    `Device pixel ratio: ${environment.devicePixelRatio}`,
    '',
    'Recent app errors',
    '-----------------',
    errors.length ? errors.map((message) => `- ${message}`).join('\n') : '(none captured)',
    '',
    'User notes',
    '----------',
    notes || '(none provided)',
  ];

  return `${lines.join('\n')}\n`;
}

export function reportFileName(version: string, now: Date = new Date()): string {
  const safeVersion = singleLine(version || '', 40).replace(/[^A-Za-z0-9._-]/g, '_') || 'unknown';
  const date = Number.isNaN(now.getTime()) ? new Date(0) : now;
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');
  return `bug-report-muzer-${safeVersion}-${stamp}.txt`;
}

export function buildIssueTitle(version: string): string {
  const safeVersion = singleLine(version || '', 40) || 'unknown';
  const title = `Bug report: ${APP_NAME} ${safeVersion}`;
  return title.length > MAX_ISSUE_TITLE ? `${title.slice(0, MAX_ISSUE_TITLE - 3)}...` : title;
}

function buildIssueLink(title: string, body: string): string {
  const params = new URLSearchParams();
  params.set('title', title);
  params.set('body', body);
  return `${GITHUB_ISSUE_URL}?${params.toString()}`;
}

/**
 * Build a prefilled GitHub issue link. The body is shortened to fit both the
 * 6000-character limit and a safe URL length; the full report stays available
 * through "Copy report" or "Download report".
 */
export function buildIssueUrl(report: string, version: string, title?: string): string {
  const finalTitle = singleLine(title || buildIssueTitle(version), MAX_ISSUE_TITLE);
  const suffix = '\n\n[Shortened to fit in a GitHub issue link. Use "Copy report" for the full text.]';
  let body = report;

  const tooLong = (value: string) => value.length > MAX_ISSUE_BODY || buildIssueLink(finalTitle, value).length > MAX_ISSUE_URL_LENGTH;
  if (tooLong(body)) {
    const fits = (length: number) => !tooLong(`${body.slice(0, length).trimEnd()}${suffix}`);
    let low = 0;
    let high = Math.min(body.length, MAX_ISSUE_BODY);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (fits(mid)) low = mid;
      else high = mid - 1;
    }
    body = low > 0 ? `${body.slice(0, low).trimEnd()}${suffix}` : suffix.trim();
  }

  return buildIssueLink(finalTitle, body);
}
