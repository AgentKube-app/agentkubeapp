// Tool files: tools/<name>/TOOL.md in the agent folder. Frontmatter describes the tool (name, description, arguments, kind) and the body
// holds its implementation: a SQL query, an HTTP request, or a command (kind a2a: another organization's A2A agent, a2a.ts). The business MCP server (`agentkube mcp`) serves every tool file
// as an MCP tool; the console edits them under Actions. docs/public/reference/tools.md.

import YAML from 'yaml';
import { createHash } from 'node:crypto';
import { splitFrontmatter, type Diagnostic } from '@agentkubeapp/spec';

export type ToolKind = 'sql' | 'http' | 'command' | 'a2a';
export type ArgType = 'string' | 'number' | 'boolean';

export interface ToolArg { name: string; type: ArgType; description: string; required: boolean }

export interface ToolFile {
  name: string;
  description: string;
  kind: ToolKind;
  args: ToolArg[];
  /** sql: the environment variable holding the connection string (default DATA_DATABASE_URL). */
  connection?: string;
  /** sql: the query with :arg placeholders. */
  sql?: string;
  /** http: request template; {arg} and ${ENV} are substituted in url, headers and body. */
  http?: { method: string; url: string; headers?: Record<string, string>; body?: string; pick?: string;
    /** `html` keeps a web page's raw markup where the runner would turn it into text; `text` is the default. */
    format?: 'text' | 'html';
    /** G8 (TOOL.md `body_file`): the request's body is one of the conversation's files. */
    bodyFile?: BodyFile };
  /** command: run in the agent folder with the arguments as JSON on stdin; stdout is the result. */
  command?: string;
  /** a2a: another organization's A2A agent (a2a.ts): its Agent Card's address, the key as a ${SECRET} reference (never the
   *  key itself), and how long to wait for its answer in seconds. */
  a2a?: { card: string; key?: string; timeout?: number };
  /** Free text under the implementation: when to use it, what it returns. */
  notes: string;
  /** Commands it needs on the MCP server (D4), e.g. [python3, chromium]; checked against what the connector reports. */
  needs?: string[];
  /** command (item 6a): libraries the tool brings, exact versions only (npm `name@x.y.z`, pip `name==x.y.z`). Installed once
   *  per agent on the gateway (tools.prepare) and mounted read-only in the conversation sandbox. */
  packages?: ToolPackages;
  /** command (item 6a): the only hosts a run may connect to. Absent = open network (legacy, flagged with a warning). */
  hosts?: string[];
  /** Item 6 F2: named pre-filled settings, e.g. { story: { size: '1080x1920' }, final: { final: 'true' } }. Called as
   *  tool(preset: "story" | ["story","final"], ...args); preset values fill in first. */
  presets?: Record<string, Record<string, string>>;
  /** Item 6 F2: args the agent may set even when a preset sets them. Default: none (preset values are locked). */
  adjustable?: string[];
  /** Item 6 F2: arg → regex source an adjusted value must match (whole value). */
  limits?: Record<string, string>;
  /** `max_file_mb`: the largest file it needs to take or make, in MB, when that is over 10. A conversation of its agent then
   *  takes files of that size (never a public visitor's). */
  maxFileMb?: number;
  /** One call per model reply: the engine asks the model not to batch calls when an offered tool sets this. */
  sequential?: boolean;
}

export interface ToolPackages { npm: string[]; pip: string[] }

/** G8: an http tool sends one of the conversation's files. `file` is the file's name in the conversation ({arg}s are filled
 *  in). `as: raw` (default) sends the bytes as the body, with the file's type unless the tool sets content-type; `multipart`
 *  sends multipart/form-data with the file in `field` (default "file") and `fields` as text parts ({arg} and ${ENV}
 *  filled in). Only the conversation's own files, at most BODY_FILE_MAX_BYTES; only where the run has the conversation
 *  (the gateway that holds its files). */
export interface BodyFile { file: string; as: 'raw' | 'multipart'; field?: string; fields?: Record<string, string> }

function parseBodyFile(v: unknown, method: string, hasBody: boolean, diagnostics: Diagnostic[]): BodyFile | undefined {
  const bad = (m: string) => { diagnostics.push({ level: 'error', message: `body_file: ${m}` }); return undefined; };
  // `body_file: "{file}"`, or a mapping; an unquoted `body_file: {file}` is YAML for { file: null }: the same
  const o: Record<string, unknown> = typeof v === 'string' ? { file: v } : v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
  if (o.file === null && Object.keys(o).length === 1) o.file = '{file}';
  if (typeof o.file !== 'string' || !o.file.trim()) return bad('needs the file\'s name, for example body_file: "{file}" or body_file: { file: "{file}", as: multipart }');
  const unknown = Object.keys(o).filter((k) => !['file', 'as', 'field', 'fields'].includes(k));
  if (unknown.length) return bad(`unknown key${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} (file, as, field, fields)`);
  const as = o.as === undefined ? 'raw' : o.as;
  if (as !== 'raw' && as !== 'multipart') return bad('as must be raw or multipart');
  if (method === 'GET' || method === 'HEAD') return bad(`a ${method} request has no body; use POST or PUT`);
  if (hasBody) return bad('use body or body_file, not both (multipart text parts go in fields)');
  if (as === 'raw' && (o.field !== undefined || o.fields !== undefined)) return bad('field and fields apply to as: multipart only');
  if (o.field !== undefined && (typeof o.field !== 'string' || !/^[A-Za-z0-9_.[\]-]{1,100}$/.test(o.field))) return bad('field must be a form field name, for example file');
  let fields: Record<string, string> | undefined;
  if (o.fields !== undefined) {
    if (!o.fields || typeof o.fields !== 'object' || Array.isArray(o.fields)) return bad('fields must be a mapping of name → text');
    fields = Object.fromEntries(Object.entries(o.fields as Record<string, unknown>).map(([k, x]) => [k, x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x)]));
  }
  return { file: o.file.trim(), as, ...(typeof o.field === 'string' ? { field: o.field } : {}), ...(fields && Object.keys(fields).length ? { fields } : {}) };
}

/** True when a run of this tool needs the conversation's files (it must run where they are: the conversation's gateway). */
export const needsConversationFiles = (t: Pick<ToolFile, 'kind' | 'http'> | null | undefined): boolean => t?.kind === 'http' && !!t.http?.bodyFile;

/** npm: name@x.y.z (scoped names too); pip: name==x.y.z. Nothing else (no ranges, tags, URLs or extras). */
export const NPM_EXACT = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/;
export const PIP_EXACT = /^[A-Za-z0-9][A-Za-z0-9._-]*==\d+(\.\d+)*((a|b|rc)\d+)?(\.post\d+)?$/;
const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/;
/** The most `max_file_mb` may ask for (the gateway's own ceiling). */
export const MAX_FILE_MB = 200;
export const OPEN_NETWORK_WARNING = 'This tool may reach any website; list its hosts';

/** The package set's hash (sha256 hex of the sorted npm and pip lists, `JSON.stringify({ npm, pip })`); identical sets share
 *  one install on the gateway. Null when the tool brings no packages. */
export function packageHash(t: { packages?: ToolPackages } | null | undefined): string | null {
  const p = t?.packages;
  if (!p || (!p.npm.length && !p.pip.length)) return null;
  return createHash('sha256').update(JSON.stringify({ npm: [...p.npm].sort(), pip: [...p.pip].sort() })).digest('hex');
}

/** "cheerio 1.0.0, beautifulsoup4 4.13.4": how the approval card and the agent page name a package set. */
export function packageLabels(p: ToolPackages | undefined): string[] {
  if (!p) return [];
  return [...p.npm.map((x) => { const i = x.lastIndexOf('@'); return `${x.slice(0, i)} ${x.slice(i + 1)}`; }), ...p.pip.map((x) => x.replace('==', ' '))];
}

const strList = (v: unknown): string[] | null => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]).map((x) => x.trim()).filter(Boolean) : null);

const KINDS: ToolKind[] = ['sql', 'http', 'command', 'a2a'];
/** An a2a tool's default arguments, when its file declares none: the message, and the remote task it answers. */
export const A2A_DEFAULT_ARGS: readonly ToolArg[] = [
  { name: 'message', type: 'string', description: 'What to say to the remote agent', required: true },
  { name: 'task', type: 'string', description: 'The remote task to continue (one that asked for more input)', required: false },
];
/** An a2a tool's longest wait for the remote agent, in seconds (default 60). */
export const A2A_TIMEOUT_MAX = 600;
const SECRET_REF = /^\$\{[A-Z0-9_]+\}$/i;
const TYPES: ArgType[] = ['string', 'number', 'boolean'];

export function parseToolFile(src: string, dirName: string): { tool: ToolFile | null; diagnostics: Diagnostic[] } {
  const { fm, body } = splitFrontmatter(src);
  const diagnostics: Diagnostic[] = [];
  if (fm === null) return { tool: null, diagnostics: [{ level: 'error', message: 'TOOL.md needs frontmatter with name, description, kind and args', line: 1 }] };
  let data: Record<string, unknown>;
  try { data = (YAML.parse(fm) ?? {}) as Record<string, unknown>; } catch (e) { return { tool: null, diagnostics: [{ level: 'error', message: `TOOL.md frontmatter: ${(e as Error).message}`, line: 2 }] }; }
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : dirName;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) diagnostics.push({ level: 'error', message: `tool name "${name}" must be lowercase letters, digits and dashes` });
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!description) diagnostics.push({ level: 'error', message: 'TOOL.md needs "description"' });
  const kind = String(data.kind ?? '').trim() as ToolKind;
  if (!KINDS.includes(kind)) diagnostics.push({ level: 'error', message: `kind must be one of ${KINDS.join(', ')}` });
  const args: ToolArg[] = [];
  const rawArgs = data.args;
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    for (const [an, av] of Object.entries(rawArgs as Record<string, unknown>)) {
      const a = (av && typeof av === 'object' ? av : { description: String(av ?? '') }) as Record<string, unknown>;
      const type = (typeof a.type === 'string' && TYPES.includes(a.type as ArgType) ? a.type : 'string') as ArgType;
      args.push({ name: an, type, description: typeof a.description === 'string' ? a.description : '', required: a.required !== false });
    }
  } else if (rawArgs !== undefined) diagnostics.push({ level: 'error', message: 'args must be a mapping of name → { type, description, required }' });
  const tool: ToolFile = { name, description, kind, args, notes: '' };
  if (data.needs !== undefined) {
    const n = typeof data.needs === 'string' ? data.needs.split(',').map((x) => x.trim()).filter(Boolean) : data.needs;
    if (Array.isArray(n) && n.every((x) => typeof x === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(x))) { if (n.length) tool.needs = n as string[]; }
    else diagnostics.push({ level: 'error', message: 'needs must be a list of commands, for example [python3, chromium]' });
  }
  if (data.packages !== undefined) {
    const raw = data.packages as Record<string, unknown> | null;
    if (kind !== 'command') diagnostics.push({ level: 'error', message: 'packages: apply to command tools only' });
    else if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((k) => k !== 'npm' && k !== 'pip')) diagnostics.push({ level: 'error', message: 'packages must be { npm: [name@x.y.z], pip: [name==x.y.z] }' });
    else {
      const npm = raw.npm === undefined ? [] : strList(raw.npm);
      const pip = raw.pip === undefined ? [] : strList(raw.pip);
      if (!npm) diagnostics.push({ level: 'error', message: 'packages.npm must be a list like [cheerio@1.0.0]' });
      if (!pip) diagnostics.push({ level: 'error', message: 'packages.pip must be a list like [beautifulsoup4==4.13.4]' });
      for (const x of npm ?? []) if (!NPM_EXACT.test(x)) diagnostics.push({ level: 'error', message: `packages.npm "${x}" needs an exact version, for example cheerio@1.0.0` });
      for (const x of pip ?? []) if (!PIP_EXACT.test(x)) diagnostics.push({ level: 'error', message: `packages.pip "${x}" needs an exact version, for example beautifulsoup4==4.13.4` });
      if (npm && pip && (npm.length || pip.length)) tool.packages = { npm: [...new Set(npm)], pip: [...new Set(pip)] };
    }
  }
  if (data.hosts !== undefined) {
    const h = strList(data.hosts)?.map((x) => x.toLowerCase());
    if (kind !== 'command') diagnostics.push({ level: 'error', message: 'hosts: apply to command tools only' });
    else if (!h) diagnostics.push({ level: 'error', message: 'hosts must be a list of host names, for example [example.com, api.example.com]' });
    else {
      for (const x of h) if (!HOST.test(x)) diagnostics.push({ level: 'error', message: `hosts "${x}" must be a host name (example.com or *.example.com), without https:// or a path` });
      tool.hosts = [...new Set(h)];
    }
  } else if (kind === 'command') diagnostics.push({ level: 'warning', message: OPEN_NETWORK_WARNING });
  parsePresetFields(data, args, tool, diagnostics);
  if (data.max_file_mb !== undefined) {
    const n = data.max_file_mb;
    if (kind !== 'command') diagnostics.push({ level: 'error', message: 'max_file_mb applies to command tools only' });
    else if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_FILE_MB) diagnostics.push({ level: 'error', message: `max_file_mb must be a whole number of MB from 1 to ${MAX_FILE_MB}` });
    else tool.maxFileMb = n;
  }
  if (data.sequential !== undefined) {
    if (typeof data.sequential !== 'boolean') diagnostics.push({ level: 'error', message: 'sequential must be true or false' });
    else if (data.sequential) tool.sequential = true;
  }
  // Body: the first fenced block is the implementation for sql and command; http is a yaml mapping in the frontmatter or a fenced yaml block.
  const fence = /```([a-z]*)\n([\s\S]*?)```/.exec(body);
  const rest = body.replace(/```[a-z]*\n[\s\S]*?```/, '').trim();
  tool.notes = rest;
  if (kind === 'sql') {
    tool.connection = typeof data.connection === 'string' ? data.connection : 'DATA_DATABASE_URL';
    tool.sql = (typeof data.sql === 'string' ? data.sql : fence?.[2] ?? '').trim();
    if (!tool.sql) diagnostics.push({ level: 'error', message: 'a sql tool needs its query in a ```sql block (or sql: in the frontmatter)' });
  } else if (kind === 'http') {
    let h = data.http as Record<string, unknown> | undefined;
    if (!h && fence && (fence[1] === 'yaml' || fence[1] === 'yml' || fence[1] === '')) { try { h = YAML.parse(fence[2]) as Record<string, unknown>; } catch { h = undefined; } }
    if (!h || typeof h !== 'object' || typeof h.url !== 'string') diagnostics.push({ level: 'error', message: 'an http tool needs http: { method, url, headers?, body?, pick? } in the frontmatter or a ```yaml block' });
    else {
      tool.http = { method: String(h.method ?? 'GET').toUpperCase(), url: h.url, headers: h.headers && typeof h.headers === 'object' ? Object.fromEntries(Object.entries(h.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)])) : undefined, body: typeof h.body === 'string' ? h.body : h.body !== undefined ? JSON.stringify(h.body) : undefined, pick: typeof h.pick === 'string' ? h.pick : undefined, ...(h.format === 'html' || h.format === 'text' ? { format: h.format } : {}) };
      if (h.body_file !== undefined) { const bf = parseBodyFile(h.body_file, tool.http.method, tool.http.body !== undefined, diagnostics); if (bf) tool.http.bodyFile = bf; }
    }
  } else if (kind === 'command') {
    tool.command = (typeof data.command === 'string' ? data.command : fence?.[2] ?? '').trim();
    if (!tool.command) diagnostics.push({ level: 'error', message: 'a command tool needs its command line in a ```sh block (or command: in the frontmatter)' });
  } else if (kind === 'a2a') {
    const a = data.a2a as Record<string, unknown> | undefined;
    if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.card !== 'string' || !/^https?:\/\/\S+$/i.test(a.card.trim())) {
      diagnostics.push({ level: 'error', message: 'an a2a tool needs a2a: { card: https://…/agent-card.json, key?: ${SECRET}, timeout?: seconds }' });
    } else {
      const unknown = Object.keys(a).filter((k) => !['card', 'key', 'timeout'].includes(k));
      if (unknown.length) diagnostics.push({ level: 'error', message: `a2a: unknown key${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} (card, key, timeout)` });
      // the key is a secret: only a ${NAME} reference to the organization's secrets, never the key in the file
      if (a.key !== undefined && (typeof a.key !== 'string' || !SECRET_REF.test(a.key.trim()))) diagnostics.push({ level: 'error', message: 'a2a.key must name a secret, for example ${PARTNER_A2A_KEY}; never write the key in the file' });
      const t = a.timeout === undefined ? undefined : Number(a.timeout);
      if (t !== undefined && (!Number.isFinite(t) || t < 1 || t > A2A_TIMEOUT_MAX)) diagnostics.push({ level: 'error', message: `a2a.timeout must be seconds between 1 and ${A2A_TIMEOUT_MAX}` });
      tool.a2a = { card: a.card.trim(), ...(typeof a.key === 'string' ? { key: a.key.trim() } : {}), ...(t !== undefined && Number.isFinite(t) ? { timeout: t } : {}) };
    }
    if (!args.length) args.push(...A2A_DEFAULT_ARGS.map((x) => ({ ...x })));
    else if (!args.some((x) => x.name === 'message')) diagnostics.push({ level: 'error', message: 'an a2a tool sends its "message" argument; declare it (or declare no args)' });
  }
  if (diagnostics.some((d) => d.level === 'error')) return { tool: null, diagnostics };
  return { tool, diagnostics };
}

/** Item 6 F2: presets / adjustable / limits from TOOL.md frontmatter, with diagnostics for unknown args and bad patterns. */
function parsePresetFields(data: Record<string, unknown>, args: ToolArg[], tool: ToolFile, diagnostics: Diagnostic[]): void {
  const known = new Set(args.map((a) => a.name));
  const unknownArg = (where: string, a: string) => diagnostics.push({ level: 'error', message: `${where}: "${a}" is not an argument of this tool` });
  if (data.presets !== undefined) {
    const raw = data.presets as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) diagnostics.push({ level: 'error', message: 'presets must be a mapping of name → { arg: value }, for example { story: { size: 1080x1920 } }' });
    else {
      const out: Record<string, Record<string, string>> = {};
      for (const [pn, pv] of Object.entries(raw as Record<string, unknown>)) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(pn)) { diagnostics.push({ level: 'error', message: `preset name "${pn}" must be letters, digits, _ and -` }); continue; }
        if (!pv || typeof pv !== 'object' || Array.isArray(pv)) { diagnostics.push({ level: 'error', message: `preset "${pn}" must be a mapping of arg → value` }); continue; }
        const vals: Record<string, string> = {};
        for (const [an, av] of Object.entries(pv as Record<string, unknown>)) {
          if (!known.has(an)) { unknownArg(`preset "${pn}"`, an); continue; }
          vals[an] = av === null || av === undefined ? '' : typeof av === 'object' ? JSON.stringify(av) : String(av);
        }
        out[pn] = vals;
      }
      if (Object.keys(out).length) tool.presets = out;
    }
  }
  if (data.adjustable !== undefined) {
    const list = strList(data.adjustable);
    if (!list) diagnostics.push({ level: 'error', message: 'adjustable must be a list of argument names, for example [size]' });
    else { for (const a of list) if (!known.has(a)) unknownArg('adjustable', a); const ok = [...new Set(list.filter((a) => known.has(a)))]; if (ok.length) tool.adjustable = ok; }
  }
  if (data.limits !== undefined) {
    const raw = data.limits as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) diagnostics.push({ level: 'error', message: "limits must be a mapping of arg → pattern, for example { size: '^\\d{3,4}x\\d{3,4}$' }" });
    else {
      const out: Record<string, string> = {};
      for (const [an, av] of Object.entries(raw as Record<string, unknown>)) {
        if (!known.has(an)) { unknownArg('limits', an); continue; }
        const src = String(av ?? '');
        try { new RegExp(src); out[an] = src; } catch (e) { diagnostics.push({ level: 'error', message: `limits.${an}: bad pattern (${(e as Error).message})` }); }
      }
      if (Object.keys(out).length) tool.limits = out;
    }
  }
}

/** Item 6 F2: does an adjusted value satisfy the tool's limit for that arg? (No limit = yes.) */
export function withinLimit(t: Pick<ToolFile, 'limits'>, arg: string, value: string): boolean {
  const src = t.limits?.[arg];
  if (!src) return true;
  try { return new RegExp(src).test(value); } catch { return false; }
}

/** Render a tool back to TOOL.md (the console's editor writes through this). */
export function serializeToolFile(t: ToolFile): string {
  const fm: Record<string, unknown> = { name: t.name, description: t.description, kind: t.kind };
  if (t.args.length) fm.args = Object.fromEntries(t.args.map((a) => [a.name, { type: a.type, description: a.description, ...(a.required ? {} : { required: false }) }]));
  if (t.needs?.length) fm.needs = t.needs;
  if (t.kind === 'command' && t.packages && (t.packages.npm.length || t.packages.pip.length)) fm.packages = { ...(t.packages.npm.length ? { npm: t.packages.npm } : {}), ...(t.packages.pip.length ? { pip: t.packages.pip } : {}) };
  if (t.kind === 'command' && t.hosts) fm.hosts = t.hosts;
  if (t.presets && Object.keys(t.presets).length) fm.presets = t.presets;
  if (t.adjustable?.length) fm.adjustable = t.adjustable;
  if (t.limits && Object.keys(t.limits).length) fm.limits = t.limits;
  if (t.maxFileMb) fm.max_file_mb = t.maxFileMb;
  if (t.sequential) fm.sequential = true;
  if (t.kind === 'sql' && t.connection && t.connection !== 'DATA_DATABASE_URL') fm.connection = t.connection;
  if (t.kind === 'a2a' && t.a2a) fm.a2a = { card: t.a2a.card, ...(t.a2a.key ? { key: t.a2a.key } : {}), ...(t.a2a.timeout !== undefined ? { timeout: t.a2a.timeout } : {}) };
  if (t.kind === 'http' && t.http) fm.http = { method: t.http.method, url: t.http.url, ...(t.http.headers ? { headers: t.http.headers } : {}), ...(t.http.body ? { body: t.http.body } : {}), ...(t.http.pick ? { pick: t.http.pick } : {}), ...(t.http.format ? { format: t.http.format } : {}),
    ...(t.http.bodyFile ? { body_file: { file: t.http.bodyFile.file, ...(t.http.bodyFile.as !== 'raw' ? { as: t.http.bodyFile.as } : {}), ...(t.http.bodyFile.field ? { field: t.http.bodyFile.field } : {}), ...(t.http.bodyFile.fields ? { fields: t.http.bodyFile.fields } : {}) } } : {}) };
  const parts = [`---\n${YAML.stringify(fm).trimEnd()}\n---`, ''];
  if (t.kind === 'sql') parts.push('```sql\n' + (t.sql ?? '').trim() + '\n```', '');
  if (t.kind === 'command') parts.push('```sh\n' + (t.command ?? '').trim() + '\n```', '');
  if (t.notes.trim()) parts.push(t.notes.trim(), '');
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

/** JSON schema for the tool's arguments (MCP inputSchema / function parameters). */
export function argsSchema(t: ToolFile): Record<string, unknown> {
  return {
    type: 'object',
    properties: Object.fromEntries(t.args.map((a) => [a.name, { type: a.type, description: a.description }])),
    required: t.args.filter((a) => a.required).map((a) => a.name),
  };
}
