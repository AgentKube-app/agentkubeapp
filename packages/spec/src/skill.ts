import YAML from 'yaml';
import { splitFrontmatter } from './parse.js';
import type { Diagnostic, ProvidersFile, SkillFile } from './types.js';

export function parseSkill(src: string, dir: string): { skill: SkillFile | null; diagnostics: Diagnostic[] } {
  const { fm, body } = splitFrontmatter(src);
  if (fm === null) return { skill: null, diagnostics: [{ level: 'error', message: 'SKILL.md needs frontmatter with name and description', line: 1 }] };
  let data: Record<string, unknown>;
  try { data = (YAML.parse(fm) ?? {}) as Record<string, unknown>; } catch (e) { return { skill: null, diagnostics: [{ level: 'error', message: `SKILL.md frontmatter: ${(e as Error).message}`, line: 2 }] }; }
  const name = typeof data.name === 'string' ? data.name : '';
  const description = typeof data.description === 'string' ? data.description : '';
  const diagnostics: Diagnostic[] = [];
  if (!name) diagnostics.push({ level: 'error', message: 'SKILL.md needs "name"', line: 2 });
  if (!description) diagnostics.push({ level: 'error', message: 'SKILL.md needs "description"', line: 2 });
  if (diagnostics.length) return { skill: null, diagnostics };
  const needs = Array.isArray(data.needs) ? data.needs.filter((x): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(x)) : typeof data.needs === 'string' ? data.needs.split(',').map((x) => x.trim()).filter(Boolean) : [];
  return { skill: { name, description, body: body.trim(), dir, ...(needs.length ? { needs } : {}) }, diagnostics };
}

export function parseProviders(src: string, env: Record<string, string | undefined> = process.env): { providers: ProvidersFile | null; diagnostics: Diagnostic[] } {
  let data: unknown;
  try { data = YAML.parse(src) ?? {}; } catch (e) { return { providers: null, diagnostics: [{ level: 'error', message: `providers.yaml: ${(e as Error).message}` }] }; }
  const d = data as Record<string, unknown>;
  const diagnostics: Diagnostic[] = [];
  const provs = (d.providers ?? {}) as Record<string, Record<string, unknown>>;
  const out: ProvidersFile = { default: typeof d.default === 'string' ? d.default : undefined, builder: typeof d.builder === 'string' ? d.builder : undefined, embedding: typeof d.embedding === 'string' ? d.embedding : undefined, providers: {} };
  const missing = new Set<string>();
  const sub = (v: unknown): unknown => typeof v === 'string' ? v.replace(/\$\{([A-Z0-9_]+)\}/gi, (_, k) => { const val = env[k]; if (val === undefined || val === '') missing.add(k); return val ?? ''; }) : v;
  for (const [id, p] of Object.entries(provs)) {
    if (!p || typeof p !== 'object') { diagnostics.push({ level: 'error', message: `provider ${id} must be a mapping` }); continue; }
    const protocol = (p.protocol as string | undefined) ?? 'openai-chat';
    // anthropic-messages and bedrock-converse derive their endpoint (fixed host / region), so base_url is optional there.
    if (!p.base_url && protocol !== 'anthropic-messages' && protocol !== 'bedrock-converse') diagnostics.push({ level: 'error', message: `provider ${id} needs base_url` });
    const headers: Record<string, string> = {};
    for (const [hk, hv] of Object.entries((p.headers ?? {}) as Record<string, unknown>)) headers[hk] = String(sub(hv));
    out.providers[id] = {
      protocol: protocol as never,
      base_url: String(sub(p.base_url ?? '')),
      api_key: p.api_key !== undefined ? String(sub(p.api_key)) : undefined,
      auth: p.auth as never,
      headers,
      capabilities: p.capabilities as never,
      models: Array.isArray(p.models) ? (p.models as string[]) : undefined,
      region: p.region !== undefined ? String(sub(p.region)) : undefined,
      note: typeof p.note === 'string' ? p.note : undefined,
      aws: p.aws && typeof p.aws === 'object' ? Object.fromEntries(Object.entries(p.aws as Record<string, unknown>).map(([k, v]) => [k, String(sub(v))])) : undefined,
      embedding_model: typeof p.embedding_model === 'string' ? p.embedding_model : undefined,
      embedding_dimensions: typeof p.embedding_dimensions === 'number' ? p.embedding_dimensions : undefined,
    };
  }
  if (d.email !== undefined) {
    const e = d.email;
    if (!e || typeof e !== 'object' || Array.isArray(e)) diagnostics.push({ level: 'error', message: 'providers.yaml: email must be a mapping (host, port, user, password, from)' });
    else {
      const em = e as Record<string, unknown>;
      const host = String(sub(em.host ?? '')).trim();
      const from = String(sub(em.from ?? '')).trim();
      const portRaw = typeof em.port === 'number' ? em.port : Number(sub(em.port ?? 587));
      if (!host) diagnostics.push({ level: 'error', message: 'providers.yaml: email.host is required' });
      if (!from) diagnostics.push({ level: 'error', message: 'providers.yaml: email.from is required' });
      if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) diagnostics.push({ level: 'error', message: 'providers.yaml: email.port must be a port number' });
      if (host && from) {
        out.email = {
          host, from, port: Number.isInteger(portRaw) ? portRaw : 587,
          user: em.user !== undefined ? String(sub(em.user)) : undefined,
          password: em.password !== undefined ? String(sub(em.password)) : undefined,
        };
      }
    }
  }
  if (d.search !== undefined) {
    const sc = d.search;
    if (!sc || typeof sc !== 'object' || Array.isArray(sc)) diagnostics.push({ level: 'error', message: 'providers.yaml: search must be a mapping (provider, api_key)' });
    else {
      const sm = sc as Record<string, unknown>;
      const provider = String(sm.provider ?? '').trim().toLowerCase();
      const apiKey = String(sub(sm.api_key ?? '')).trim();
      if (provider !== 'brave' && provider !== 'serpapi') diagnostics.push({ level: 'error', message: 'providers.yaml: search.provider must be brave or serpapi' });
      if (!apiKey) diagnostics.push({ level: 'error', message: 'providers.yaml: search.api_key is required' });
      if ((provider === 'brave' || provider === 'serpapi') && apiKey) out.search = { provider, api_key: apiKey };
    }
  }
  for (const k of missing) diagnostics.push({ level: 'warning', message: 'providers.yaml references ${' + k + '} but it is not set in the environment' });
  return { providers: out, diagnostics };
}

export function resolveModel(ref: string | undefined, providers: ProvidersFile): { provider: string; model: string } | null {
  const r = !ref || ref === 'default' ? providers.default : ref === 'builder' ? (providers.builder ?? providers.default) : ref === 'embedding' ? (providers.embedding ?? providers.default) : ref;
  if (!r) return null;
  const slash = r.indexOf('/');
  if (slash === -1) return null;
  const provider = r.slice(0, slash);
  if (!providers.providers[provider]) return null;
  return { provider, model: r.slice(slash + 1) };
}
