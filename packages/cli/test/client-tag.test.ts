// The client tag: every call a CLI command makes carries `x-agentkubeapp-client: cli/<the CLI's version>`.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, readConfig, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { cliClient, cliSdk } from '../src/commands/context.js';
import { cliVersion } from '../src/ui/index.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

let server: Server; let base: string; let home: string;
let tags: Array<string | undefined>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-tag-'));
  loadOrCreateKey(home);
  tags = [];
  server = createServer((req, res) => {
    req.on('data', () => undefined);
    req.on('end', () => {
      tags.push(req.headers['x-agentkubeapp-client'] as string | undefined);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ agents: [] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(): Io {
  return {
    out: () => undefined, err: () => undefined, ask: async () => null, open: () => undefined,
    onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
}

describe('CLI client tag', () => {
  it('is cli/<the CLI package version>', () => {
    expect(cliVersion()).toBe(pkg.version);
    expect(cliClient()).toBe(`cli/${pkg.version}`);
    expect(cliSdk({ dir: home, base: 'http://x', cfg: readConfig(home) }).client.client).toBe(`cli/${pkg.version}`);
  });

  it('every call of a command carries it', async () => {
    updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    await main(['agents', '--json'], io());
    expect(tags.length).toBeGreaterThan(0);
    expect(new Set(tags)).toEqual(new Set([`cli/${pkg.version}`]));
  });
});
