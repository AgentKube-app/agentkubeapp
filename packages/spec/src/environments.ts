// Capability 23, Environments and deploy: the rules and words every harness shares (the console, the CLI) and the server
// applies, so they cannot drift. Moved unchanged from the console (apps/harness pages/work2/lib.ts and environments.ts),
// where the browser worked them out:
//
//   - which environments a person sees (the control plane's definitions with their runtimes, a project's own environment
//     files, or, hosted, the repository's environments/*.yaml), and their names;
//   - the rows of Deploy › 4 · Environments: where each runs, the version its runtime reports, its connection (one rule:
//     a runtime seen within 25 minutes is connected), and the runtimes that check in without a definition;
//   - the Env choices of a target (a local target runs as `local`; a cloud target gets the names plus dev and prod);
//   - the deploy image (`agentkubeapp/gateway:<latest>`, the one the console shows), the target cards' words and the
//     action button's label.
// Nothing here deploys: the deploy files are rendered, saved and run by the person.

import { GATEWAY_IMAGE } from './gateway-names.js';
import { cutEnd } from './linear.js';
/** The connector image every command and rendered file names. Never agentkubeapp/runtime. */
export const DEPLOY_IMAGE = GATEWAY_IMAGE; // one name, from gateway-names.ts
export const DEFAULT_DEPLOY_PORT = 4000;
/** The image of a deploy: the connector at the newest published version (`latest` when none is published). */
export function imageFor(latest: string | null | undefined): string {
  return `${DEPLOY_IMAGE}:${latest ? latest.replace(/^v/, '') : 'latest'}`;
}

/** A deploy target as GET /api/deploy/targets lists it. */
export interface DeployTargetInfo { id: string; name: string; note: string; status: 'ready' | 'placeholder'; mono?: string }
/** A runtime that checks in (the control plane's record). */
export interface RuntimeInfo { id: string; name: string; environment: string; host?: string; version?: string; lastHeartbeat: string; lastSeen?: string; counts: { agents?: number }; urls?: Record<string, string>; build?: string | null; bundleVersion?: string }
/** An environment's definition (the control plane's, or drawn from an environments/<name>.yaml file without runtimes). */
export interface EnvironmentDefinition { org: string; name: string; tags: Record<string, string>; target: string; components: string[]; image?: string; urls: Record<string, string>; created: string; by: string; updated: string; runtimes: RuntimeInfo[]; /** R7: the Protected switch (absent: isProtectedEnvironment falls back to the production rule). */ protected?: boolean;
  /** R7: whether the switch is changed here (PUT /api/org/environments/:name/protected). False when it is set in the
   *  environment's file (hosted): `protectedFile` names the file (words environment.protectFromFile / unprotectFromFile). */
  protectedEditable?: boolean; protectedFile?: string }
/** R7: the hint for a Protected switch set in a file: how to turn it to `on` there (`environment.protectFromFile` or
 *  `environment.unprotectFromFile`); null when the switch is changed in AgentKube. */
export const protectedFileHint = (e: Pick<EnvironmentDefinition, 'name' | 'protectedEditable' | 'protectedFile'>, on: boolean): { key: 'environment.protectFromFile' | 'environment.unprotectFromFile'; vars: { file: string; environment: string } } | null =>
  e.protectedEditable === false ? { key: on ? 'environment.protectFromFile' : 'environment.unprotectFromFile', vars: { file: e.protectedFile ?? environmentFilePath(e.name), environment: e.name } } : null;
/** An organization environment's file, as the repository keeps it. */
export const environmentFilePath = (name: string) => `environments/${name}.yaml`;
/** environments/<name>.yaml as the runtime reads it. */
export interface EnvironmentFileInfo { name: string; path?: string; target?: string; region?: string; components?: string[]; tags?: string[]; version?: string; agents?: Record<string, string>; branch?: string; uses?: string;
  /** R7: `protected: true|false` in the file (hosted: the Protected switch); absent: the production rule. */
  protected?: boolean }
export interface DefinedEnvironments { environments: EnvironmentDefinition[]; unassigned: RuntimeInfo[] }

/** The design's "2 · Where" cards (template.html TARGETS): label, kind line and brand icon, by today's target id. A target
 *  the API does not list is not shown (OpenShift and Kubernetes today). */
export const TARGET_CARDS: Record<string, { l: string; k: string; icon: string; local: boolean; order: number }> = {
  docker: { l: 'Docker', k: 'local', icon: 'brand:docker', local: true, order: 0 },
  podman: { l: 'Podman', k: 'local', icon: 'brand:podman', local: true, order: 1 },
  aws: { l: 'AWS', k: 'Fargate', icon: 'brand:amazonwebservices', local: false, order: 2 },
  appservice: { l: 'Azure', k: 'Apps', icon: 'lucide:cloud', local: false, order: 3 },
  cloudrun: { l: 'Google', k: 'Cloud Run', icon: 'brand:googlecloud', local: false, order: 4 },
  openshift: { l: 'OpenShift', k: 'Deployment', icon: 'brand:redhatopenshift', local: false, order: 5 },
  kubernetes: { l: 'Kubernetes', k: 'Helm', icon: 'brand:kubernetes', local: false, order: 6 },
};
export type TargetCard = { id: string; l: string; k: string; icon: string; local: boolean; placeholder: boolean };

/** Today's targets as the design's cards, in the design's order; unknown ids keep their own name. A placeholder target
 *  (AWS today: the service is still to be decided) says so on its kind line instead of the design's "Fargate". */
export function targetCards(targets: DeployTargetInfo[]): TargetCard[] {
  return targets
    .map((t) => {
      const c = TARGET_CARDS[t.id];
      const placeholder = t.status === 'placeholder';
      if (!c) return { id: t.id, l: t.name, k: placeholder ? 'to be decided' : t.note, icon: 'lucide:server', local: false, placeholder, order: 99 };
      return { id: t.id, l: c.l, k: placeholder ? 'to be decided' : c.k, icon: c.icon, local: c.local, placeholder, order: c.order };
    })
    .sort((a, b) => a.order - b.order)
    .map(({ order: _o, ...c }) => c);
}

/** The Env chips: a local target runs as `local`; a cloud target offers the organization's environment names with dev and
 *  prod, as today's bundle editor does. */
export function envChoices(local: boolean, orgEnvs: string[] | undefined): string[] {
  if (local) return ['local'];
  return [...new Set([...(orgEnvs ?? []), 'dev', 'prod'].filter((e) => e && e !== 'local'))];
}

/** An environment name as the console's Define slugs it (letters, digits and dashes, at most 32). */
export function slugEnv(s: string): string {
  return cutEnd(s.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, ''), '-').slice(0, 32);
}

/** Runtimes check in every 10 minutes; connected means seen within two and a half intervals (today's Environments). */
export const CONNECTED_MS = 25 * 60_000;
export type Conn = 'connected' | 'disconnected' | 'waiting';
export function connection(rts: RuntimeInfo[], now = Date.now()): { state: Conn; age?: number } {
  const seen = rts.map((r) => Math.max(new Date(r.lastSeen ?? 0).getTime(), new Date(r.lastHeartbeat || 0).getTime())).filter((t) => t > 0);
  if (!seen.length) return { state: 'waiting' };
  const age = now - Math.max(...seen);
  return age < CONNECTED_MS ? { state: 'connected', age } : { state: 'disconnected', age };
}

/** One row of Deploy › 4 · Environments (the console adds only its colour dot, from `conn`). */
export type EnvRow = { name: string; where: string; version: string; conn: Conn; target: string; components: string[]; implicit: boolean; branchless: boolean };

/** "4 · Environments": every defined environment, plus runtimes whose tag has no definition yet, with where it runs, the
 *  version its runtime reports and its connection. */
export function envRows(data: DefinedEnvironments | null | undefined, targets: DeployTargetInfo[], now = Date.now()): EnvRow[] {
  if (!data) return [];
  // "Azure East US", "AWS us-east-1" (provider and region tag), else "Azure Apps", "Docker · local".
  const where = (target: string, tags: Record<string, string>) => {
    const t = targets.find((x) => x.id === target);
    const c = TARGET_CARDS[target];
    if (c && tags.region) return `${c.l} ${tags.region}`;
    const name = c ? (c.local ? `${c.l} · local` : `${c.l} ${c.k}`) : t?.name ?? target;
    return tags.region ? `${name} · ${tags.region}` : name;
  };
  const defined = data.environments.map((e) => {
    const c = connection(e.runtimes, now);
    const v = e.runtimes.find((r) => r.version)?.version;
    return { name: e.name, where: where(e.target, e.tags), version: v ? `v${v.replace(/^v/, '')}` : '—', conn: c.state, target: e.target, components: e.components, implicit: false, branchless: true };
  });
  const names = new Set(defined.map((e) => e.name));
  const implicit = [...new Set(data.unassigned.map((r) => r.environment))].filter((n) => !names.has(n)).map((name) => {
    const rts = data.unassigned.filter((r) => r.environment === name);
    const c = connection(rts, now);
    const v = rts.find((r) => r.version)?.version;
    return { name, where: 'reported by its runtime · not defined yet', version: v ? `v${v.replace(/^v/, '')}` : '—', conn: c.state, target: 'docker', components: ['runtime'], implicit: true, branchless: true };
  });
  return [...defined, ...implicit];
}

/** A file's `tags` ("tier:prod", "region=eastus", or a bare word) and its region, as a definition's tag map. */
export function tagsOf(f: Pick<EnvironmentFileInfo, 'tags' | 'region'>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of f.tags ?? []) {
    if (typeof t !== 'string' || !t.trim()) continue;
    const m = /^([^:=]+)[:=](.*)$/.exec(t.trim());
    if (m) out[m[1].trim()] = m[2].trim(); else out[t.trim()] = 'true';
  }
  if (f.region && !out.region) out.region = f.region;
  return out;
}

/** environments/<name>.yaml files drawn as the control plane's definitions (no runtimes, no dates). */
export function defsFromFiles(files: EnvironmentFileInfo[]): EnvironmentDefinition[] {
  return files.filter((f) => f && typeof f.name === 'string' && f.name).map((f) => ({
    org: '', name: f.name, tags: tagsOf(f), target: f.target ?? '', components: f.components ?? [], urls: {}, created: '', by: '', updated: '', runtimes: [],
  }));
}

/** R4: a project's own environments drawn over the control plane's definitions (self-hosted): each shows the runtimes of
 *  the shared target it uses (or of the same name); its own target, components and tags win. */
export function projectDefs(files: EnvironmentFileInfo[], shared: EnvironmentDefinition[]): EnvironmentDefinition[] {
  return defsFromFiles(files).map((d) => {
    const f = files.find((x) => x.name === d.name);
    const base = shared.find((s) => s.name === (f?.uses ?? d.name));
    return base ? { ...base, name: d.name, tags: { ...base.tags, ...d.tags }, target: d.target || base.target, components: d.components.length ? d.components : base.components } : d;
  });
}

/** The current project's environments when it is not the default project (null: the default project, or none). */
export type ProjectEnvironmentFiles = { scope: 'project' | 'organization'; environments: EnvironmentFileInfo[]; listed?: string[] } | null;

/** Where the environments come from, for `environmentsView`: each source answers as its route does (a refused or failed
 *  read throws an Error with the route's message, as the console's client did). */
export interface EnvironmentSources {
  /** The hosted service (no control plane): the repository's files only. */
  hosted: boolean;
  /** R4: the current project's environments when it is not the default project (null otherwise). */
  project: ProjectEnvironmentFiles;
  /** GET /api/environments' files (the default project's, hosted). */
  files: () => Promise<EnvironmentFileInfo[]>;
  /** The control plane's definitions with their runtimes (GET /api/org/environments/defined). */
  defined: () => Promise<DefinedEnvironments>;
  /** The control plane's environment names (GET /api/org/environments). */
  names: () => Promise<string[]>;
  targets: DeployTargetInfo[];
  now?: number;
}
/** What Deploy, Go live and Monitor draw of the environments, and what `aka env` prints: the same answer. */
export interface EnvironmentsView {
  /** The definitions (null when they could not be read; `definedError` says why, as the console's line shows it). */
  defined: DefinedEnvironments | null;
  definedError?: string;
  /** The names a cloud target offers (null when they could not be read). */
  names: string[] | null;
  rows: EnvRow[];
  /** The Env chips: a local target's and a cloud target's. */
  choices: { local: string[]; cloud: string[] };
}

/** The console's loadDefinedEnvironments + loadEnvironmentNames + envRows + envChoices, as one answer (moved unchanged). */
export async function environmentsView(s: EnvironmentSources): Promise<EnvironmentsView> {
  const pe = s.project;
  const nameList = (l: EnvironmentFileInfo[]) => l.map((e) => e.name).filter((n): n is string => typeof n === 'string' && !!n);
  const loadDefined = async (): Promise<DefinedEnvironments> => {
    if (!s.hosted) {
      if (!pe || (pe.scope === 'organization' && !pe.listed)) return s.defined();
      // a project's own environments show even where no control plane answers (drawn from its files, without runtimes)
      const all = await s.defined().catch(() => null);
      if (pe.scope === 'organization') return { environments: all ? all.environments.filter((e) => pe.listed!.includes(e.name)) : defsFromFiles(pe.environments), unassigned: [] };
      return { environments: all ? projectDefs(pe.environments, all.environments) : defsFromFiles(pe.environments), unassigned: [] };
    }
    // R7: hosted, the Protected switch is the file's `protected:` (read-only here)
    const fromFiles = (files: EnvironmentFileInfo[]) => defsFromFiles(files).map((d) => {
      const f = files.find((x) => x.name === d.name);
      return { ...d, ...(typeof f?.protected === 'boolean' ? { protected: f.protected } : {}), protectedEditable: false, protectedFile: f?.path ?? environmentFilePath(d.name) };
    });
    if (pe) return { environments: fromFiles(pe.environments), unassigned: [] };
    return { environments: fromFiles(await s.files()), unassigned: [] };
  };
  const loadNames = async (): Promise<string[]> => {
    if (!s.hosted) {
      if (pe?.scope === 'project') return nameList(pe.environments);
      if (pe?.listed) { const r = await s.names().catch(() => null); return r ? r.filter((n) => pe.listed!.includes(n)) : nameList(pe.environments); }
      return s.names();
    }
    if (pe) return nameList(pe.environments);
    return nameList(await s.files());
  };
  let defined: DefinedEnvironments | null = null; let definedError: string | undefined;
  try { defined = await loadDefined(); } catch (e) { definedError = (e as Error).message; }
  const names = await loadNames().catch(() => null);
  return {
    defined, ...(definedError !== undefined ? { definedError } : {}), names,
    rows: envRows(defined, s.targets, s.now ?? Date.now()),
    choices: { local: envChoices(true, names ?? undefined), cloud: envChoices(false, names ?? undefined) },
  };
}

/** The action button: "Start locally" for a local target, "Deploy to <target> · <env>" for a cloud one. */
export const deployActionLabel = (local: boolean, target: string, env: string) => (local ? 'Start locally' : `Deploy to ${target} · ${env}`);
/** The line the console shows when the definitions cannot be read. */
export const environmentsErrorText = (error: string) => `Environments live in your AgentKubeApp account: ${error}.`;
/** No environment yet, with where one is defined: the console's "below" (its form), the CLI's command (S2-119). */
export const noEnvironmentsText = (define: string) => `No environments yet. Define one ${define}; it shows here once its runtime checks in.`;
export const NO_ENVIRONMENTS_YET = noEnvironmentsText('below');
export const NO_ENVIRONMENTS_YET_CLI = noEnvironmentsText('with aka env define <name> [--target <target>]');
/** `aka deploy`: what it did, and what it did not (it never deploys). */
export const DEPLOY_FILES_NOTE = 'Nothing was deployed. Run the command next to the files yourself.';
const PROD_WORDS = new Set(['prod', 'production', 'prd', 'live']);
const PROD_TAG_KEYS = ['tier', 'env', 'environment', 'stage'];
/**
 * Whether an environment is production (task R round 1, kept by; moved here from spec-cloud roles.ts unchanged, S2-78).
 * Today's environment data is a name (control `environments`, a runtime's AGENTKUBEAPP_ENVIRONMENT tag,
 * `environments/<name>.yaml`) and the key:value tags given to it:
 *   - the name is prod, production, prd or live, or starts or ends with one of them as a word (prod-eu, eu-prod, live-2);
 *   - or a tag tier, env, environment or stage says prod, production, prd or live; or a tag `prod` says true or yes;
 *   - an environment with no name counts as production (the safe side).
 */
export function isProdEnvironment(name: string | null | undefined, tags?: Record<string, string> | null): boolean {
  const n = String(name ?? '').trim().toLowerCase();
  if (!n) return true;
  const words = n.split(/[^a-z0-9]+/).filter(Boolean);
  if (PROD_WORDS.has(n) || (words.length && (PROD_WORDS.has(words[0]) || PROD_WORDS.has(words[words.length - 1])))) return true;
  for (const [k, v] of Object.entries(tags ?? {})) {
    const key = k.trim().toLowerCase(); const val = String(v).trim().toLowerCase();
    if (PROD_TAG_KEYS.includes(key) && PROD_WORDS.has(val)) return true;
    if (key === 'prod' && (val === 'true' || val === 'yes')) return true;
  }
  return false;
}
/** Step 2 (S2-75): Deploy's routes while the Deploy page is off here (hosted, or runtime.yaml `features: { deploy: off }`). */
export const DEPLOY_OFF_TEXT = 'Deploy · turned off here';
export const DEPLOY_HOW_NOTE = 'AgentKubeApp renders the deploy files for the target in step 2, without a pipeline. Good for local and dev.';
/** The line above the command, as the console words it per kind of target. */
export const deployCommandLead = (local: boolean) => (local ? 'Run this on your machine. The runtime pairs itself on first start.' : 'Run it from your cloud’s shell, next to the deploy files:');
export const AWS_PLACEHOLDER_NOTE = 'The final AWS service is still to be decided; App Runner is shown as the closest equivalent to Cloud Run.';
