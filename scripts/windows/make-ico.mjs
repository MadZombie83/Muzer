#!/usr/bin/env node
// Builds scripts/windows/muzer.ico from public/muzer-icon.png.
// The ICO holds PNG images for common Windows sizes, including 256 px Explorer art.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = path.join(ROOT, 'public', 'muzer-icon.png');
const target = path.join(ROOT, 'scripts', 'windows', 'muzer.ico');
const sizes = [16, 24, 32, 48, 64, 128, 256];

async function main() {
  const ffmpeg = require('ffmpeg-static');
  if (!ffmpeg || !fs.existsSync(ffmpeg)) throw new Error('ffmpeg-static is needed to resize the app icon.');
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'muzer-ico-'));
  try {
    const images = [];
    for (const size of sizes) {
      const png = path.join(work, `${size}.png`);
      execFileSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', source,
        '-vf', `scale=${size}:${size}:flags=lanczos`,
        '-frames:v', '1', '-pix_fmt', 'rgba', png,
      ]);
      images.push({ size, data: await fsp.readFile(png) });
    }
    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(images.length, 4);
    const directory = Buffer.alloc(16 * images.length);
    let offset = header.length + directory.length;
    images.forEach((image, index) => {
      const base = index * 16;
      directory.writeUInt8(image.size >= 256 ? 0 : image.size, base);
      directory.writeUInt8(image.size >= 256 ? 0 : image.size, base + 1);
      directory.writeUInt8(0, base + 2);
      directory.writeUInt8(0, base + 3);
      directory.writeUInt16LE(1, base + 4);
      directory.writeUInt16LE(32, base + 6);
      directory.writeUInt32LE(image.data.length, base + 8);
      directory.writeUInt32LE(offset, base + 12);
      offset += image.data.length;
    });
    await fsp.writeFile(target, Buffer.concat([header, directory, ...images.map((image) => image.data)]));
    console.log(`Built ${path.relative(ROOT, target)} (${images.length} sizes, ${fs.statSync(target).size} bytes)`);
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
