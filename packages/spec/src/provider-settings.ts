// Capability 21, Models and providers: the rules and words every harness shares (the console, the CLI) and the server
// applies, so they cannot drift.
//
//   - providers.yaml edits: set a role (default / builder / embedding) and remove a provider, with comments kept (moved from
//     the console's Models.tsx, unchanged: the server makes these edits now and the bytes are the same);
//   - the removal rule (a provider the default, builder or embedding model points at is not removed) and its words;
//   - which model "test this provider" uses (the console card's first chip);
//   - the vendor of an entry and the "Also available" list, the card's state from the live check;
//   - the settings schema each vendor plug (a shipped registry entry) declares: the fields, their types, which are required,
//     which are secret, defaults. The console's Add a provider form and the CLI are drawn from it and the server checks saves
//     against it. Secret fields are entered only in the browser, never in a terminal.
import YAML from 'yaml';
import { words } from './words.js';

/** The three model roles of providers.yaml, in the console's order. */
export const MODEL_ROLES = ['default', 'builder', 'embedding'] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];
/** Each role's label: the console's picker labels (Settings › Models and providers). */
export const MODEL_ROLE_LABELS: Record<ModelRole, string> = { default: words('models.role.default', 'console'), builder: words('models.role.builder', 'console'), embedding: words('models.role.embedding', 'console') };

/** providers.yaml with `key` (default / builder / embedding) set to `ref`, or removed when ref is empty; comments kept. */
export function setModelRef(yaml: string, key: 'default' | 'builder' | 'embedding', ref: string): string {
  const doc = YAML.parseDocument(yaml || '{}\n');
  if (doc.errors.length) throw new Error(PROVIDERS_YAML_UNPARSED);
  if (ref) doc.set(key, ref); else doc.delete(key);
  return doc.toString();
}
export const PROVIDERS_YAML_UNPARSED = 'providers.yaml does not parse; fix it in the Repository first';

/** providers.yaml without the `id` entry (comments kept); unchanged when it is not there. */
export function removeProviderBlock(yaml: string, id: string): string {
  const doc = YAML.parseDocument(yaml);
  if (doc.errors.length || !doc.hasIn(['providers', id])) return yaml;
  doc.deleteIn(['providers', id]);
  return doc.toString();
}

type Roles = { default?: string | null; builder?: string | null; embedding?: string | null };

/** Which of default / builder / embedding point at a provider. */
export function providerAssignments(id: string, info: Partial<Roles> | undefined): ModelRole[] {
  if (!info) return [];
  const prov = (ref: string | null | undefined) => (ref ? ref.split('/')[0] : undefined);
  return MODEL_ROLES.filter((k) => prov(info[k]) === id);
}
/** Why a provider cannot be removed (the roles that point at it), or null. The console's words. */
export function providerRemovalRefusal(id: string, info: Partial<Roles> | undefined): string | null {
  const roles = providerAssignments(id, info);
  return roles.length ? `${id} is the ${roles.join(' and ')} model. Point ${roles.length === 1 ? 'it' : 'them'} at another provider in providers.yaml first.` : null;
}
/** Remove provider's confirm (the console's window.confirm, the CLI's y/N). */
export const removeProviderQuestion = (id: string) => `Remove ${id}? Agents using ${id}/… models stop working. The key stays where it is.`;
export const providerNotListedText = (id: string) => `${id} is not listed in providers.yaml; remove it in the Repository`;
export const removedProviderText = (id: string) => `Removed ${id}`;
/** A role's note after a save: "Default model is now fake/fake-model", "Embedding model cleared". */
export const modelRoleText = (role: ModelRole, ref: string | null | undefined) => (ref ? `${MODEL_ROLE_LABELS[role]} is now ${ref}` : `${MODEL_ROLE_LABELS[role]} cleared`);

/** S2-58: the default and builder pickers offer no "not set" once a model is chosen (the console), and `aka models set-role
 *  … none` refuses it; the roles route refuses clearing them with these words. Embedding can always be cleared. */
export function roleClearRefusal(role: ModelRole, info: Partial<Roles> | undefined): string | null {
  if (role === 'embedding' || !info?.[role]) return null;
  return `The ${role} model can't be cleared; choose another model.`;
}

/** S2-56: each provider's key variable as providers.yaml names it (`api_key: ${VAR}`), read from the file's text (the
 *  parsed file has the values put in). A provider whose key is not a `${VAR}` is left out. */
export function providerKeyVars(yaml: string): Record<string, string> {
  let data: unknown;
  try { data = YAML.parse(yaml || '') ?? {}; } catch { return {}; }
  const provs = (data as { providers?: unknown }).providers;
  if (!provs || typeof provs !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [id, p] of Object.entries(provs as Record<string, unknown>)) {
    const k = p && typeof p === 'object' ? (p as { api_key?: unknown }).api_key : undefined;
    const m = typeof k === 'string' ? /^\s*\$\{([A-Za-z_][A-Za-z0-9_]*)\}\s*$/.exec(k) : null;
    if (m) out[id] = m[1];
  }
  return out;
}

/** The Builder picker's value: the builder model, else the default (the builder runs on the default when none is set). */
export const effectiveBuilder = (info: Partial<Roles> | undefined): string | null => info?.builder ?? (info?.default ? info.default : null);

/** The model chips of a card: its configured models, the default (or builder) one first, the default marked "· default". */
export function modelChips(p: { id: string; models?: string[] }, info: Partial<Roles>): { l: string; def: boolean }[] {
  const refs = [info.default, info.builder].filter((r): r is string => !!r && r.split('/')[0] === p.id).map((r) => r.slice(p.id.length + 1));
  const models = [...new Set([...refs, ...(p.models ?? [])])];
  const def = info.default && info.default.split('/')[0] === p.id ? info.default.slice(p.id.length + 1) : undefined;
  return models.map((m) => ({ l: m === def ? `${m} · default` : m, def: m === def }));
}
/** The model "Test connection" on a provider tries: the card's first chip (the default's or builder's model on it, else its
 *  first model); undefined when it lists none (the call then tests the default, as before). */
export function testModelOf(p: { id: string; models?: string[] }, info: Partial<Roles>): string | undefined {
  return modelChips(p, info)[0]?.l.replace(/ · default$/, '');
}

/** The variable a card says a provider's key is read from: the registry entry's, else <ID>_API_KEY (the console's rule). */
export function keyEnv(p: { id: string }, registry: Array<{ id: string; api_key_env?: string }> | undefined): string {
  const e = registry?.find((r) => r.id === p.id);
  return e?.api_key_env ?? `${p.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
}

/** The models a role picker offers: every provider with a key, its configured models plus its live model list, sorted. */
export function roleChoices(providers: Array<{ id: string; hasKey?: boolean; models?: string[] }>, live: Record<string, string[]>): string[] {
  return providers.filter((p) => p.hasKey).flatMap((p) => [...new Set([...(p.models ?? []), ...(live[p.id] ?? [])])].sort().map((m) => `${p.id}/${m}`));
}
/** A `<provider>/<model>` reference. */
export const isModelRef = (s: unknown): s is string => typeof s === 'string' && /^[^/\s]+\/\S+$/.test(s);

export type Vendor = 'anthropic' | 'google' | 'openai' | 'azure' | 'bedrock' | 'groq' | 'mistral' | 'ollama' | 'openrouter' | 'together' | 'meta' | 'deepseek' | 'xai' | 'other';
/** The vendor of a provider entry (as the console: by id, then protocol, then host). */
export function vendorFor(p: { id: string; protocol?: string; base_url?: string }): Vendor {
  const id = p.id.toLowerCase();
  const byId: [RegExp, Vendor][] = [[/openrouter/, 'openrouter'], [/azure/, 'azure'], [/bedrock|aws/, 'bedrock'], [/anthropic|claude/, 'anthropic'], [/gemini|google/, 'google'], [/openai|gpt/, 'openai'], [/groq/, 'groq'], [/together/, 'together'], [/ollama/, 'ollama'], [/mistral/, 'mistral'], [/llama|meta/, 'meta'], [/deepseek/, 'deepseek'], [/xai|grok/, 'xai']];
  for (const [re, v] of byId) if (re.test(id)) return v;
  if (p.protocol === 'anthropic-messages') return 'anthropic';
  if (p.protocol === 'bedrock-converse') return 'bedrock';
  if (p.protocol === 'gemini') return 'google';
  const host = p.base_url ?? '';
  for (const [re, v] of [[/anthropic\.com/, 'anthropic'], [/googleapis\.com/, 'google'], [/openai\.com/, 'openai'], [/groq\.com/, 'groq'], [/together\.xyz|together\.ai/, 'together'], [/mistral\.ai/, 'mistral'], [/openrouter\.ai/, 'openrouter'], [/azure\.com/, 'azure']] as [RegExp, Vendor][]) if (re.test(host)) return v;
  return 'other';
}
/** The design's name per vendor ('' for other: the entry's own name or id is shown). */
export const VENDOR_NAMES: Record<Vendor, string> = {
  anthropic: 'Anthropic', google: 'Google Gemini', openai: 'OpenAI', azure: 'Azure OpenAI', bedrock: 'Amazon Bedrock', groq: 'Groq', mistral: 'Mistral', ollama: 'Ollama (local)',
  openrouter: 'OpenRouter', together: 'Together AI', meta: 'Meta Llama', deepseek: 'DeepSeek', xai: 'xAI', other: '',
};
/** "Also available": registry entries whose vendor and id are not among the configured providers, as the console's card. */
export function alsoAvailable<E extends { id: string; name: string; protocol?: string; base_url?: string }>(registry: E[], providers: Array<{ id: string; protocol?: string; base_url?: string }>): E[] {
  const configured = new Set(providers.map((p) => vendorFor(p)));
  return registry.filter((r) => !configured.has(vendorFor(r)) && !providers.some((p) => p.id === r.id));
}
/** A registry entry's label as the "Also available" chip shows it. */
export const vendorLabel = (r: { id: string; name: string; protocol?: string; base_url?: string }) => VENDOR_NAMES[vendorFor(r)] || r.name;

export type CardState = 'connected' | 'checking' | 'unreachable' | 'rejected' | 'no-key';
export type LiveCheck = { loading: boolean; ok?: boolean; error?: string; rejected?: boolean };
/** A provider error that means the key was refused (401 / 403), not that the provider could not be reached. */
export function keyRejected(c: { error?: string; rejected?: boolean } | undefined): boolean {
  if (!c?.error) return false;
  return !!c.rejected || /\b(HTTP )?40[13]\b|unauthori[sz]ed|forbidden|invalid (x-)?api[ _-]?key/i.test(c.error);
}
/** Card state from the key flag and the live model-list check. */
export function cardState(hasKey: boolean, c: LiveCheck | undefined): CardState {
  if (!hasKey) return 'no-key';
  if (!c || c.loading) return 'checking';
  if (!c.error) return 'connected';
  return keyRejected(c) ? 'rejected' : 'unreachable';
}
/** The card's state words. */
export const CARD_STATE_WORDS: Record<CardState, string> = { connected: words('models.state.connected', 'cli'), checking: words('models.state.checking', 'cli'), unreachable: words('models.state.unreachable', 'cli'), rejected: words('models.state.rejected', 'cli'), 'no-key': words('models.state.no-key', 'cli') };

// ---- the settings schema of a vendor plug ----------------------------------------------------------------------------

/** One setting a vendor plug needs (the same shape as capability 1's config fields, plus what a form needs). */
export interface ProviderSettingField {
  key: string;
  label: string;
  type: 'text' | 'url' | 'secret';
  required?: boolean;
  /** Entered only in the browser, kept in the organization's secrets (never in providers.yaml, never in a terminal). */
  secret?: boolean;
  default?: string;
  /** A secret's variable name (where it is kept). */
  env?: string;
  placeholder?: string;
  /** Asked by the Add a provider form (and so by the CLI). A field the form does not ask is an optional override the save
   *  route accepts (its default comes from the entry). */
  form: boolean;
}
/** What adding one vendor takes: its fields, the form's note, and whether the form can add it (Bedrock: credentials only
 *  through the secrets, then providers.yaml). */
export interface ProviderSettingsSchema {
  id: string;
  name: string;
  protocol: string;
  /** The first line of the entry's note (shown under the picker). */
  note: string;
  fields: ProviderSettingField[];
  /** Shown in place of the fields when the form cannot add this vendor. */
  notice?: string;
  addable: boolean;
}
export const BEDROCK_NOTICE = 'Credentials: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in your secrets, then add the entry to providers.yaml.';

/** A vendor plug's settings schema, from its shipped registry entry. */
export function providerSettingsSchema(e: { id: string; name: string; protocol: string; base_url?: string; api_key_env?: string; region?: string; note?: string }): ProviderSettingsSchema {
  // the whole note, on one line (not only its first line): the console's Add a provider and `aka models registry` show all of it
  const note = (e.note ?? '').replace(/\s+/g, ' ').trim();
  const base: ProviderSettingField = { key: 'base_url', label: 'Base URL', type: 'url', required: false, ...(e.base_url ? { default: e.base_url } : {}), form: false };
  const region: ProviderSettingField[] = e.region !== undefined || e.protocol === 'bedrock-converse' ? [{ key: 'region', label: 'Region', type: 'text', required: false, ...(e.region ? { default: e.region } : {}), form: false }] : [];
  if (e.protocol === 'bedrock-converse') return { id: e.id, name: e.name, protocol: e.protocol, note, fields: [base, ...region], notice: BEDROCK_NOTICE, addable: false };
  const key: ProviderSettingField = { key: 'key', label: 'API key', type: 'secret', required: true, secret: true, ...(e.api_key_env ? { env: e.api_key_env } : {}), placeholder: e.api_key_env ? `Goes to your secrets as ${e.api_key_env}` : 'API key', form: true };
  return { id: e.id, name: e.name, protocol: e.protocol, note, fields: [key, base, ...region], addable: true };
}

export const KEY_NEEDED = 'body needs { key }';
export const KEY_HAS_SPACES = 'a key has no spaces or line breaks';
/** Problems with a save's values against a schema (empty: fine). `secrets: false` leaves the secret fields out (a terminal
 *  never takes one). The first problem is the save's refusal; the words for the key are today's. */
export function settingsProblems(schema: Pick<ProviderSettingsSchema, 'fields'>, values: Record<string, unknown>, o: { secrets?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const f of schema.fields) {
    if (f.secret && o.secrets === false) continue;
    const v = values[f.key];
    if (v === undefined || v === null || v === '') {
      if (f.required) out.push(f.secret ? KEY_NEEDED : `${f.label} is needed`);
      continue;
    }
    if (typeof v !== 'string') { out.push(`${f.label} must be text`); continue; }
    const t = v.trim();
    if (f.required && !t) { out.push(f.secret ? KEY_NEEDED : `${f.label} is needed`); continue; }
    if (f.secret && /\s/.test(t)) { out.push(KEY_HAS_SPACES); continue; }
    if (f.type === 'url' && t && !/^https?:\/\/\S+$/i.test(t)) out.push(`${f.label} must be an http(s) address`);
  }
  return out;
}
