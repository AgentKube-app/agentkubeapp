// One interface, no drift: every capability in spec's RELEASE_ROUTES has its routes.ts
// wrapper, its SDK function (exported from @agentkubeapp/core), its CLI command (registered, and not "not available yet"),
// an entry in docs/reference/sdk.md and in docs/reference/cli.md, and its console screen in the table below. A route added
// to the table without one of these fails here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RELEASE_ROUTES, type ContractRoute } from '@agentkubeapp/spec';
import * as R from '../src/http/routes.js';
import * as SDK from '../src/index.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const SDK_MD = read('../../../docs/reference/sdk.md');
const CLI_MD = read('../../../docs/reference/cli.md');
/** The CLI's registry (open source, beside core): one command entry per line, as `{ name: …, usage: '…', … operation: … }`. */
const CLI_ENTRIES = [read('../../cli/src/commands.ts'), read('../../cli/src/commands/registry.ts')]
  .flatMap((t) => t.split('\n'))
  .map((l) => ({ usage: /usage: '((?:[^'\\]|\\.)*)'/.exec(l)?.[1]?.replace(/\\'/g, "'"), notYet: /operation: null/.test(l) }))
  .filter((e): e is { usage: string; notYet: boolean } => !!e.usage);

/** The console screen each capability is on (release-manager-console.html, github-deploy-screens.html, project-groups.html). */
const CONSOLE: Record<string, string> = {
  'alm.providers': 'Settings › Deployment & Pipelines',
  'alm.connect': 'Settings › Deployment & Pipelines › Connect',
  'alm.disconnect': 'Settings › Deployment & Pipelines › Disconnect',
  'alm.identity': 'Settings › General & Profile › Profile › {provider} account (linked login); a member’s: Settings › Users & Groups › Users › the member (Owner, Admin)',
  'alm.identityLink': 'Settings › General & Profile › Profile › Link {provider}',
  'alm.identityUnlink': 'Settings › General & Profile › Profile › Unlink {provider}; a member’s: Settings › Users & Groups › Users › the member › Remove {provider} link (Owner, Admin)',
  'gateway.status': 'Settings › Execution & Gateway › gateway card (Start deploy, pending deploys, Updated outside AgentKube)',
  'gateway.pairing': 'Settings › Execution & Gateway › Add a gateway (Where, How)',
  'gateway.deploy': 'Gateway card › Start deploy (Override and start deploy)',
  'gateway.deploys': 'Gateway card › deploys (Waiting for approval, Online, Deploy failed)',
  'gateway.deployOne': 'Gateway card › a deploy (Review in {provider})',
  'gateway.change': 'Gateway card › Update · Roll back',
  'audit.list': 'Audit log (left rail, Owner and Admin)',
  'audit.export': 'Audit log › Export to Excel',
  'environment.protected': 'Deploy › Environments › Protected',
  'member.roles': 'Roles › Users › Edit roles (Environments)',
  'group.create': 'Roles › Groups › New group (Typed emails | From a directory group, Environments)',
  'group.update': 'Roles › Groups › group (From your directory, Environments)',
  'group.sync': 'Roles › Groups › group (synced from the directory)',
  'project.roles': 'Project › Team',
  'project.setRole': 'Project › Team › + Add group',
  'project.removeRole': 'Project › Team › Remove',
  'project.connectRepository': 'Project › Project repository › Connect GitHub',
  'sso.defaultRole': 'Settings › Identity & SSO › Default role: None',
};

/** Capabilities completed by the linked-groups work (TP15: `linkGroup`, `syncGroups`, the project-role functions,
 *  `aka groups link | sync`, `aka project <name> team`). Checked here once complete: while one is incomplete its test
 *  passes and says what is missing; once complete it fails until it is taken off this list, so from then on it is checked
 *  like the rest. */
const OWNED_ELSEWHERE: Record<string, string> = {};

/** A command form's fixed lead: its words up to the first option (`[--…]`, `--…`); an optional word (`[<deploy>]`) counts
 *  as its placeholder. */
const lead = (form: string) => { const out: string[] = []; for (const w of form.trim().split(/\s+/)) { if (/^\[<[^\s\]]+>\]$/.test(w)) { out.push(w.slice(1, -1)); continue; } if (w.startsWith('[') || w.startsWith('--')) break; out.push(w); } return out; };
const placeholder = (w: string) => w.includes('<');
/** Whether a registry usage starts with the contract form's lead (a placeholder matches any one word). */
const fits = (usage: string, want: string[]) => usage.split(' | ').some((f) => { const u = lead(f); return u.length >= want.length && want.every((w, i) => w === u[i] || (placeholder(w) && (placeholder(u[i]) || !u[i].startsWith('-')))); });

/** What a capability lacks (empty: complete). */
function missing(r: ContractRoute): string[] {
  const out: string[] = [];
  if (typeof (R as Record<string, unknown>)[r.routes] !== 'function') out.push(`routes.ts ${r.routes}`);
  // `a / b`, `a(…) · b(…)`: each function's name before its arguments
  for (const fn of r.sdk.split(/ \/ | · /).map((s) => s.trim().split('(')[0])) {
    if (typeof (SDK as Record<string, unknown>)[fn] !== 'function') out.push(`SDK ${fn}`);
    if (!new RegExp(`\`${fn}[(\`]`).test(SDK_MD)) out.push(`sdk.md ${fn}`);
  }
  for (const form of r.cli.split(' · ')) {
    const want = lead(form);
    const entry = CLI_ENTRIES.find((e) => fits(e.usage, want));
    if (!entry) { out.push(`CLI ${want.join(' ')}`); continue; }
    if (entry.notYet) out.push(`CLI ${want.join(' ')} (not available yet)`);
    if (!CLI_MD.includes(entry.usage.split(' | ')[0])) out.push(`cli.md ${entry.usage.split(' | ')[0]}`);
  }
  if (!CONSOLE[r.id]?.trim()) out.push('console screen');
  return out;
}

describe('RELEASE_ROUTES: route → routes.ts → SDK → CLI → docs → console', () => {
  it('names every capability once, and the console table has no other', () => {
    const ids = RELEASE_ROUTES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(CONSOLE).sort()).toEqual([...ids].sort());
    for (const id of Object.keys(OWNED_ELSEWHERE)) expect(ids, id).toContain(id);
  });

  for (const r of RELEASE_ROUTES.filter((x) => !(x.id in OWNED_ELSEWHERE))) {
    it(`${r.id}: ${r.method} ${r.path}`, () => {
      expect(missing(r)).toEqual([]);
    });
  }

  for (const r of RELEASE_ROUTES.filter((x) => x.id in OWNED_ELSEWHERE)) {
    it(`${r.id} (${OWNED_ELSEWHERE[r.id]}): checked like the rest once complete`, () => {
      const m = missing(r);
      expect(m.length, `${r.id} is complete: take it off OWNED_ELSEWHERE so it stays checked`).toBeGreaterThan(0);
      // what it lacks today may only be the other agent's parts, never its route wrapper or its console screen
      expect(m.filter((x) => x.startsWith('routes.ts') || x === 'console screen')).toEqual([]);
    });
  }
});

describe('the release SDK names (and their aliases) are exported and documented', () => {
  const NAMES = ['almProviders', 'almConnectUrl', 'disconnectAlm', 'almIdentity', 'linkAlmIdentity', 'unlinkAlmIdentity','deployGateway', 'gatewayDeploys', 'gatewayDeploy', 'updateGateway', 'rollbackGateway',
    'audit', 'auditExport', 'protectEnvironment', 'unprotectEnvironment', 'deployRefusalOf', 'connectProjectRepository', 'connectProjectRepo', 'setMemberRoles', 'updateGroup'];
  it.each(NAMES)('%s', (fn) => {
    expect(typeof (SDK as Record<string, unknown>)[fn]).toBe('function');
    if (fn !== 'connectProjectRepo') expect(SDK_MD).toMatch(new RegExp(`\`${fn}[(\`]`));
  });
  // one interface: the contract's names only, no second name for the same call
  it.each(['auditLog', 'changeGateway', 'almProvider', 'gatewayIdOf', 'setEnvironmentProtected'])('%s is not public', (fn) => {
    expect((SDK as Record<string, unknown>)[fn]).toBeUndefined();
  });
  it('DeployRefusedError is an ApiError', () => {
    expect(new SDK.DeployRefusedError(403, 'x', {}, 'not_release_manager')).toBeInstanceOf(SDK.ApiError);
  });
});
