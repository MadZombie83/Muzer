import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export function spawnMuzerServer(env: Record<string, string>): { child: ChildProcess; getLog: () => string; getError: () => Error | null } {
  let log = '';
  let spawnError: Error | null = null;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.on('error', (error) => { spawnError = error; });
  child.stdout?.on('data', (chunk) => { log += String(chunk); });
  child.stderr?.on('data', (chunk) => { log += String(chunk); });
  return { child, getLog: () => log, getError: () => spawnError };
}

export async function waitForHealth(
  baseURL: string,
  child: ChildProcess,
  getLog: () => string,
  { requireCatalog = false, getError = () => null }: { requireCatalog?: boolean; getError?: () => Error | null } = {},
): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const error = getError();
    if (error) throw new Error(`Muzer server could not start: ${error.message}`);
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Muzer server exited early (${child.exitCode ?? child.signalCode}):\n${getLog()}`);
    }
    try {
      const response = await fetch(`${baseURL}/api/health`);
      if (response.ok) {
        const health = await response.json().catch(() => null) as { ffmpegTools?: boolean; catalog?: boolean } | null;
        if (health?.ffmpegTools !== true) {
          throw new Error('FFmpeg is not available for the browser tests. Run "npm ci", install FFmpeg, or set FFMPEG_PATH, then try again.');
        }
        if (requireCatalog && health.catalog !== true) {
          throw new Error('The SQLite catalog did not open for the browser tests.');
        }
        return;
      }
    } catch (error) {
      if (error instanceof Error && (error.message.startsWith('FFmpeg is not available') || error.message.includes('SQLite catalog'))) throw error;
      // The server is not listening yet.
    }
    await sleep(100);
  }
  throw new Error(`Muzer server did not start in time:\n${getLog()}`);
}

export async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(hardTimer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          if (!child.kill('SIGKILL')) finish();
        } catch {
          finish();
        }
      } else finish();
    }, 4000);
    const hardTimer = setTimeout(finish, 6000);
    child.once('exit', finish);
    child.once('error', finish);
    try {
      if (!child.kill('SIGTERM')) finish();
    } catch {
      finish();
    }
  });
}
