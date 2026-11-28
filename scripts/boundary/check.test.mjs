// The boundary check fails on each kind of crossing and passes a clean tree.   node --test scripts/boundary/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** A working folder with a public package (one file) and, beside it, a cloud package. */
function tree(source, { cloud = true, folder = 'agentkubeapp', extra = {} } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'boundary-'));
  const pub = path.join(root, folder);
  mkdirSync(path.join(pub, 'scripts', 'boundary'), { recursive: true });
  for (const f of ['check.mjs', 'map.json']) cpSync(path.join(HERE, f), path.join(pub, 'scripts', 'boundary', f));
  mkdirSync(path.join(pub, 'packages', 'gateway', 'src'), { recursive: true });
  writeFileSync(path.join(pub, 'packages', 'gateway', 'package.json'), JSON.stringify({ name: '@agentkubeapp/gateway' }));
  writeFileSync(path.join(pub, 'packages', 'gateway', 'src', 'a.ts'), source);
  for (const [name, body] of Object.entries(extra)) writeFileSync(path.join(pub, name), body);
  if (cloud) {
    mkdirSync(path.join(root, 'agentkubeapp-cloud', 'packages', 'engine', 'src'), { recursive: true });
    writeFileSync(path.join(root, 'agentkubeapp-cloud', 'packages', 'engine', 'src', 'turn.ts'), 'export const x = 1;\n');
  }
  return spawnSync(process.execPath, [path.join(pub, 'scripts', 'boundary', 'check.mjs'), '--fail'], { encoding: 'utf8', cwd: process.cwd() });
}

test('a clean public file passes', () => {
  const r = tree("import { a } from './b.js';\nimport { s } from '@agentkubeapp/gateway';\nimport fs from 'node:fs';\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /passed: no crossings/);
});

test('a relative import into agentkubeapp-cloud fails', () => {
  const r = tree("import { x } from '../../../../agentkubeapp-cloud/packages/engine/src/turn.js';\n");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /public -> cloud\s+1/);
});

test('a private package name fails, with or without the cloud folder beside it', () => {
  for (const cloud of [true, false]) {
    const r = tree("import { createApp } from '@agentkubeapp/engine';\nconst c = await import('@agentkubeapp/control');\n", { cloud });
    assert.equal(r.status, 1, `cloud beside: ${cloud}`);
    assert.match(r.stdout, /FAILED: 2 crossing/);
  }
});

test('a public clone under any folder name passes on its own', () => {
  const r = tree("import { a } from './b.js';\nexport const x = 1;\n", { cloud: false, folder: 'my-clone' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a type-only import counts too', () => {
  const r = tree("import type { Turn } from '@agentkubeapp/saas';\n");
  assert.equal(r.status, 1);
});

// Built at run time so this file itself carries no reference.
const QREF = 'Q' + '784';

test('an internal Q&A reference in a text file fails; the same bytes in a binary file do not', () => {
  const bad = tree(`// ${QREF}: a project copy\nexport const x = 1;\n`);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAILED: 1 Q&A reference/);
  assert.match(bad.stdout, /packages\/gateway\/src\/a\.ts:1/);
  const doc = tree('export const x = 1;\n', { extra: { 'README.md': `See (${QREF}).\n` } });
  assert.equal(doc.status, 1);
  const bin = tree('export const x = 1;\n', { extra: { 'shot.png': Buffer.concat([Buffer.from([0x89, 0x50, 0, 0]), Buffer.from(` ${QREF} `)]) } });
  assert.equal(bin.status, 0, bin.stdout + bin.stderr);
  assert.match(bin.stdout, /passed: no Q&A references/);
  const near = tree('// JQ695 and Q12 and Q12345 are not references\nexport const x = 1;\n');
  assert.equal(near.status, 0, near.stdout + near.stderr);
});
