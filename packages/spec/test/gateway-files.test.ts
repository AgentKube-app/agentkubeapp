// TP46: gateways.yaml and .mcp.json as pairing, renaming, tagging and disconnecting a gateway change them.
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { changeGatewayEntries, gatewayMcpUrl, isGatewayMcpServer, parseGatewaysFile, withGatewayMcp, withoutGatewayMcp } from '../src/index.js';

const MINE = `# our machines
gateways:
  acme.a: # the big one
    name: big
    owner: maya
    tags: { environment: prod }
  other.x: { name: not-ours }
extra: 1
`;

describe('gateways.yaml', () => {
  it('adds an entry once and leaves what a person wrote: comments, unknown keys, names, tags, other entries', () => {
    const one = changeGatewayEntries('', { add: { 'acme.a': { name: 'build-01', tags: {} } } });
    expect(parseGatewaysFile(one)).toEqual({ 'acme.a': { name: 'build-01', tags: {} } });
    expect(changeGatewayEntries(one, { add: { 'acme.a': { name: 'other', tags: {} } } })).toBe(one);
    expect(changeGatewayEntries(MINE, { add: { 'acme.a': { name: 'build-01', tags: {} } } })).toBe(MINE);
    const two = changeGatewayEntries(MINE, { add: { 'acme.b': { name: 'build-02', tags: {} } } });
    for (const kept of ['# our machines', '# the big one', 'owner: maya', 'name: not-ours', 'extra: 1', 'environment: prod']) expect(two).toContain(kept);
    expect(YAML.parse(two).gateways['acme.b']).toEqual({ name: 'build-02' });
  });
  it('a re-paired gateway keeps its name, tags and notes under the new id; a removed one goes', () => {
    const moved = changeGatewayEntries(MINE, { moved: { 'acme.a': 'acme.c' }, remove: ['acme.a'], add: { 'acme.c': { name: 'build-01', tags: {} } } });
    expect(YAML.parse(moved).gateways['acme.c']).toEqual({ name: 'big', owner: 'maya', tags: { environment: 'prod' } });
    expect(moved).not.toContain('acme.a');
    expect(Object.keys(parseGatewaysFile(changeGatewayEntries(MINE, { remove: ['acme.a'] })))).toEqual(['other.x']);
  });
  it('a copy follows the name and tags and keeps other keys and tags', () => {
    const copy = { 'acme.a': { name: 'renamed', tags: { project: 'web' } } };
    const next = changeGatewayEntries(MINE, { copy });
    expect(YAML.parse(next).gateways['acme.a']).toEqual({ name: 'renamed', owner: 'maya', tags: { environment: 'prod', project: 'web' } });
    expect(changeGatewayEntries(next, { copy, copied: copy })).toBe(next);
  });
  it('a tag written in the copy before goes when it is dropped, unless a person changed it', () => {
    const copied = { 'acme.a': { name: 'big', tags: { environment: 'prod' } } };
    const copy = { 'acme.a': { name: 'big', tags: {} } };
    expect(YAML.parse(changeGatewayEntries(MINE, { copy, copied })).gateways['acme.a']).toEqual({ name: 'big', owner: 'maya' });
    const mine = MINE.replace('environment: prod', 'environment: my-own');
    expect(changeGatewayEntries(mine, { copy, copied })).toBe(mine);
  });
  it('a file that is not the shape is left alone; an empty map is filled', () => {
    const add = { 'acme.a': { name: 'x', tags: {} } };
    for (const bad of ['gateways: [a, b]\n', 'gateways: {a: \n - x', '- list\n']) expect(changeGatewayEntries(bad, { add })).toBe(bad);
    expect(parseGatewaysFile(changeGatewayEntries('# note\ngateways:\n', { add }))).toEqual({ 'acme.a': { name: 'x', tags: {} } });
  });
});

describe('.mcp.json', () => {
  const url = 'https://agentkube.app/mcp';
  it('gets the address the install page shows, once, beside the servers that are there', () => {
    expect(gatewayMcpUrl('https://agentkube.app/console')).toBe(url);
    expect(gatewayMcpUrl(undefined)).toBeNull(); expect(gatewayMcpUrl('ftp://x')).toBeNull();
    const next = withGatewayMcp('{"mcpServers":{"mine":{"command":"x"}},"note":1}', url);
    expect(JSON.parse(next)).toEqual({ mcpServers: { mine: { command: 'x' }, 'agentkube.app': { type: 'http', url } }, note: 1 });
    expect(withGatewayMcp(next, url)).toBe(next);
    expect(JSON.parse(withGatewayMcp('', url)).mcpServers['agentkube.app']).toEqual({ type: 'http', url });
    expect(JSON.parse(withoutGatewayMcp(next, url))).toEqual({ mcpServers: { mine: { command: 'x' } }, note: 1 });
  });
  it('leaves a person\'s own entry, the same address under another name, and a file that is not JSON', () => {
    for (const t of ['{ not json', '{"mcpServers":{"ak":{"url":"https://agentkube.app/mcp"}}}', '{"mcpServers":{"agentkube.app":{"url":"https://eu.example.com/mcp"}}}']) {
      expect(withGatewayMcp(t, url)).toBe(t); expect(withoutGatewayMcp(t, url)).toBe(t);
    }
  });
  it('is the entry our own runtime skips', () => {
    expect(isGatewayMcpServer('agentkube.app', { type: 'http', url })).toBe(true);
    expect(isGatewayMcpServer('agentkube.app', { command: 'x' })).toBe(false);
    expect(isGatewayMcpServer('business', { url })).toBe(false);
  });
});
