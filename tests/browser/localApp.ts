import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, spawnMuzerServer, stopServer, waitForHealth } from './server';

export interface LocalMuzerApp {
  baseURL: string;
  root: string;
  musicDir: string;
  extraDir: string;
  stateDir: string;
  stop: (options?: { keepRoot?: boolean }) => Promise<void>;
}

export interface LaunchLocalAppOptions {
  /** Reuse the temporary root from an earlier launch to test a restart. */
  root?: string;
}

/** Start a normal local-mode server with temporary music folders and SQLite catalog state. */
export async function launchLocalApp(options: LaunchLocalAppOptions = {}): Promise<LocalMuzerApp> {
  const root = options.root ? path.resolve(options.root) : await fs.mkdtemp(path.join(os.tmpdir(), 'muzer-local-browser-'));
  const stateDir = path.join(root, 'state');
  const musicDir = path.join(root, 'Music');
  const extraDir = path.join(root, 'Extra Music');
  if (!options.root) {
    await fs.cp(path.join(ROOT, 'demo-library'), musicDir, { recursive: true });
    await fs.mkdir(extraDir, { recursive: true });
    await fs.copyFile(
      path.join(musicDir, 'Unsorted', 'Take Five (Remastered).mp3'),
      path.join(extraDir, '03 - Take Five (Remastered).mp3'),
    );
  }
  const port = await freePort();
  const baseURL = `http://127.0.0.1:${port}`;
  const { child, getLog, getError } = spawnMuzerServer({
    MUZER_DEMO_ONLY: '0',
    TIDY_DEMO_ONLY: '0',
    MUZER_STATE_DIR: stateDir,
    HOST: '127.0.0.1',
    PORT: String(port),
  });

  try {
    await waitForHealth(baseURL, child, getLog, { requireCatalog: true, getError });
  } catch (error) {
    await stopServer(child);
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
    throw error;
  }

  return {
    baseURL,
    root,
    musicDir,
    extraDir,
    stateDir,
    stop: async ({ keepRoot = false }: { keepRoot?: boolean } = {}) => {
      await stopServer(child);
      if (!keepRoot) await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    },
  };
}
