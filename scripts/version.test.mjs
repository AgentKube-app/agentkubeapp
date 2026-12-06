// The version script sets one version everywhere and its --check fails on any difference.   node --test scripts/version.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BANNER = "  printf '%s   %s▄▀█%s        %sv0.1.0%s   %s\\n' \\\n";

/** A small copy of the repository's layout, every place at `v` (overrides change single files). */
function tree(v = '0.1.0', { lock = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'version-'));
  const put = (rel, body) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`); };
  mkdirSync(path.join(root, 'scripts'));
  cpSync(path.join(HERE, 'version.mjs'), path.join(root, 'scripts', 'version.mjs'));
  put('package.json', { name: 'root', private: true, workspaces: ['packages/*'] });
  const pkgs = {
    'packages/spec': { name: '@agentkubeapp/spec', version: v },
    'packages/api': { name: '@agentkubeapp/api', version: v, dependencies: {} },
    'packages/core': { name: '@agentkubeapp/core', version: v, dependencies: { '@agentkubeapp/spec': `^${v}`, yaml: '^2.5.0' } },
    'packages/cli': { name: 'agentkubeapp', version: v, dependencies: { '@agentkubeapp/core': `^${v}` } },
    'packages/connector': { name: '@agentkubeapp/connector', version: v, private: true, devDependencies: { '@agentkubeapp/spec': `^${v}`, '@agentkubeapp/tools': '^0.1.0' } },
    'packages/tools': { name: '@agentkubeapp/tools', version: '0.1.0', dependencies: { '@agentkubeapp/spec': `^${v}` } },
  };
  for (const [dir, pkg] of Object.entries(pkgs)) put(`${dir}/package.json`, pkg);
  if (lock) put('package-lock.json', { name: 'root', lockfileVersion: 3, packages: { '': { name: 'root' }, ...Object.fromEntries(Object.entries(pkgs).map(([d, p]) => [d, { ...p }])), 'node_modules/@agentkubeapp/spec': { resolved: 'packages/spec', link: true } } });
  put('packages/connector/src/version.ts', `/** The connector's version. */\nexport const VERSION = '${v}';\n`);
  put('scripts/install.sh', `#!/bin/sh\n${BANNER.replace('0.1.0', v)}`);
  return root;
}
const run = (root, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts', 'version.mjs'), ...args], { encoding: 'utf8' });
const json = (root, rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
const edit = (root, rel, f) => { const p = json(root, rel); f(p); writeFileSync(path.join(root, rel), `${JSON.stringify(p, null, 2)}\n`); };

test('a tree at one version passes, with and without the expected version', () => {
  const root = tree();
  for (const args of [['--check'], ['--check', '0.1.0']]) {
    const r = run(root, ...args);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /passed: 0\.1\.0 in all \d+ places/);
  }
});

test('--check with another version fails and lists the places', () => {
  const r = run(tree(), '--check', '0.2.0');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /expected 0\.2\.0/);
  assert.match(r.stdout, /packages\/cli\/package\.json version: 0\.1\.0/);
});

test('one package, one range, the lock, the connector or the banner out of step each fails', () => {
  const cases = [
    ['packages/api/package.json version', (root) => edit(root, 'packages/api/package.json', (p) => { p.version = '0.1.1'; })],
    ['packages/cli/package.json dependencies @agentkubeapp/core', (root) => edit(root, 'packages/cli/package.json', (p) => { p.dependencies['@agentkubeapp/core'] = '^0.0.9'; })],
    ['packages/tools/package.json dependencies @agentkubeapp/spec', (root) => edit(root, 'packages/tools/package.json', (p) => { p.dependencies['@agentkubeapp/spec'] = '0.1.0'; })],
    ['package-lock.json packages/core version', (root) => edit(root, 'package-lock.json', (l) => { l.packages['packages/core'].version = '0.0.1'; })],
    ['packages/connector/src/version.ts VERSION', (root) => writeFileSync(path.join(root, 'packages/connector/src/version.ts'), "export const VERSION = '0.0.1';\n")],
    ['scripts/install.sh banner', (root) => writeFileSync(path.join(root, 'scripts/install.sh'), BANNER.replace('0.1.0', '0.0.1'))],
  ];
  for (const [where, change] of cases) {
    const root = tree();
    change(root);
    const r = run(root, '--check', '0.1.0');
    assert.equal(r.status, 1, where);
    assert.match(r.stdout, /FAILED/, where);
    assert.ok(r.stdout.includes(where), `${where} not named in:\n${r.stdout}`);
  }
});

test('setting a version changes every place, keeps other packages and the banner width, then passes --check', () => {
  const root = tree();
  const r = run(root, '0.10.0-rc.1');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const d of ['spec', 'api', 'core', 'cli', 'connector']) assert.equal(json(root, `packages/${d}/package.json`).version, '0.10.0-rc.1', d);
  assert.equal(json(root, 'packages/tools/package.json').version, '0.1.0', 'an unpublished package keeps its own version');
  assert.equal(json(root, 'packages/tools/package.json').dependencies['@agentkubeapp/spec'], '^0.10.0-rc.1');
  assert.equal(json(root, 'packages/connector/package.json').devDependencies['@agentkubeapp/tools'], '^0.1.0', 'ranges on other packages stay');
  assert.equal(json(root, 'packages/cli/package.json').dependencies['@agentkubeapp/core'], '^0.10.0-rc.1');
  const lock = json(root, 'package-lock.json');
  assert.equal(lock.packages['packages/core'].version, '0.10.0-rc.1');
  assert.equal(lock.packages['packages/core'].dependencies['@agentkubeapp/spec'], '^0.10.0-rc.1');
  assert.match(readFileSync(path.join(root, 'packages/connector/src/version.ts'), 'utf8'), /VERSION = '0\.10\.0-rc\.1';/);
  const banner = readFileSync(path.join(root, 'scripts/install.sh'), 'utf8');
  assert.ok(banner.includes('%sv0.10.0-rc.1%s %s\\n'), 'a long version keeps one space before the edge');
  const c = run(root, '--check', '0.10.0-rc.1');
  assert.equal(c.status, 0, c.stdout);
  assert.equal(run(root, '0.12.0').status, 0);
  const line = readFileSync(path.join(root, 'scripts/install.sh'), 'utf8').split('\n')[1];
  assert.ok(line.includes('%sv0.12.0%s  %s\\n'), line);
  assert.equal(line.length, BANNER.split('\n')[0].length, 'the box keeps its width');
});

test('setting the same version again changes nothing', () => {
  const root = tree();
  const before = ['packages/cli/package.json', 'package-lock.json', 'scripts/install.sh'].map((f) => readFileSync(path.join(root, f), 'utf8'));
  assert.equal(run(root, '0.1.0').status, 0);
  const after = ['packages/cli/package.json', 'package-lock.json', 'scripts/install.sh'].map((f) => readFileSync(path.join(root, f), 'utf8'));
  assert.deepEqual(after, before);
});

test('a tree with no lock file still checks', () => {
  const r = run(tree('0.1.0', { lock: false }), '--check');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a version that is not x.y.z is refused and nothing changes', () => {
  const root = tree();
  for (const bad of ['v0.2.0', '0.2', 'latest']) {
    assert.equal(run(root, bad).status, 2, bad);
    assert.equal(run(root, '--check', bad).status, 2, bad);
  }
  assert.equal(run(root, '--check', '0.1.0').status, 0);
  assert.equal(run(root).status, 2, 'no arguments');
});

test('this repository is at one version', () => {
  const r = spawnSync(process.execPath, [path.join(HERE, 'version.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
