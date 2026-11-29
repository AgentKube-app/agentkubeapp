#!/usr/bin/env node
// Boundary check for the open-source repository: no file in agentkubeapp/ may import code from AKA's private repositories
// (agentkubeapp-cloud, agentkubeapp-internal), by relative path or by package name. scripts/boundary/map.json names the
// private packages and folders. With --fail (what `npm run boundary` passes) any crossing fails the run.
// It also fails when a tracked public text file carries an internal Q&A reference (the letter Q and 3-4 digits as one word);
// binary files (a NUL byte in the first 8 KB) are skipped. Outside a Git checkout every file of the tree is checked.
//   node scripts/boundary/check.mjs              # summary + every crossing
//   node scripts/boundary/check.mjs --summary    # counts only
//   node scripts/boundary/check.mjs --json       # machine-readable
//   node scripts/boundary/check.mjs --fail       # exit 1 on any crossing
// Run from a public checkout alone, it checks that every @agentkubeapp/* import is one of this repository's packages; in
// the working folder (the three repositories side by side) it also resolves relative paths into the private folders.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUTER = path.dirname(PUB);
const SIDE_BY_SIDE = existsSync(path.join(OUTER, 'agentkubeapp-cloud'));
const args = new Set(process.argv.slice(2));
function loadTs() {
  for (const from of [path.join(PUB, 'package.json'), path.join(OUTER, 'package.json'), path.join(process.cwd(), 'package.json')]) {
    try { return createRequire(from)('typescript'); } catch { /* next */ }
  }
  throw new Error('boundary check: typescript is not installed (run npm ci first)');
}
const ts = loadTs();
const map = JSON.parse(readFileSync(path.join(PUB, 'scripts', 'boundary', 'map.json'), 'utf8'));

const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-console', 'bundle', '.git', '.repos', '.saas-data', '.agentkube', '.agentkubeapp', 'coverage']);
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, out); else out.push(abs);
  }
  return out;
}
const rel = (abs) => path.relative(OUTER, abs).split(path.sep).join('/');
/** public | cloud | internal | outside, by top folder. */
function sideOf(abs) {
  // This repository is public whatever its folder is called (a clone may be named anything).
  if (abs === PUB || abs.startsWith(PUB + path.sep)) return 'public';
  const r = rel(abs);
  for (const [folder, side] of Object.entries(map.folders)) if (r === folder || r.startsWith(folder + '/')) return side;
  return 'outside';
}

// ---- this repository's packages: name -> dir -------------------------------------------------------------------------
const publicPkgs = new Map();
for (const f of walk(PUB).filter((p) => p.endsWith(`${path.sep}package.json`) && p !== path.join(PUB, 'package.json'))) {
  const j = JSON.parse(readFileSync(f, 'utf8'));
  if (j.name) publicPkgs.set(j.name, path.dirname(f));
}
const privateNames = new Set(map.privatePackages);

function resolveRelative(fromAbs, spec) {
  const base = path.normalize(path.join(path.dirname(fromAbs), spec));
  const stems = [base, base.replace(/\.(m|c)?js$/, '.$1ts'), base.replace(/\.js$/, '.tsx'), base.replace(/\.jsx$/, '.tsx')];
  const cands = [...stems, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, path.join(base, 'index.ts'), path.join(base, 'index.tsx'), path.join(base, 'index.js')];
  for (const c of cands) if (existsSync(c) && statSync(c).isFile()) return c;
  return base;
}

/** Every import of one file: { spec, typeOnly, line }. */
function importsOf(abs) {
  const text = readFileSync(abs, 'utf8');
  const kind = abs.endsWith('x') ? ts.ScriptKind.TSX : /\.(m|c)?ts$/.test(abs) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, kind);
  const out = [];
  const add = (node, spec, typeOnly) => out.push({ spec, typeOnly, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const c = node.importClause;
      const typeOnly = !!c && (c.isTypeOnly || (!c.name && !!c.namedBindings && ts.isNamedImports(c.namedBindings) && c.namedBindings.elements.length > 0 && c.namedBindings.elements.every((e) => e.isTypeOnly)));
      add(node, node.moduleSpecifier.text, typeOnly);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, node.isTypeOnly);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      add(node, node.arguments[0].text, false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      add(node, node.argument.literal.text, true);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

// ---- the check -------------------------------------------------------------------------------------------------------
const crossings = [];
let scanned = 0;
for (const abs of walk(PUB)) {
  if (!CODE.test(abs)) continue;
  scanned++;
  const from = rel(abs);
  for (const imp of importsOf(abs)) {
    let target = null, side = null;
    if (imp.spec.startsWith('.')) {
      const t = resolveRelative(abs, imp.spec);
      const s = sideOf(t);
      if (s !== 'public') { target = rel(t); side = s === 'outside' ? 'outside the repository' : s; }
    } else if (imp.spec.startsWith('@agentkubeapp/')) {
      const name = imp.spec.split('/').slice(0, 2).join('/');
      if (!publicPkgs.has(name)) { target = imp.spec; side = privateNames.has(name) ? 'cloud' : 'not a public package'; }
    }
    if (side) crossings.push({ from, line: imp.line, spec: imp.spec, target, side, typeOnly: imp.typeOnly, test: /(^|\/)test\/|\.test\.[a-z]+$/.test(from) });
  }
}

// ---- internal Q&A references in tracked text files ------------------------------------------------------------------
const QREF = /\bQ[0-9]{3,4}\b/;
function trackedFiles() {
  const g = spawnSync('git', ['-C', PUB, 'ls-files', '-z'], { encoding: 'utf8' });
  if (g.status !== 0 || !g.stdout) return walk(PUB);
  return g.stdout.split('\0').filter(Boolean).map((f) => path.join(PUB, f)).filter((f) => existsSync(f) && statSync(f).isFile());
}
const qrefs = [];
for (const abs of trackedFiles()) {
  const buf = readFileSync(abs);
  if (buf.subarray(0, 8192).includes(0)) continue;
  buf.toString('utf8').split('\n').forEach((text, i) => { if (QREF.test(text)) qrefs.push({ file: rel(abs), line: i + 1 }); });
}

const count = (f) => crossings.filter(f).length;
const summary = {
  publicFilesScanned: scanned,
  sideBySide: SIDE_BY_SIDE,
  crossings: crossings.length,
  publicToCloud: count((c) => c.side === 'cloud'),
  publicToInternal: count((c) => c.side === 'internal'),
  other: count((c) => c.side !== 'cloud' && c.side !== 'internal'),
  tests: count((c) => c.test),
  qaReferences: qrefs.length,
};
const byFile = {};
for (const c of crossings) byFile[c.from] = (byFile[c.from] ?? 0) + 1;

if (args.has('--json')) {
  console.log(JSON.stringify({ summary, byFile, crossings, qrefs }, null, 2));
} else {
  console.log(`boundary check (agentkubeapp imports nothing private)${SIDE_BY_SIDE ? '' : ' [public checkout alone]'}`);
  console.log(`  public files scanned      ${summary.publicFilesScanned}`);
  console.log(`  public -> cloud           ${summary.publicToCloud}`);
  console.log(`  public -> internal        ${summary.publicToInternal}`);
  console.log(`  other (outside, unknown)  ${summary.other}`);
  console.log(`  of which in tests         ${summary.tests}`);
  if (Object.keys(byFile).length) console.log('  by file:');
  for (const [f, n] of Object.entries(byFile).sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(3)}  ${f}`);
  if (!args.has('--summary')) for (const c of crossings) console.log(`    ${c.from}:${c.line}  ${c.spec}  -> ${c.target} [${c.side}${c.typeOnly ? ', type' : ''}]`);
  console.log(`  Q&A references            ${summary.qaReferences}`);
  if (!args.has('--summary')) for (const q of qrefs) console.log(`    ${q.file}:${q.line}  internal Q&A reference`);
  console.log(crossings.length ? `FAILED: ${crossings.length} crossing(s)` : 'passed: no crossings');
  console.log(qrefs.length ? `FAILED: ${qrefs.length} Q&A reference(s)` : 'passed: no Q&A references');
}
process.exit(args.has('--fail') && (crossings.length || qrefs.length) ? 1 : 0);
