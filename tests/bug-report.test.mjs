// Unit tests for the Muzer bug report helpers.
// Run with: npm run test:bug-report
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIssueTitle,
  buildIssueUrl,
  clearRecentErrors,
  collectEnvironment,
  formatReport,
  getRecentErrors,
  installErrorCapture,
  recordAppError,
  redactSensitive,
  reportFileName,
} from '../src/lib/bug-report.ts';

const ENVIRONMENT = {
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/45.8.2 Chrome/140.0.0.0 Safari/537.36',
  platform: 'Win32',
  language: 'en-US',
  online: true,
  standalone: false,
  screen: '1920x1080',
  viewport: '1280x720',
  devicePixelRatio: 1.25,
  electron: true,
};

const NOW = new Date('2026-12-22T00:51:10.000Z');

test('redactSensitive removes emails, URLs, IPs, paths and tokens', () => {
  const input = [
    'user@example.com',
    'https://example.test/library?token=abc123',
    '192.168.1.25',
    '2001:db8::1',
    '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
    'C:\\Users\\sam\\Music\\song.mp3',
    'D:\\Private\\Collection\\track.flac',
    '\\\\nas\\share\\music\\song.mp3',
    '/home/sam/Music/song.mp3',
    '~/Music/song.mp3',
    'abcdef0123456789abcdef0123456789',
    'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6',
  ].join(' ');
  const redacted = redactSensitive(input);
  for (const secret of ['user@example.com', 'example.test', 'abc123', '192.168.1.25', '2001:db8', 'C:\\Users\\sam', '/home/sam', '~/Music', 'abcdef0123', 'A1b2C3d4E5f6']) {
    assert.equal(redacted.includes(secret), false, `still contains ${secret}: ${redacted}`);
  }
  assert.match(redacted, /\[email\]/);
  assert.match(redacted, /\[url\]/);
  assert.match(redacted, /\[ip\]/);
  assert.match(redacted, /\[path\]/);
  assert.match(redacted, /\[token\]/);
  assert.equal(redacted.includes('song.mp3'), false);
});

test('redactSensitive keeps ordinary error text and clock times', () => {
  const input = 'Failed to read audio metadata at 12:34:56 after 3 retries.';
  assert.equal(redactSensitive(input), input);
});

test('collectEnvironment reads only allowlisted values', () => {
  const env = collectEnvironment({
    navigator: { userAgent: ENVIRONMENT.userAgent, platform: 'Win32', language: 'en-US', onLine: true },
    screen: { width: 1920, height: 1080 },
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1.25,
    matchMedia: () => ({ matches: false }),
    // Extra properties must be ignored.
    localStorage: { getItem: () => 'secret' },
    location: { href: 'http://192.168.1.5:3000/room/123456' },
  });
  assert.equal(env.electron, true);
  assert.equal(env.platform, 'Win32');
  assert.equal(env.screen, '1920x1080');
  assert.equal(env.viewport, '1280x720');
  assert.equal(env.devicePixelRatio, 1.25);
  assert.equal(env.online, true);
  assert.equal(env.standalone, false);
});

test('collectEnvironment detects standalone web apps', () => {
  const env = collectEnvironment({
    navigator: { userAgent: 'Mozilla/5.0', platform: 'Linux x86_64', language: 'de', onLine: false },
    screen: { width: 800, height: 600 },
    innerWidth: 400,
    innerHeight: 600,
    matchMedia: (query) => ({ matches: query.includes('standalone') }),
  });
  assert.equal(env.electron, false);
  assert.equal(env.online, false);
  assert.equal(env.standalone, true);
});

test('formatReport includes diagnostics and appended user notes', () => {
  const report = formatReport({
    version: '2.0.0',
    view: 'library',
    demo: true,
    serverPlatform: 'win32',
    notes: '  Clicked Export and nothing happened.\nExpected a receipt.  ',
    errors: ['Cannot read C:\\Users\\sam\\Music\\song.flac token abcdef0123456789abcdef0123456789'],
    now: NOW,
    environment: ENVIRONMENT,
  });
  assert.match(report, /^Muzer bug report/);
  assert.match(report, /App: Muzer 2\.0\.0/);
  assert.match(report, /Generated \(UTC\): 2026-12-22T00:51:10\.000Z/);
  assert.match(report, /Shell: Desktop \(Electron\)/);
  assert.match(report, /Server platform: win32/);
  assert.match(report, /Current view: library/);
  assert.match(report, /Demo mode: yes/);
  assert.match(report, /Screen: 1920x1080/);
  assert.match(report, /User notes\n----------\nClicked Export and nothing happened\.\nExpected a receipt\.\n$/);
  assert.equal(report.includes('C:\\Users\\sam'), false);
  assert.equal(report.includes('song.flac'), false);
  assert.equal(report.includes('abcdef0123456789'), false);
  assert.match(report, /- Cannot read \[path\] token \[token\]/);
});

test('formatReport handles no notes and no errors', () => {
  const report = formatReport({ version: '2.0.0', notes: '   ', errors: [], now: NOW, environment: { ...ENVIRONMENT, electron: false } });
  assert.match(report, /Shell: Web browser/);
  assert.match(report, /Demo mode: no/);
  assert.match(report, /Recent app errors\n-----------------\n\(none captured\)/);
  assert.match(report, /User notes\n----------\n\(none provided\)/);
});

test('recordAppError keeps the last five short, redacted messages', () => {
  clearRecentErrors();
  for (let index = 1; index <= 7; index += 1) recordAppError(`Problem ${index} at /home/sam/file${index}.txt`);
  const errors = getRecentErrors();
  assert.equal(errors.length, 5);
  assert.equal(errors[0], 'Problem 3 at [path]');
  assert.equal(errors[4], 'Problem 7 at [path]');
  assert.equal(errors.join(' ').includes('/home/sam'), false);

  clearRecentErrors();
  recordAppError('Problem '.repeat(80));
  assert.equal(getRecentErrors()[0].length, 200);
  clearRecentErrors();
});

test('installErrorCapture records errors and rejections, then cleans up', () => {
  clearRecentErrors();
  const listeners = new Map();
  const target = {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };
  const cleanup = installErrorCapture(target);
  assert.equal(listeners.get('error').size, 1);
  assert.equal(listeners.get('unhandledrejection').size, 1);

  for (const listener of listeners.get('error')) listener({ error: new Error('Boom at /Users/sam/Music') });
  for (const listener of listeners.get('unhandledrejection')) listener({ reason: 'Rejected token abcdef0123456789abcdef0123456789' });

  const errors = getRecentErrors();
  assert.equal(errors.length, 2);
  assert.equal(errors[0], 'Boom at [path]');
  assert.match(errors[1], /Rejected token \[token\]/);

  cleanup();
  assert.equal(listeners.get('error').size, 0);
  assert.equal(listeners.get('unhandledrejection').size, 0);
  clearRecentErrors();
});

test('buildIssueUrl prefills title and body and round-trips through URLSearchParams', () => {
  const report = formatReport({ version: '2.0.0', notes: 'Audio & video? <ok> #1', errors: [], now: NOW, environment: ENVIRONMENT });
  const url = buildIssueUrl(report, '2.0.0');
  assert.equal(url.startsWith('https://github.com/MadZombie83/Muzer/issues/new?'), true);
  assert.equal(url.includes(' '), false);
  assert.equal(url.includes('\n'), false);
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('title'), 'Bug report: Muzer 2.0.0');
  assert.equal(parsed.searchParams.get('body'), report);
  assert.match(parsed.searchParams.get('body'), /Audio & video\? <ok> #1/);
});

test('buildIssueUrl truncates a long body and keeps a safe length', () => {
  const suffix = /\[Shortened to fit in a GitHub issue link\. Use "Copy report" for the full text\.\]$/;
  const longUrl = buildIssueUrl('A'.repeat(9000), '2.0.0');
  const longBody = new URL(longUrl).searchParams.get('body');
  assert.equal(longBody.length <= 6000, true, `body length ${longBody.length}`);
  assert.equal(longUrl.length <= 7500, true, `url length ${longUrl.length}`);
  assert.match(longBody, suffix);

  const specialReport = formatReport({
    version: '2.0.0',
    notes: '<&>#?% "quoted" / [brackets]\n'.repeat(400),
    errors: [],
    now: NOW,
    environment: ENVIRONMENT,
  });
  assert.equal(specialReport.length > 0, true);
  const specialUrl = buildIssueUrl(specialReport, '2.0.0');
  const specialBody = new URL(specialUrl).searchParams.get('body');
  assert.equal(specialBody.length <= 6000, true, `body length ${specialBody.length}`);
  assert.equal(specialUrl.length <= 7500, true, `url length ${specialUrl.length}`);
  assert.match(specialBody, suffix);
  assert.equal(buildIssueTitle('2.0.0'), 'Bug report: Muzer 2.0.0');
});

test('reportFileName uses a safe timestamped name', () => {
  assert.equal(reportFileName('2.0.0', NOW), 'bug-report-muzer-2.0.0-20261222-005110.txt');
  assert.equal(reportFileName('2.0 beta/1', NOW), 'bug-report-muzer-2.0_beta_1-20261222-005110.txt');
});
