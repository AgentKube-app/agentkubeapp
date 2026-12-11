// golive/<env>.yaml (console-review/go-live-after.html, "Publish / Update / Unpublish, agent picker, hosted page switch"):
// what a project has live in one environment. The runtime reads it (gateway project-env.ts parseGoLiveFile, which reads
// the switches with `readGoLiveSettings` below) and enforces it (golive-capability.ts serving(), S2-73). The console's Go
// live rows and `aka golive publish|unpublish` write it through the files route (PUT /api/files/<path>) with
// `writeGoLiveSettings`: no server field or route of its own. Its shape:
//
//   # what cli-a has live in dev (read by the dev runtime)
//   widget: on              # the website widget (default on)
//   hosted_page: on         # the hosted chat page /chat/<agent> (default on)
//   agents: [visit-prep-pkg]  # the agents live there (empty: every agent of the project)
//
// Everything here is pure: the path, tolerant reading, writing that keeps the file's other keys and comments, and the
// console's and CLI's shared words.
import YAML from 'yaml';
import { DEFAULT_PROJECT, PROJECTS_DIR } from './projects.js';

/** What golive/<env>.yaml switches. */
export interface GoLiveSettings {
  /** The website widget is on (default true). */
  widget: boolean;
  /** The hosted chat page is on (default true). */
  hostedPage: boolean;
  /** The agents live there, as written (empty: every agent of the project). */
  agents: string[];
}

const ENV_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
/** Why an environment name cannot name a golive file ('' when it can). */
export function goLiveEnvProblem(env: string): string {
  return ENV_RE.test(env) ? '' : `"${env}" is not an environment name.`;
}

/** The project's golive/<env>.yaml (workspace path): projects/<slug>/golive/<env>.yaml; the default project's golive/<env>.yaml. */
export function goLivePath(project: string | null | undefined, env: string): string {
  const p = goLiveEnvProblem(env);
  if (p) throw new Error(p);
  const root = !project || project === DEFAULT_PROJECT ? '' : `${PROJECTS_DIR}/${project}/`;
  return `${root}golive/${env}.yaml`;
}

const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : typeof v === 'string' ? !/^(off|false|no|0)$/i.test(v.trim()) : dflt);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);

/** golive/<env>.yaml's text as its switches (null: it does not parse). `widget` may be `{ enabled }` / `{ on }`; the hosted
 *  page `hosted_page`, `hostedPage` or `hosted` (`{ enabled }`); `agents` a list or "a, b". The runtime's own reading. */
export function readGoLiveSettings(text: string): GoLiveSettings | null {
  let d: unknown;
  try { d = YAML.parse(text); } catch { return null; }
  const o = (d && typeof d === 'object' && !Array.isArray(d) ? d : {}) as Record<string, unknown>;
  const widget = o.widget && typeof o.widget === 'object' ? (o.widget as Record<string, unknown>).enabled ?? (o.widget as Record<string, unknown>).on : o.widget;
  const hosted = o.hosted_page ?? o.hostedPage ?? (o.hosted && typeof o.hosted === 'object' ? (o.hosted as Record<string, unknown>).enabled : o.hosted);
  return { widget: bool(widget, true), hostedPage: bool(hosted, true), agents: strs(o.agents) };
}

/** Published: the file is there and the widget or the hosted page is on. */
export const goLivePublished = (s: GoLiveSettings | null | undefined): boolean => !!s && (s.widget || s.hostedPage);

/**
 * The file's text with some switches changed. The file's other keys and its comments are kept; a new file starts with the
 * line saying what it is. Writes `widget` and `hosted_page` as on / off and `agents` as a list (the other spellings the
 * runtime reads are replaced by these). Throws when the text there does not parse (nothing is written over it).
 */
export function writeGoLiveSettings(text: string | null | undefined, change: Partial<GoLiveSettings>, about: { project?: string | null; env: string }): string {
  // a new document whose first line is `comment` (on the map, so no blank line follows it)
  const fresh = (comment: string | null | undefined): YAML.Document => {
    const d = new YAML.Document({});
    if (comment) (d.contents as YAML.YAMLMap).commentBefore = comment;
    return d;
  };
  let doc: YAML.Document;
  if (text && text.trim()) {
    doc = YAML.parseDocument(text);
    if (doc.errors.length) throw new Error(`golive/${about.env}.yaml does not parse; fix it in the repository first.`);
    if (doc.contents !== null && !YAML.isMap(doc.contents)) throw new Error(`golive/${about.env}.yaml is not a map of settings; fix it in the repository first.`);
    if (doc.contents === null) doc = fresh(doc.commentBefore ?? doc.comment);
  } else {
    doc = fresh(` what ${about.project || DEFAULT_PROJECT} has live in ${about.env} (read by the ${about.env} runtime)`);
  }
  const onOff = (b: boolean) => (b ? 'on' : 'off');
  if (change.widget !== undefined) doc.set('widget', onOff(change.widget));
  if (change.hostedPage !== undefined) {
    for (const k of ['hostedPage', 'hosted']) if (doc.has(k)) doc.delete(k);
    doc.set('hosted_page', onOff(change.hostedPage));
  }
  if (change.agents !== undefined) {
    const seq = doc.createNode([...change.agents]) as YAML.YAMLSeq;
    seq.flow = true;
    doc.set('agents', seq);
  }
  return doc.toString({ flowCollectionPadding: false });
}

/** Publish / Update: the widget on, the agents picked (empty: every agent), the hosted page as chosen (else as it was, on). */
export function publishGoLive(text: string | null | undefined, o: { agents: string[]; hostedPage?: boolean }, about: { project?: string | null; env: string }): string {
  const was = text && text.trim() ? readGoLiveSettings(text) : null;
  return writeGoLiveSettings(text, { widget: true, hostedPage: o.hostedPage ?? was?.hostedPage ?? true, agents: o.agents }, about);
}
/** Unpublish: the widget and the hosted page off (the file stays, with its agents, so Publish brings it back as it was). */
export function unpublishGoLive(text: string | null | undefined, about: { project?: string | null; env: string }): string {
  return writeGoLiveSettings(text, { widget: false, hostedPage: false }, about);
}

/** The commit message of a write. */
export const goLiveCommitMessage = (action: 'publish' | 'update' | 'unpublish' | 'hosted-page', env: string): string =>
  action === 'hosted-page' ? `Go live: hosted chat page in ${env}` : `Go live: ${action} ${env}`;

/** One environment's CLI lines, as the console's row lists them (`isNew`: added with the rows). */
export function goLiveCliLines(env: string, agent: string | undefined): Array<{ cmd: string; isNew: boolean }> {
  const a = agent || '<agent>';
  return [
    { cmd: `aka agent ${a} golive --env ${env}`, isNew: false },
    { cmd: `aka golive publish ${env}${agent ? ` --agent ${agent}` : ''}`, isNew: true },
    { cmd: `aka golive unpublish ${env}`, isNew: true },
  ];
}

/** The console's and CLI's words. */
export const GOLIVE_FILE_WORDS = {
  notPublished: 'Not published',
  published: 'Published',
  noFileYet: (env: string) => `no golive/${env}.yaml yet`,
  notInRepository: 'not in the repository yet',
  synced: 'Synced with your repository',
  publishCreates: (env: string) => `No golive/${env}.yaml: Publish creates it with widget: on and the agent picked below.`,
  everyAgent: 'every agent of the project',
  agentsNote: (env: string) => `agents: in golive/${env}.yaml (empty list: every agent of the project). Saved with Update.`,
  approvalSoon: (env: string) => `Request approval: coming soon. The ${env} gateway is tagged approval: yes, so going live in ${env} will go through the Inbox for approval; until that is built it is not published from here.`,
  tagGatewayHint: 'Tag a gateway with environment: <name> in Settings › Execution & Gateway to get one row per environment.',
  doesNotParse: (env: string) => `golive/${env}.yaml does not parse; fix it in the repository first.`,
} as const;

/** Go live's Coming soon items, as the console greys them and `aka golive` lists them. */
export const GOLIVE_COMING_SOON = ['Routing by tag', 'Reachability per environment', 'Widget key per environment', 'Allowed sites per environment', 'Request approval', 'Promote an agent'] as const;
