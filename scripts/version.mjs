// One version for everything a release ships: the four npm packages, the gateway images and the CLI image.
//   node scripts/version.mjs 0.2.0            sets it everywhere (package.json files, their ranges on each other,
//                                             package-lock.json, the connector's VERSION, the installer's banner)
//   node scripts/version.mjs --check          fails if any of those places differ
//   node scripts/version.mjs --check 0.2.0    fails unless every place says 0.2.0 (the release workflow's gate)
// Container labels are not kept here: the release workflow stamps org.opencontainers.image.version at build time.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Published to npm, in publish order. */
export const PUBLISHED = [
  { name: '@agentkubeapp/spec', dir: 'packages/spec' },
  { name: '@agentkubeapp/api', dir: 'packages/api' },
  { name: '@agentkubeapp/core', dir: 'packages/core' },
  { name: 'agentkubeapp', dir: 'packages/cli' },
];
/** Not published, but shipped: the connector is the gateway images, which carry the release version. */
const SHIPPED = [{ name: '@agentkubeapp/connector', dir: 'packages/connector' }];
const VERSIONED = [...PUBLISHED, ...SHIPPED];
const NAMES = new Set(VERSIONED.map((p) => p.name));
const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const CONNECTOR_VERSION = 'packages/connector/src/version.ts';
const CONNECTOR_RE = /export const VERSION = '([^']*)';/;
const INSTALLER = 'scripts/install.sh';
// The banner's version sits in a fixed-width box: `%sv0.1.0%s   %s\n`; the spaces after it keep the right edge in place.
// The version and the spaces after it take 8 columns (v0.1.0 + 3 spaces = `v` and 8); a longer version pushes the edge out.
const INSTALLER_RE = /%sv(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)%s( +)%s\\n/;
const BANNER_WIDTH = 8;

const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const writeJson = (rel, v) => writeFileSync(path.join(ROOT, rel), `${JSON.stringify(v, null, 2)}\n`);

/** Every workspace package folder, from the root package.json's workspaces (only `dir/*` patterns are used here). */
function workspaceDirs() {
  const dirs = [];
  for (const w of readJson('package.json').workspaces ?? []) {
    if (!w.endsWith('/*')) { dirs.push(w); continue; }
    const parent = w.slice(0, -2);
    let names = [];
    try { names = readdirSync(path.join(ROOT, parent)).sort(); } catch { /* no such folder */ }
    for (const d of names) if (existsSync(path.join(ROOT, parent, d, 'package.json'))) dirs.push(`${parent}/${d}`);
  }
  return dirs;
}

/** Every place the version lives: { where, found } with found the version there (or a range for a dependency). */
export function places() {
  const out = [];
  for (const p of VERSIONED) out.push({ where: `${p.dir}/package.json version`, found: readJson(`${p.dir}/package.json`).version, exact: true });
  for (const dir of workspaceDirs()) {
    const pkg = readJson(`${dir}/package.json`);
    for (const f of DEP_FIELDS) for (const [n, r] of Object.entries(pkg[f] ?? {})) if (NAMES.has(n)) out.push({ where: `${dir}/package.json ${f} ${n}`, found: r, exact: false });
  }
  let lock = null;
  try { lock = readJson('package-lock.json'); } catch { /* no lock file */ }
  if (lock) {
    for (const p of VERSIONED) { const e = lock.packages?.[p.dir]; if (e) out.push({ where: `package-lock.json ${p.dir} version`, found: e.version, exact: true }); }
    for (const [k, e] of Object.entries(lock.packages ?? {})) {
      if (!k.startsWith('packages/')) continue;
      for (const f of DEP_FIELDS) for (const [n, r] of Object.entries(e[f] ?? {})) if (NAMES.has(n)) out.push({ where: `package-lock.json ${k} ${f} ${n}`, found: r, exact: false });
    }
  }
  const cv = CONNECTOR_RE.exec(read(CONNECTOR_VERSION));
  out.push({ where: `${CONNECTOR_VERSION} VERSION`, found: cv ? cv[1] : null, exact: true });
  let inst = null;
  try { inst = read(INSTALLER); } catch { /* no installer */ }
  if (inst !== null) { const m = INSTALLER_RE.exec(inst); out.push({ where: `${INSTALLER} banner`, found: m ? m[1] : null, exact: true }); }
  return out;
}

/** The version a place says: itself, or the version in a `^x.y.z` range. */
const versionOf = (p) => (p.exact ? p.found : typeof p.found === 'string' && p.found.startsWith('^') ? p.found.slice(1) : null);

export function check(want) {
  const all = places();
  const expected = want ?? versionOf(all[0]);
  const wrong = all.filter((p) => versionOf(p) !== expected);
  return { expected, all, wrong };
}

export function setVersion(v) {
  if (!SEMVER.test(v)) throw new Error(`not a version: ${v} (expected x.y.z or x.y.z-pre)`);
  const range = `^${v}`;
  for (const p of VERSIONED) { const pkg = readJson(`${p.dir}/package.json`); pkg.version = v; writeJson(`${p.dir}/package.json`, pkg); }
  for (const dir of workspaceDirs()) {
    const pkg = readJson(`${dir}/package.json`);
    let changed = false;
    for (const f of DEP_FIELDS) for (const n of Object.keys(pkg[f] ?? {})) if (NAMES.has(n) && pkg[f][n] !== range) { pkg[f][n] = range; changed = true; }
    if (changed) writeJson(`${dir}/package.json`, pkg);
  }
  let lock = null;
  try { lock = readJson('package-lock.json'); } catch { /* no lock file */ }
  if (lock) {
    for (const p of VERSIONED) if (lock.packages?.[p.dir]) lock.packages[p.dir].version = v;
    for (const [k, e] of Object.entries(lock.packages ?? {})) {
      if (!k.startsWith('packages/')) continue;
      for (const f of DEP_FIELDS) for (const n of Object.keys(e[f] ?? {})) if (NAMES.has(n)) e[f][n] = range;
    }
    writeJson('package-lock.json', lock);
  }
  const src = read(CONNECTOR_VERSION);
  if (!CONNECTOR_RE.test(src)) throw new Error(`${CONNECTOR_VERSION}: no VERSION line`);
  writeFileSync(path.join(ROOT, CONNECTOR_VERSION), src.replace(CONNECTOR_RE, `export const VERSION = '${v}';`));
  let inst = null;
  try { inst = read(INSTALLER); } catch { /* no installer */ }
  if (inst !== null) {
    const m = INSTALLER_RE.exec(inst);
    if (!m) throw new Error(`${INSTALLER}: no version in the banner`);
    const pad = ' '.repeat(Math.max(1, BANNER_WIDTH - v.length));
    writeFileSync(path.join(ROOT, INSTALLER), inst.replace(INSTALLER_RE, `%sv${v}%s${pad}%s\\n`));
  }
}

function main(argv) {
  if (argv[0] === '--check') {
    const want = argv[1];
    if (want !== undefined && !SEMVER.test(want)) { console.error(`not a version: ${want}`); return 2; }
    const { expected, all, wrong } = check(want);
    if (wrong.length) {
      console.log(`version check FAILED: expected ${expected} everywhere; ${wrong.length} place(s) differ:`);
      for (const p of wrong) console.log(`  ${p.where}: ${p.found ?? '(missing)'}`);
      return 1;
    }
    console.log(`version check passed: ${expected} in all ${all.length} places`);
    return 0;
  }
  if (argv.length === 1 && !argv[0].startsWith('-')) {
    try { setVersion(argv[0]); } catch (e) { console.error(e.message); return 2; }
    const { all } = check(argv[0]);
    console.log(`set ${argv[0]} in ${all.length} places. Run npm install --package-lock-only --ignore-scripts if the lock file needs refreshing.`);
    return 0;
  }
  console.error('usage: node scripts/version.mjs <version> | --check [version]');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
