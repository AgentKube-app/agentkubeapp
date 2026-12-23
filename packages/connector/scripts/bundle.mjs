// Bundles the connector into one minified ESM file (bundle/connector.mjs): no source map, no legal comments, no notes.
// Only the connector's own source, the six files of @agentkubeapp/tools (imported through its package exports), the spec's frontmatter parser and
// the libraries they use may go in; anything else fails the build.
import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PKG = path.resolve(HERE, '..');
export const ROOT = path.resolve(PKG, '..', '..');
export const OUTFILE = path.join(PKG, 'bundle', 'connector.mjs');

/** Every input of the bundle must be one of these (paths relative to the repository root). */
const ALLOWED = [
  /^packages\/connector\/src\/[a-z-]+\.ts$/,
  // a2a: a tool of kind a2a (another organization's A2A agent) runs on the gateway like an http tool
  /^packages\/tools\/src\/(run|toolfile|html|error-text|a2a)\.ts$/,
  /^packages\/tools\/src\/demo\/data\.ts$/,
  /^packages\/spec\/src\/[a-z0-9-]+\.ts$/,
  /^(\.\.\/)?node_modules\/(pg|pg-[a-z0-9-]+|pgpass|postgres-[a-z-]+|split2|xtend|yaml)\//,
  /^<define:__AKC_DEMO_TOOLS__>$/,
];

async function demoTools() {
  const dir = path.join(ROOT, 'packages', 'tools', 'demo', 'tools');
  const out = {};
  for (const d of (await fs.readdir(dir)).sort()) {
    try { out[d] = await fs.readFile(path.join(dir, d, 'TOOL.md'), 'utf8'); } catch { /* not a tool */ }
  }
  return out;
}

/** Packages resolve the way Node resolves them (node_modules), never through a Yarn PnP manifest that happens to sit in a
 *  folder above the checkout. */
const nodeResolve = {
  name: 'node-resolve',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (a) => {
      if (a.path.startsWith('node:') || builtinModules.includes(a.path) || a.path === 'pg-native' || a.path.startsWith('@agentkubeapp/')) return undefined;
      try { return { path: createRequire(path.join(a.resolveDir, 'x.js')).resolve(a.path) }; } catch { return undefined; }
    });
  },
};

export async function bundle({ outfile = OUTFILE } = {}) {
  const r = await build({
    plugins: [nodeResolve],
    absWorkingDir: ROOT,
    entryPoints: [path.join(PKG, 'src', 'main.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    charset: 'utf8',
    metafile: true,
    logLevel: 'warning',
    // pg's optional native binding is never used.
    external: ['pg-native'],
    // The spec from source, so only what the tool-file parser needs is in (and no build of it is needed first).
    alias: { '@agentkubeapp/spec': path.join(ROOT, 'packages', 'spec', 'src', 'index.ts') },
    // The tools package's files through its package exports (@agentkubeapp/tools/run, …), from source as well.
    conditions: ['agentkube-source'],
    define: { __AKC_DEMO_TOOLS__: JSON.stringify(await demoTools()) },
    // pg is CommonJS: give its require() calls a real require inside the ESM bundle.
    banner: { js: "import{createRequire as __akcRequire}from'node:module';const require=__akcRequire(import.meta.url);" },
  });
  const inputs = Object.keys(r.metafile.inputs);
  const bad = inputs.filter((p) => !ALLOWED.some((re) => re.test(p)));
  if (bad.length) {
    await fs.rm(outfile, { force: true });
    throw new Error(`the connector bundle may not contain:\n  ${bad.join('\n  ')}`);
  }
  const bytes = (await fs.stat(outfile)).size;
  return { outfile, bytes, inputs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  bundle().then(
    (r) => console.log(`bundle: ${path.relative(process.cwd(), r.outfile)} ${(r.bytes / 1024).toFixed(1)} KiB from ${r.inputs.length} files`),
    (e) => { console.error(e.message); process.exit(1); },
  );
}
