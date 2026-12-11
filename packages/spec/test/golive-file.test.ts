// golive/<env>.yaml (console-review/go-live-after.html): the path, the reading the runtime enforces, and the writing the
// console's Publish / Update / Unpublish and `aka golive publish|unpublish` share; the environment's gateway and its
// approval tag.
import { describe, expect, it } from 'vitest';
import {
  environmentGateway, goLiveCliLines, goLiveEnvProblem, goLivePath, goLivePublished, needsApproval, publishGoLive, readGoLiveSettings, snippetAccess, unpublishGoLive,
  taggedEnvironments, widgetSnippet, writeGoLiveSettings,
} from '../src/index.js';

describe('golive/<env>.yaml', () => {
  it('lives in the project, the default project at the root; an environment name never climbs out', () => {
    expect(goLivePath('cli-a', 'dev')).toBe('projects/cli-a/golive/dev.yaml');
    expect(goLivePath('default', 'prod')).toBe('golive/prod.yaml');
    expect(goLivePath('', 'qa')).toBe('golive/qa.yaml');
    expect(goLiveEnvProblem('../x')).not.toBe('');
    expect(() => goLivePath('cli-a', '../secrets')).toThrow();
  });

  it('reads the switches as the runtime does (defaults on; the other spellings; agents as a list or "a, b")', () => {
    expect(readGoLiveSettings('')).toEqual({ widget: true, hostedPage: true, agents: [] });
    expect(readGoLiveSettings('widget: off\nhosted_page: on\nagents: [a, b]\n')).toEqual({ widget: false, hostedPage: true, agents: ['a', 'b'] });
    expect(readGoLiveSettings('widget: { enabled: false }\nhosted: { enabled: false }\nagents: "a, b"\n')).toEqual({ widget: false, hostedPage: false, agents: ['a', 'b'] });
    expect(readGoLiveSettings('widget: [unclosed')).toBeNull();
    expect(goLivePublished(null)).toBe(false);
    expect(goLivePublished({ widget: false, hostedPage: false, agents: [] })).toBe(false);
    expect(goLivePublished({ widget: true, hostedPage: false, agents: [] })).toBe(true);
  });

  it('Publish creates the file with its first line, widget on and the agent; Update keeps other keys and comments', () => {
    const made = publishGoLive(null, { agents: ['visit-prep-pkg'] }, { project: 'cli-a', env: 'dev' });
    expect(made).toBe('# what cli-a has live in dev (read by the dev runtime)\nwidget: on\nhosted_page: on\nagents: [visit-prep-pkg]\n');
    expect(readGoLiveSettings(made)).toEqual({ widget: true, hostedPage: true, agents: ['visit-prep-pkg'] });
    const was = '# mine\nwidget: off # keep me\nhostedPage: off\nversions: { a: 3f9c2e1 }\nagents: [a]\n';
    const next = publishGoLive(was, { agents: [] }, { project: 'cli-a', env: 'dev' });
    expect(next).toContain('# mine');
    expect(next).toContain('versions: {a: 3f9c2e1}');
    expect(next).not.toContain('hostedPage');
    // the hosted page as it was (off), the widget on, every agent
    expect(readGoLiveSettings(next)).toEqual({ widget: true, hostedPage: false, agents: [] });
    expect(readGoLiveSettings(publishGoLive(was, { agents: ['b'], hostedPage: true }, { env: 'dev' }))).toEqual({ widget: true, hostedPage: true, agents: ['b'] });
  });

  it('Unpublish turns the widget and the hosted page off and keeps the agents; the hosted page switch alone', () => {
    const on = publishGoLive(null, { agents: ['a'] }, { project: 'p', env: 'qa' });
    expect(readGoLiveSettings(unpublishGoLive(on, { project: 'p', env: 'qa' }))).toEqual({ widget: false, hostedPage: false, agents: ['a'] });
    expect(readGoLiveSettings(writeGoLiveSettings(on, { hostedPage: false }, { project: 'p', env: 'qa' }))).toEqual({ widget: true, hostedPage: false, agents: ['a'] });
    // a comments-only file keeps its comment
    expect(writeGoLiveSettings('# just a note\n', { widget: true }, { env: 'qa' })).toBe('# just a note\nwidget: on\n');
  });

  it('never writes over a file that does not parse', () => {
    expect(() => publishGoLive('widget: [unclosed', { agents: [] }, { env: 'dev' })).toThrow(/does not parse/);
    expect(() => publishGoLive('- a\n- b\n', { agents: [] }, { env: 'dev' })).toThrow(/not a map/);
  });

  it('the row\'s CLI lines (the new ones marked)', () => {
    expect(goLiveCliLines('dev', 'faq')).toEqual([
      { cmd: 'aka agent faq golive --env dev', isNew: false },
      { cmd: 'aka golive publish dev --agent faq', isNew: true },
      { cmd: 'aka golive unpublish dev', isNew: true },
    ]);
  });

  it('a snippet\'s organization and key carry to another base and to Inline', () => {
    const s = widgetSnippet('faq', 'https://a', { org: 'acme', key: 'wk_"1' });
    expect(snippetAccess(s)).toEqual({ org: 'acme', key: 'wk_"1' });
    expect(widgetSnippet('faq', 'https://dev', snippetAccess(s), 'inline')).toContain('src="https://dev/w.js" data-agent="faq" data-inline="#agentkube-chat" data-org="acme" data-key="wk_&quot;1"');
    expect(snippetAccess('<script src="x"></script>')).toEqual({});
  });
});

describe('an environment\'s gateway', () => {
  const gws = [
    { id: 'g1', name: 'any-dev', tags: { environment: 'dev' } },
    { id: 'g2', name: 'cli-dev-gw', tags: { environment: 'dev', project: 'cli-a' } },
    { id: 'g3', name: 'prod-gw', tags: { environment: 'prod', approval: 'yes' } },
  ];
  it('the project\'s first, else any tagged with the environment, else none', () => {
    expect(environmentGateway(gws, 'dev', 'cli-a')).toMatchObject({ gateway: { name: 'cli-dev-gw' }, byProject: true });
    expect(environmentGateway(gws, 'dev', 'cli-a').all.map((g) => g.name)).toEqual(['cli-dev-gw', 'any-dev']);
    expect(environmentGateway(gws, 'dev', 'other')).toMatchObject({ gateway: { name: 'any-dev' }, byProject: false });
    expect(environmentGateway(gws, 'qa', 'cli-a')).toEqual({ byProject: false, all: [] });
  });
  it('the environments come from the tags: the project\'s gateways first, then the organization\'s, each once', () => {
    expect(taggedEnvironments(gws, 'cli-a')).toEqual(['dev', 'prod']);
    expect(taggedEnvironments([{ tags: { environment: 'prod' } }, { tags: { environment: 'qa', project: 'p' } }, { tags: {} }], 'p')).toEqual(['qa', 'prod']);
    expect(taggedEnvironments([], 'p')).toEqual([]);
  });
  it('approval: yes asks for approval', () => {
    expect(needsApproval(gws[2]!.tags)).toBe(true);
    expect(needsApproval({ approval: 'no' })).toBe(false);
    expect(needsApproval(undefined)).toBe(false);
  });
});
