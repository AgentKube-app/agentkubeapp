// Keys and secrets: secrets.inventory scans the files AgentKubeApp sends plus the gateway's own tools for ${NAME},
// reports where each name is used and whether the environment or /data/.env has a value, and never returns or logs one.
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Runner } from '../src/runner.js';
import { envSources, inventory, scanFile, type SecretSource } from '../src/inventory.js';
import { CONNECTOR_OPERATIONS, INVENTORY_LIMITS, isInventoryPath } from '../src/wire.js';
import { TOOL } from './fake-agentkube.js';

const smsTool = TOOL('send-sms', '```yaml\nmethod: POST\nurl: https://sms.example/v1/send\nheaders:\n  authorization: Bearer ${SMS_TOKEN}\n```', 'kind: http\nargs:\n  to: { type: string, description: Number }\n');
const lookupTool = TOOL('benefits-lookup', '```sql\nselect 1\n```', 'kind: sql\nconnection: BENEFITS_DB_URL\nargs:\n  id: { type: string, description: Id }\n');
const MCP = JSON.stringify({ mcpServers: { 'workday-mcp': { url: 'https://mcp.example', headers: { Authorization: 'Bearer ${WORKDAY_TOKEN}' } }, plain: { url: 'http://x' } } });
const PROVIDERS = 'default: anthropic/claude\nproviders:\n  anthropic:\n    api_key: ${ANTHROPIC_API_KEY}\n  # old: ${COMMENTED_OUT}\n';
const CHANNELS = 'channels:\n  sms:\n    token: ${TWILIO_TOKEN}\n  teams:\n    secret: ${TEAMS_APP_SECRET}\n';
const AGENT = '---\nname: open-enrollment\n---\nCall the HR API with ${WORKDAY_TOKEN}.\n';
const FILES = [
  { path: 'agents/open-enrollment.md', content: AGENT },
  { path: 'tools/benefits-lookup/TOOL.md', content: lookupTool },
  { path: '.mcp.json', content: MCP },
  { path: 'providers.yaml', content: PROVIDERS },
  { path: 'channels.yaml', content: CHANNELS },
];

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-inventory-')); });

describe('secrets.inventory', () => {
  it('is an allowed operation', () => {
    expect(CONNECTOR_OPERATIONS).toContain('secrets.inventory');
  });

  it('lists every name with where it is used, set or missing and the source, and never a value', async () => {
    const r = new Runner({ dataDir: dir, env: { WORKDAY_TOKEN: 'TEST_ONLY_env_value', PATH: '/bin' } });
    await r.install({ version: 'v1', files: [{ path: 'tools/send-sms/TOOL.md', content: smsTool }] });
    writeFileSync(path.join(dir, '.env'), 'TWILIO_TOKEN=TEST_ONLY_dotenv_value\nEMPTY=\n');
    const out = await r.handle('secrets.inventory', { files: FILES }) as { keys: Array<{ name: string; status: string; source: string | null; usedBy: unknown[] }>; scanned: number; sources: string[] };
    expect(out.sources).toEqual(['env', '.env']);
    expect(out.scanned).toBe(6);
    expect(out.keys.map((k) => [k.name, k.status, k.source])).toEqual([
      ['ANTHROPIC_API_KEY', 'missing', null],
      ['BENEFITS_DB_URL', 'missing', null],
      ['SMS_TOKEN', 'missing', null],
      ['TEAMS_APP_SECRET', 'missing', null],
      ['TWILIO_TOKEN', 'set', '.env'],
      ['WORKDAY_TOKEN', 'set', 'env'],
    ]);
    const by = Object.fromEntries(out.keys.map((k) => [k.name, k.usedBy]));
    expect(by.WORKDAY_TOKEN).toEqual([{ file: '.mcp.json', kind: 'mcp', label: 'workday-mcp' }, { file: 'agents/open-enrollment.md', kind: 'agent', label: 'open-enrollment' }]);
    expect(by.BENEFITS_DB_URL).toEqual([{ file: 'tools/benefits-lookup/TOOL.md', kind: 'tool', label: 'tools/benefits-lookup' }]);
    expect(by.ANTHROPIC_API_KEY).toEqual([{ file: 'providers.yaml', kind: 'provider', label: 'providers · anthropic' }]);
    expect(by.TWILIO_TOKEN).toEqual([{ file: 'channels.yaml', kind: 'channel', label: 'channels · sms' }]);
    // The gateway's own installed tool, not in the files AgentKubeApp sent.
    expect(by.SMS_TOKEN).toEqual([{ file: 'tools/send-sms/TOOL.md', kind: 'tool', label: 'tools/send-sms' }]);
    // A commented-out YAML reference is not a use.
    expect(out.keys.some((k) => k.name === 'COMMENTED_OUT')).toBe(false);
    const text = JSON.stringify(out);
    expect(text).not.toContain('TEST_ONLY_env_value');
    expect(text).not.toContain('TEST_ONLY_dotenv_value');
    expect(text).not.toContain('/bin');
  });

  it('a sent tool file replaces the installed one of the same name; with no files only the installed tools are scanned', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/send-sms/TOOL.md', content: smsTool }] });
    const newer = TOOL('send-sms', '```yaml\nmethod: POST\nurl: https://sms.example/${SMS_URL_KEY}\n```', 'kind: http\nargs:\n  to: { type: string, description: Number }\n');
    const a = await r.handle('secrets.inventory', { files: [{ path: 'tools/send-sms/TOOL.md', content: newer }] }) as { keys: Array<{ name: string }>; scanned: number };
    expect(a.keys.map((k) => k.name)).toEqual(['SMS_URL_KEY']);
    expect(a.scanned).toBe(1);
    const b = await r.handle('secrets.inventory', {}) as { keys: Array<{ name: string }> };
    expect(b.keys.map((k) => k.name)).toEqual(['SMS_TOKEN']);
  });

  it('an empty value is missing; the environment wins over /data/.env', () => {
    writeFileSync(path.join(dir, '.env'), 'A=from-file\nB=\n');
    const src = envSources({ A: 'from-env', C: '' }, dir);
    const out = inventory({ files: [{ path: 'agents/x.md', content: '${A} ${B} ${C}' }], sources: src });
    expect(out.keys.map((k) => [k.name, k.status, k.source])).toEqual([['A', 'set', 'env'], ['B', 'missing', null], ['C', 'missing', null]]);
  });

  it('takes a pluggable source (a vault later) and asks it names only', () => {
    const asked: string[] = [];
    const vault: SecretSource = { id: 'vault', has: (n) => { asked.push(n); return n === 'X'; } };
    const out = inventory({ files: [{ path: 'agents/a/steps/one.md', content: '${X} and ${Y}' }], sources: [vault] });
    expect(asked.sort()).toEqual(['X', 'Y']);
    expect(out.keys).toEqual([
      { name: 'X', usedBy: [{ file: 'agents/a/steps/one.md', kind: 'agent', label: 'a' }], status: 'set', source: 'vault' },
      { name: 'Y', usedBy: [{ file: 'agents/a/steps/one.md', kind: 'agent', label: 'a' }], status: 'missing', source: null },
    ]);
  });

  it('refuses files outside the scan list and oversized requests', () => {
    const src: SecretSource[] = [];
    for (const p of ['.env', 'agents/../.env', 'knowledge/x.md', 'agents/a/memory/m.md', 'tools/x/run.sh', 'runtime.yaml']) {
      expect(isInventoryPath(p), p).toBe(false);
      expect(() => inventory({ files: [{ path: p, content: '' }], sources: src }), p).toThrow(/not a file to scan/);
    }
    for (const p of ['.mcp.json', 'providers.yaml', 'channels.yaml', 'tools/x/TOOL.md', 'agents/a.md', 'agents/a/steps/b.md']) expect(isInventoryPath(p), p).toBe(true);
    expect(() => inventory({ files: 'x', sources: src })).toThrow(/list/);
    expect(() => inventory({ files: [{ path: 'agents/a.md' }], sources: src })).toThrow(/list/);
    expect(() => inventory({ files: [{ path: 'agents/a.md', content: 'x'.repeat(INVENTORY_LIMITS.maxFileBytes + 1) }], sources: src })).toThrow(/too large/);
    const many = Array.from({ length: 20 }, (_, i) => ({ path: `agents/a${i}.md`, content: 'x'.repeat(INVENTORY_LIMITS.maxFileBytes) }));
    expect(() => inventory({ files: many, sources: src })).toThrow(/too large/);
  });

  it('scans unparseable JSON and YAML as text, and names inside keys', () => {
    expect(scanFile('.mcp.json', '{ "broken": "${K}"')).toEqual([['K', { file: '.mcp.json', kind: 'mcp', label: '.mcp.json' }]]);
    expect(scanFile('providers.yaml', 'a: [${K}')).toEqual([['K', { file: 'providers.yaml', kind: 'provider', label: 'providers' }]]);
    expect(scanFile('channels.yaml', 'slack:\n  token: ${SLACK_TOKEN}\n')).toEqual([['SLACK_TOKEN', { file: 'channels.yaml', kind: 'channel', label: 'channels · slack' }]]);
    expect(scanFile('.mcp.json', JSON.stringify({ servers: { s1: { env: { '${KEYNAME}': 'v' } } } }))).toEqual([['KEYNAME', { file: '.mcp.json', kind: 'mcp', label: 's1' }]]);
  });
});
