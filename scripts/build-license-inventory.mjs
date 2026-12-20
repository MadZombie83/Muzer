#!/usr/bin/env node
// Builds or checks the production npm dependency inventory and copied license files.
// Run "node scripts/build-license-inventory.mjs" after dependency changes.
// Run "node scripts/build-license-inventory.mjs --check" to verify without writing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const LICENSE_DIR = path.join(ROOT, 'licenses', 'npm');
const INVENTORY_PATH = path.join(ROOT, 'licenses', 'NPM-DEPENDENCIES.txt');

function productionClosure() {
  const listed = spawnSync('npm', ['ls', '--omit=dev', '--all', '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  let tree;
  try {
    tree = JSON.parse(listed.stdout || '{}');
  } catch {
    throw new Error(`Could not parse npm dependency tree: ${listed.stderr || listed.stdout}`);
  }
  const prod = new Set();
  const walk = (node) => {
    for (const [name, child] of Object.entries(node?.dependencies || {})) {
      if (child?.version) prod.add(`${name}@${child.version}`);
      walk(child);
    }
  };
  walk(tree);
  return prod;
}

function collect() {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const prod = productionClosure();
  const entries = [];
  for (const [key, meta] of Object.entries(lock.packages || {})) {
    if (!key.startsWith('node_modules/') || meta.dev) continue;
    const name = meta.name || key.split('node_modules/').pop();
    const id = `${name}@${meta.version}`;
    if (!prod.has(id)) continue;
    const dir = path.join(ROOT, key);
    const files = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((file) => /^(licen[cs]e|copying|notice)(\..*)?$/i.test(file) && fs.statSync(path.join(dir, file)).isFile())
      : [];
    let source = '';
    let file = '';
    if (files.length) {
      files.sort((a, b) => (/^license/i.test(a) ? -1 : 0) - (/^license/i.test(b) ? -1 : 0) || a.localeCompare(b));
      source = path.join(dir, files[0]);
      file = `${name.replace(/^@/, '').replaceAll('/', '__')}-${meta.version}.txt`;
    }
    entries.push({
      id,
      license: meta.license || 'see package',
      page: `https://www.npmjs.com/package/${name}/v/${meta.version}`,
      source,
      file,
    });
  }
  entries.sort((a, b) => a.id.localeCompare(b.id));
  const lines = [
    'Muzer — production npm dependency inventory',
    '',
    'This list covers the production dependency closure of the Muzer server and web app,',
    'including runtime packages and their type packages and install-time helpers.',
    'Each package keeps its own license. When a package ships a license file, that file',
    'is copied unmodified under licenses/npm/. Packages without a separate file keep the',
    'license stated in their package metadata and package page listed below.',
    '',
  ];
  for (const entry of entries) {
    lines.push(`${entry.id} — ${entry.license} — ${entry.page}${entry.file ? ` — licenses/npm/${entry.file}` : ''}`);
  }
  lines.push('', `Packages listed: ${entries.length}. License files copied: ${entries.filter((entry) => entry.file).length}.`, '');
  return { entries, inventory: lines.join('\n') };
}

const { entries, inventory } = collect();

if (checkOnly) {
  const errors = [];
  const current = fs.existsSync(INVENTORY_PATH) ? fs.readFileSync(INVENTORY_PATH, 'utf8') : '';
  if (current !== inventory) errors.push('licenses/NPM-DEPENDENCIES.txt is out of date. Run npm run licenses:build.');
  const expected = new Map(entries.filter((entry) => entry.file).map((entry) => [entry.file, entry.source]));
  const actual = fs.existsSync(LICENSE_DIR)
    ? fs.readdirSync(LICENSE_DIR).filter((file) => fs.statSync(path.join(LICENSE_DIR, file)).isFile())
    : [];
  for (const file of actual) {
    if (!expected.has(file)) errors.push(`unexpected file in licenses/npm: ${file}`);
  }
  for (const [file, source] of expected) {
    const target = path.join(LICENSE_DIR, file);
    if (!fs.existsSync(target)) errors.push(`missing license file: licenses/npm/${file}`);
    else if (!fs.readFileSync(target).equals(fs.readFileSync(source))) errors.push(`license file differs from source: licenses/npm/${file}`);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log(`ok  license inventory matches ${entries.length} production packages and ${expected.size} license files`);
} else {
  fs.mkdirSync(LICENSE_DIR, { recursive: true });
  const expectedNames = new Set(entries.filter((entry) => entry.file).map((entry) => entry.file));
  for (const file of fs.readdirSync(LICENSE_DIR)) {
    if (!expectedNames.has(file)) fs.rmSync(path.join(LICENSE_DIR, file), { recursive: true, force: true });
  }
  for (const entry of entries) {
    if (entry.file) fs.copyFileSync(entry.source, path.join(LICENSE_DIR, entry.file));
  }
  fs.writeFileSync(INVENTORY_PATH, inventory);
  console.log(`wrote inventory for ${entries.length} packages and copied ${expectedNames.size} license files`);
}
