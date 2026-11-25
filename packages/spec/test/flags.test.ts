import { describe, expect, it } from 'vitest';
import { FEATURE_FLAGS, defaultFlags, isFlagKey, resolveFlags, type FlagMap } from '../src/index.js';

describe('feature flags', () => {
  it('has one entry per key, each with an area, a description and a valid state', () => {
    const keys = FEATURE_FLAGS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of FEATURE_FLAGS) {
      expect(f.area).toBeTruthy();
      expect(f.description).toBeTruthy();
      expect(['on', 'off', 'preview']).toContain(f.state);
    }
  });

  it('starts every v3 feature in the state the plan gives it', () => {
    const d = defaultFlags();
    // on: existing features remapped
    for (const k of ['agent.build', 'agent.steps', 'agent.knowledge', 'agent.try', 'conversations', 'tests.suite', 'deploy', 'golive', 'monitor', 'repository', 'team', 'inbox', 'gallery', 'settings.mcp', 'settings.skills', 'settings.models', 'shell.docs', 'repository.editor', 'team.projectRoles', 'settings.groups', 'projects.multiple', 'requirements', 'gallery.newProject', 'gallery.templates'] as const) expect(d[k]).toBe('on'); // projects for real; templates
    // preview: shown as Coming soon
    for (const k of ['requirements.chat', 'deploy.promote', 'deploy.rollback', 'deploy.pipelines', 'deploy.chat', 'golive.widgetDesigner', 'gallery.import', 'gallery.connect', 'settings.channels', 'settings.alm', 'settings.appearance', 'settings.sso', 'team.audit', 'engine.cards'] as const) expect(d[k]).toBe('preview');
    // off: not shown at all
    for (const k of ['chat.startCard', 'steps.approvalNotify', 'monitor.seats', 'settings.linkedAccounts', 'inbox.twoApprover', 'settings.planUsage', 'shell.rolePreview', 'shell.support'] as const) expect(d[k]).toBe('off'); // shell.support off until AKA's docs agent exists
  });

  it('hosted: Embed is off until builder.js is in the hosted image; self-hosted it is on', () => {
    expect(defaultFlags()['golive.embed']).toBe('on');
    expect(defaultFlags({ hosted: true })['golive.embed']).toBe('off');
  });

  it('overrides can only turn a flag off, never on or back to preview', () => {
    const d = defaultFlags();
    const r = resolveFlags(d, { 'deploy.rollback': 'off', 'chat.startCard': 'on', 'monitor.seats': 'preview', 'requirements.chat': 'on', 'settings.alm': true, inbox: 'off' });
    expect(r['deploy.rollback']).toBe('off');
    expect(r.inbox).toBe('off');
    expect(r['chat.startCard']).toBe('off');
    expect(r['monitor.seats']).toBe('off');
    expect(r['requirements.chat']).toBe('preview');
    expect(r['settings.alm']).toBe('preview');
  });

  it('ignores unknown keys and bad input, and does not change its inputs', () => {
    const d = defaultFlags();
    const copy = { ...d };
    const r = resolveFlags(d, { 'no.such.flag': 'off', constructor: 'off' });
    expect(r).toEqual(d);
    expect(d).toEqual(copy);
    expect(resolveFlags(d, null)).toEqual(d);
    expect(resolveFlags(d, 'off' as unknown as Record<string, unknown>)).toEqual(d);
    expect(Object.keys(r)).not.toContain('no.such.flag');
    expect(isFlagKey('deploy.rollback')).toBe(true);
    expect(isFlagKey('nope')).toBe(false);
  });

  it('an override on top of an already-off flag stays off', () => {
    const d: FlagMap = { ...defaultFlags(), conversations: 'off' };
    expect(resolveFlags(d, { conversations: 'on' }).conversations).toBe('off');
  });
});
