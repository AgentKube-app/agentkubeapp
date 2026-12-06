// The Platform API reference (docs/reference/platform-api.md), written from openapi.yaml: every path and method, its
// summary and description, parameters, request body and responses, grouped by tag (or, with no tags, by path). The docs
// are never edited by hand, so they can't drift from the contract; a test fails when the file is out of date
// (AKA_WRITE_REFERENCE=1 rewrites it).
import { readFileSync } from 'node:fs';
import { OPENAPI_PATH } from './index.js';

// ---- a small YAML reader -------------------------------------------------------------------------------------------
// The contract is block-style YAML (maps, lists, quoted and plain scalars, block scalars). This package has no
// dependencies, so it reads that subset itself; the test checks every operation in the file is found.

type Yaml = string | number | boolean | null | Yaml[] | { [k: string]: Yaml };
interface Line { indent: number; text: string }

/** Strips a ` #` comment that is not inside quotes. */
function uncomment(s: string): string {
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === q) q = null; else if (ch === '\\' && q === '"') i++; continue; }
    if (ch === '"' || ch === "'") q = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

/** Where `key: value` splits (the first `: ` or a trailing `:` outside quotes), or -1. */
function colonAt(s: string): number {
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === q) q = null; else if (ch === '\\' && q === '"') i++; continue; }
    if ((ch === '"' || ch === "'") && i === 0) q = ch;
    else if (ch === ':' && (i === s.length - 1 || s[i + 1] === ' ')) return i;
  }
  return -1;
}

function scalar(raw: string): Yaml {
  const s = raw.trim();
  if (s.startsWith('"')) { try { return JSON.parse(s) as string; } catch { return s.slice(1, -1); } }
  if (s.startsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (s === '[]') return [];
  if (s === '{}') return {};
  if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1).split(',').map((x) => scalar(x));
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~' || s === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

export function parseYaml(text: string): Yaml {
  const raw = text.split(/\r?\n/);
  const lines: Line[] = [];
  const blockText: Array<string | undefined> = []; // the raw line, kept for block scalars
  for (const l of raw) {
    if (!l.trim() || l.trim().startsWith('#')) { lines.push({ indent: -1, text: '' }); blockText.push(l); continue; }
    lines.push({ indent: l.length - l.trimStart().length, text: uncomment(l.trim()) });
    blockText.push(l);
  }
  let i = 0;
  const skip = () => { while (i < lines.length && lines[i].indent < 0) i++; };

  const value = (rest: string, indent: number): Yaml => {
    const v = rest.trim();
    if (/^[|>][-+]?$/.test(v)) {
      const out: string[] = [];
      let base = -1;
      while (i < lines.length && (lines[i].indent < 0 || lines[i].indent > indent)) {
        const l = blockText[i] ?? '';
        if (lines[i].indent >= 0 && base < 0) base = lines[i].indent;
        out.push(lines[i].indent < 0 ? '' : l.slice(base));
        i++;
      }
      while (out.length && !out[out.length - 1]) out.pop();
      return v.startsWith('|') ? out.join('\n') : out.join(' ').replace(/ {2,}/g, ' ');
    }
    if (v) return scalar(v);
    skip();
    if (i >= lines.length) return null;
    const next = lines[i];
    if (next.indent > indent || (next.indent === indent && next.text.startsWith('-'))) return node(next.indent);
    return null;
  };

  const node = (indent: number): Yaml => {
    skip();
    return lines[i].text.startsWith('- ') || lines[i].text === '-' ? list(indent) : map(indent);
  };

  const list = (indent: number): Yaml[] => {
    const out: Yaml[] = [];
    for (skip(); i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith('- ') || lines[i].text === '-'); skip()) {
      const rest = lines[i].text.slice(1).trimStart();
      if (!rest) { i++; out.push(value('', indent)); continue; }
      if (colonAt(rest) > 0) {
        // "- key: value": a map whose first entry sits on the dash's line
        const at = indent + (lines[i].text.length - rest.length);
        lines[i] = { indent: at, text: rest };
        out.push(map(at));
      } else { i++; out.push(scalar(rest)); }
    }
    return out;
  };

  const map = (indent: number): { [k: string]: Yaml } => {
    const out: { [k: string]: Yaml } = {};
    for (skip(); i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith('- '); skip()) {
      const t = lines[i].text;
      const c = colonAt(t);
      if (c < 0) throw new Error(`openapi.yaml line ${i + 1}: expected "key: value", got "${t}"`);
      const key = String(scalar(t.slice(0, c)));
      i++;
      out[key] = value(t.slice(c + 1), indent);
    }
    return out;
  };

  skip();
  return i < lines.length ? node(lines[i].indent) : null;
}

// ---- the contract, as the reference reads it ------------------------------------------------------------------------

type Obj = { [k: string]: Yaml };
const obj = (v: Yaml | undefined): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v: Yaml | undefined): Yaml[] => (Array.isArray(v) ? v : []);
const str = (v: Yaml | undefined): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

export const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'] as const;

export interface Operation { method: string; path: string; op: Obj; pathItem: Obj }

/** Every operation of the contract, in file order. */
export function operations(doc: Yaml): Operation[] {
  const out: Operation[] = [];
  for (const [path, item] of Object.entries(obj(obj(doc).paths))) {
    for (const m of METHODS) if (obj(item)[m] !== undefined) out.push({ method: m.toUpperCase(), path, op: obj(obj(item)[m]), pathItem: obj(item) });
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const humanize = (s: string) => { const t = s.replace(/[-_]+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

/** The group of an operation: its first tag, else its path (/v1/orgs/{id}/<thing>: "Organization <thing>"). */
function groupOf(o: Operation): string {
  const tag = str(arr(o.op.tags)[0]);
  if (tag) return tag;
  const segs = o.path.split('/').filter(Boolean);
  const rest = segs[0] === 'v1' ? segs.slice(1) : segs;
  if (rest[0] === 'orgs' && rest.length > 2) return `Organization ${humanize(rest[2]).toLowerCase()}`;
  if (rest[0] === 'orgs') return 'Organizations';
  return humanize(rest[0] ?? 'Other');
}

/** A schema in a few words: its component name, or its type with its key fields. */
function schemaText(s: Yaml | undefined, doc: Yaml): string {
  const o = obj(s);
  const ref = str(o.$ref);
  if (ref) { const name = ref.split('/').pop() ?? ref; return obj(obj(obj(doc).components).schemas)[name] !== undefined ? `[\`${name}\`](#schema-${slug(name)})` : `\`${name}\``; }
  for (const k of ['oneOf', 'anyOf', 'allOf'] as const) if (o[k]) return arr(o[k]).map((x) => schemaText(x, doc)).join(k === 'allOf' ? ' and ' : ' or ');
  const type = Array.isArray(o.type) ? arr(o.type).map(str).join(' | ') : str(o.type);
  if (type === 'array') return `array of ${schemaText(o.items, doc)}`;
  const props = Object.keys(obj(o.properties));
  if (props.length) {
    const req = new Set(arr(o.required).map(str));
    return `object: ${props.map((p) => `\`${p}\`${req.has(p) ? '' : '?'}`).join(', ')}`;
  }
  if (Array.isArray(o.enum)) return `${type || 'value'}: ${arr(o.enum).map((e) => `\`${str(e) || JSON.stringify(e)}\``).join(', ')}`;
  return type ? `${type}${o.format ? ` (${str(o.format)})` : ''}` : 'any';
}

/** A request body or response: its content types and schemas, or empty when it names none. */
function contentText(c: Yaml | undefined, doc: Yaml): string {
  const types = Object.entries(obj(c));
  return types.map(([t, v]) => `${schemaText(obj(v).schema, doc)} (\`${t}\`)`).join('; ');
}

/** A parameter, following a $ref into components.parameters. */
function param(p: Yaml, doc: Yaml): Obj {
  const ref = str(obj(p).$ref);
  return ref ? obj(obj(obj(obj(doc).components).parameters)[ref.split('/').pop() ?? '']) : obj(p);
}

/** A security scheme in a few words: "bearer token", "`X-Name` header". */
function schemeText(s: Obj): string {
  if (str(s.type) === 'http') return `${str(s.scheme) === 'bearer' ? 'bearer token' : `HTTP ${str(s.scheme)}`} in \`Authorization\``;
  if (str(s.type) === 'apiKey') return `\`${str(s.name)}\` ${str(s.in) || 'header'}`;
  return str(s.type) || 'scheme';
}

/** What an operation's security asks for: "no token needed", or its alternatives ("`session` or `licence`"). Empty when
 *  the contract sets none. */
function securityText(s: Yaml | undefined): string {
  if (s === undefined || s === null) return '';
  const alts = arr(s).map((r) => Object.keys(obj(r)).map((k) => `[\`${k}\`](#auth-${slug(k)})`).join(' and '));
  if (!alts.length || alts.some((a) => !a)) return alts.filter(Boolean).length ? `Auth: ${alts.filter(Boolean).join(' or ')}, or none` : 'no token needed';
  return `Auth: ${alts.join(' or ')}`;
}

function entry(o: Operation, doc: Yaml): string {
  const { op } = o;
  const out: string[] = [`### \`${o.method} ${o.path}\``, ''];
  const summary = str(op.summary);
  const description = str(op.description);
  if (summary) out.push(`${summary}${/[.!?]$/.test(summary) ? '' : '.'}`, '');
  if (description && description !== summary) out.push(description, '');
  if (!summary && !description) out.push('*No description in the contract yet.*', '');
  if (op.deprecated === true) out.push('**Deprecated.**', '');
  const meta = [str(op.operationId) && `Operation id: \`${str(op.operationId)}\``];
  meta.push(securityText(op.security === undefined ? obj(doc).security : op.security));
  out.push(`${meta.filter(Boolean).join(' · ')}`.trim(), '');
  const params = [...arr(o.pathItem.parameters), ...arr(op.parameters)].map((p) => param(p, doc));
  if (params.length) {
    out.push('| Parameter | In | Type | Required | Description |', '|---|---|---|---|---|');
    for (const p of params) out.push(`| \`${str(p.name)}\` | ${str(p.in)} | ${cell(schemaText(p.schema, doc))} | ${p.required === true ? 'yes' : 'no'} | ${cell(str(p.description))} |`);
    out.push('');
  }
  const body = obj(op.requestBody);
  if (op.requestBody !== undefined) {
    const what = contentText(body.content, doc);
    out.push(`**Request body**${body.required === true ? ' (required)' : ''}: ${what || 'any'}.${str(body.description) ? ` ${str(body.description)}` : ''}`, '');
  }
  const responses = Object.entries(obj(op.responses));
  if (responses.length) {
    out.push('| Response | Description | Body |', '|---|---|---|');
    for (const [code, r] of responses) out.push(`| ${code} | ${cell(str(obj(r).description))} | ${cell(contentText(obj(r).content, doc)) || '-'} |`);
    out.push('');
  }
  return out.join('\n');
}

function schemaEntry(name: string, s: Yaml, doc: Yaml): string {
  const o = obj(s);
  const out = [`### ${name}`, '', `<a id="schema-${slug(name)}"></a>`, ''];
  if (str(o.description)) out.push(str(o.description), '');
  const props = Object.entries(obj(o.properties));
  if (props.length) {
    const req = new Set(arr(o.required).map(str));
    out.push('| Field | Type | Required | Description |', '|---|---|---|---|');
    for (const [p, v] of props) out.push(`| \`${p}\` | ${cell(schemaText(v, doc))} | ${req.has(p) ? 'yes' : 'no'} | ${cell(str(obj(v).description))} |`);
    out.push('');
  } else out.push(`${schemaText(s, doc)}.`, '');
  return out.join('\n');
}

/** The whole of docs/reference/platform-api.md. */
export function platformApiReference(yamlText: string = readFileSync(OPENAPI_PATH, 'utf8')): string {
  const doc = parseYaml(yamlText);
  const info = obj(obj(doc).info);
  const ops = operations(doc);
  // groups in the order of the top-level tags list, then any tag it does not name, in file order
  const tagInfo = new Map(arr(obj(doc).tags).map((t) => [str(obj(t).name), str(obj(t).description)] as const).filter(([n]) => n));
  const groups = new Map<string, Operation[]>([...tagInfo.keys()].map((t) => [t, []]));
  for (const o of ops) { const g = groupOf(o); groups.set(g, [...(groups.get(g) ?? []), o]); }
  for (const [g, list] of groups) if (!list.length) groups.delete(g);
  const servers = arr(obj(doc).servers).map((s) => str(obj(s).url)).filter(Boolean);
  const schemes = Object.entries(obj(obj(obj(doc).components).securitySchemes));
  const schemas = Object.entries(obj(obj(obj(doc).components).schemas));
  const toc = [...(schemes.length ? ['Authentication'] : []), ...groups.keys(), ...(schemas.length ? ['Schemas'] : [])];
  return [
    '# Platform API reference',
    '',
    '<!-- Generated from packages/api/openapi.yaml. Do not edit by hand: change the contract, then run',
    '     AKA_WRITE_REFERENCE=1 npx vitest run test/reference.test.ts in packages/api. A test fails when this file is out',
    '     of date. -->',
    '',
    `${str(info.title) || 'The Platform API'}, version ${str(info.version)}. ${str(info.description)}`.trim(),
    '',
    `- Base URL: ${servers.map((s) => `\`${s}\``).join(', ') || 'not set'}.`,
    '- The contract: [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml) (OpenAPI ' + (str(obj(doc).openapi) || '3') + ', package',
    '  `@agentkubeapp/api`). Load it into any OpenAPI tool to generate a client.',
    '- The console, the `aka` CLI and the SDK use AgentKubeApp\'s own `/api/*` routes instead: see [API overview](api.md)',
    '  and [SDK](sdk.md).',
    '',
    `${ops.length} operations.`,
    '',
    '**On this page**',
    '',
    ...toc.map((g) => `- [${g}](#${slug(g)})`),
    '- [Related](#related)',
    '',
    ...(schemes.length ? ['## Authentication', '', ...schemes.map(([n, s]) => `- <a id="auth-${slug(n)}"></a>**\`${n}\`** (${schemeText(obj(s))}): ${str(obj(s).description)}`.trimEnd()), ''] : []),
    ...[...groups].flatMap(([g, list]) => [`## ${g}`, '', ...(tagInfo.get(g) ? [tagInfo.get(g)!, ''] : []), ...list.map((o) => entry(o, doc))]),
    ...(schemas.length ? ['## Schemas', '', ...schemas.map(([n, s]) => schemaEntry(n, s, doc))] : []),
    '## Related',
    '',
    '- [API overview](api.md)',
    '- [SDK](sdk.md)',
    '- [Self-hosted and air-gapped](../guides/self-hosted.md)',
    '',
  ].join('\n');
}
