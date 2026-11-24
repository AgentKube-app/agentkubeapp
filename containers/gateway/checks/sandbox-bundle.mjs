// Bundles sandbox-harness.ts for the Docker check (sandbox.sh): Node's own module resolution (not a Yarn PnP manifest
// above the checkout), the spec from source, pg left out. Usage: node sandbox-bundle.mjs <outfile> [entry, default sandbox-harness.ts]
import { build } from 'esbuild';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
await build({
  absWorkingDir: ROOT,
  entryPoints: [path.join(HERE, process.argv[3] ?? 'sandbox-harness.ts')],
  outfile: process.argv[2],
  bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'warning',
  external: ['pg', 'pg-native'],
  banner: { js: "import{createRequire as __akcRequire}from'node:module';const require=__akcRequire(import.meta.url);" },
  alias: { '@agentkubeapp/spec': path.join(ROOT, 'packages', 'spec', 'src', 'index.ts') },
  plugins: [{ name: 'node-resolve', setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (a) => {
      if (a.path.startsWith('node:') || builtinModules.includes(a.path) || a.path.startsWith('pg') || a.path.startsWith('@agentkubeapp/')) return undefined;
      try { return { path: createRequire(path.join(a.resolveDir, 'x.js')).resolve(a.path) }; } catch { return undefined; }
    });
  } }],
});
