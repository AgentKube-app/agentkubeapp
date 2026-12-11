// gateways.yaml (console-review/add-gateway-after.html): the shape the console's Edit tags and `aka gateway tag` share.
import { describe, expect, it } from 'vitest';
import {
  GATEWAYS_FILE, changeGatewayTags, gatewayDisplayName, gatewaysShownText, groupByTag, matchesTagFilter, orderedTags, parseGatewaysFile, parseTagArgs, serializeGatewaysFile,
  tagChipText, tagFilterOptions, tagKeyProblem, tagKeysOf, tagValueProblem, tagsLine, withGatewayEntry,
} from '../src/index.js';

const TEXT = `gateways:
  gw_b:
    tags:
      environment: prod
  gw_a:
    name: cli-dev-gw
    tags:
      team: payments
      project: cli-a
      environment: dev
`;

describe('gateways.yaml', () => {
  it('parses the shape, tolerating no file, bad YAML, and unusable entries and tags', () => {
    expect(GATEWAYS_FILE).toBe('gateways.yaml');
    expect(parseGatewaysFile(TEXT)).toEqual({ gw_a: { name: 'cli-dev-gw', tags: { team: 'payments', project: 'cli-a', environment: 'dev' } }, gw_b: { tags: { environment: 'prod' } } });
    for (const t of [undefined, null, '', '  ', 'gateways: [1, 2]', ': : :', 'other: 1', '- a']) expect(parseGatewaysFile(t)).toEqual({});
    expect(parseGatewaysFile('gateways:\n  x: 3\n  y:\n    tags:\n      "bad key": v\n      ok: 4\n      none: null\n')).toEqual({ y: { tags: { ok: '4' } } });
  });

  it('serializes sorted by id, environment then project then the rest; empty entries left out; round-trips', () => {
    const file = { ...parseGatewaysFile(TEXT), gw_c: { tags: {} } };
    const text = serializeGatewaysFile(file);
    expect(text).toBe(`# Gateway tags, by gateway id (Settings › Execution & Gateway, aka gateway tag).
gateways:
  gw_a:
    name: cli-dev-gw
    tags:
      environment: dev
      project: cli-a
      team: payments
  gw_b:
    tags:
      environment: prod
`);
    expect(parseGatewaysFile(text)).toEqual(parseGatewaysFile(TEXT));
    expect(serializeGatewaysFile({})).toContain('gateways: {}');
  });

  it('changes one entry: set, remove, name=, and an emptied entry goes', () => {
    const f = parseGatewaysFile(TEXT);
    expect(withGatewayEntry(f, 'gw_new', { name: ' new ', tags: { environment: 'qa', blank: ' ' } }).gw_new).toEqual({ name: 'new', tags: { environment: 'qa' } });
    expect(withGatewayEntry(f, 'gw_b', undefined).gw_b).toBeUndefined();
    const c = changeGatewayTags(f, 'gw_a', { region: 'eu-west', name: 'renamed' }, ['team']);
    expect(c.gw_a).toEqual({ name: 'renamed', tags: { project: 'cli-a', environment: 'dev', region: 'eu-west' } });
    expect(changeGatewayTags(f, 'gw_b', {}, ['environment']).gw_b).toBeUndefined();
    expect(changeGatewayTags(f, 'gw_a', {}, ['name']).gw_a!.name).toBeUndefined();
    expect(f.gw_a!.tags.team).toBe('payments'); // the input is not changed
  });

  it('reads key=value arguments and says what is wrong', () => {
    expect(parseTagArgs(['environment=dev', 'project = cli-a', 'name=gw-1'])).toEqual({ set: { environment: 'dev', project: 'cli-a', name: 'gw-1' }, problems: [] });
    expect(parseTagArgs(['team', '9x=y', 'a=', 'name=']).problems).toEqual(['"team": write key=value.', expect.stringContaining('Tag key "9x"'), 'Tag "a" needs a value.', 'name= needs a value.']);
    expect(tagKeyProblem('name')).toContain('gateway name');
    expect(tagKeyProblem('team.region-1')).toBe('');
    expect(tagValueProblem('k', 'x'.repeat(129))).toContain('at most 128');
  });

  it('the words: chips, the line, the name shown, group by, filter and the count', () => {
    const f = parseGatewaysFile(TEXT);
    expect(orderedTags(f.gw_a!.tags).map(([k, v]) => tagChipText(k, v))).toEqual(['environment: dev', 'project: cli-a', 'team: payments']);
    expect(tagsLine(f.gw_a!.tags)).toBe('environment=dev project=cli-a team=payments');
    expect(tagsLine(undefined)).toBe('');
    expect(gatewayDisplayName({ id: 'gw_a', label: 'mac-studio' }, f)).toBe('cli-dev-gw');
    expect(gatewayDisplayName({ id: 'gw_b', label: 'mac-studio' }, f)).toBe('mac-studio');
    expect(gatewayDisplayName({ id: 'gw_z' }, undefined)).toBe('gw_z');
    const items = [{ id: 'gw_a', t: f.gw_a!.tags }, { id: 'gw_b', t: f.gw_b!.tags }, { id: 'gw_c', t: {} as Record<string, string> }];
    expect(tagKeysOf(items.map((i) => i.t))).toEqual(['environment', 'project', 'team']);
    expect(tagFilterOptions(items.map((i) => i.t))).toEqual(['environment: dev', 'environment: prod', 'project: cli-a', 'team: payments']);
    expect(groupByTag(items, (i) => i.t, 'environment').map((g) => [g.value, g.items.map((i) => i.id)])).toEqual([['dev', ['gw_a']], ['prod', ['gw_b']], [null, ['gw_c']]]);
    expect(groupByTag(items, (i) => i.t, '').map((g) => [g.value, g.items.length])).toEqual([[null, 3]]);
    expect(items.filter((i) => matchesTagFilter(i.t, 'environment: prod')).map((i) => i.id)).toEqual(['gw_b']);
    expect(items.filter((i) => matchesTagFilter(i.t, '')).length).toBe(3);
    expect(gatewaysShownText(1, 3)).toBe('1 of 3 gateways');
    expect(gatewaysShownText(1, 1)).toBe('1 of 1 gateway');
  });
});
