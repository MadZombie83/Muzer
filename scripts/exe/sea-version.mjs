// Helpers for keeping Node SEA blob generation aligned with the target runtime.
import { execFileSync } from 'node:child_process';

export function nodeVersion(binary) {
  try {
    return execFileSync(binary, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

export function verifySeaNodeVersions({ targetNodeVersion, builderPath, builderVersion }) {
  if (!builderVersion) {
    throw new Error(`The SEA builder Node was not found or could not run: ${builderPath}`);
  }
  if (!targetNodeVersion) {
    throw new Error('For a cross-build, pass --node-version <version> and --node-builder <path to a host Node of that same version>.');
  }
  if (builderVersion !== targetNodeVersion) {
    throw new Error(`The SEA blob must be made by Node ${targetNodeVersion}, but ${builderPath} is ${builderVersion}. Pass --node-builder <host Node ${targetNodeVersion}> (and --node-version ${targetNodeVersion} if needed).`);
  }
}
