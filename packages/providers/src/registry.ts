// Build adapters from a ProvidersFile and resolve `<provider>/<model>` references.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseProviders, resolveModel, type Diagnostic, type ProviderConfig, type ProvidersFile } from '@agentkubeapp/spec';
import { readdir, readFile as readFileP } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { AnthropicAdapter } from './anthropic.js';
import { BedrockAdapter, type BedrockAdapterOptions } from './bedrock.js';
import { GeminiAdapter } from './gemini.js';
import { OpenAIChatAdapter, type OpenAIChatAdapterOptions } from './openai-chat.js';
import { ProviderError, type ProviderAdapter } from './types.js';

export type CreateAdapterOptions = OpenAIChatAdapterOptions & Pick<BedrockAdapterOptions, 'env' | 'now'>;

export function createAdapter(id: string, config: ProviderConfig, opts: CreateAdapterOptions = {}): ProviderAdapter {
  switch (config.protocol) {
    case 'openai-chat':
      return new OpenAIChatAdapter(id, config, opts);
    case 'gemini':
      return new GeminiAdapter(id, config, opts);
    case 'anthropic-messages':
      return new AnthropicAdapter(id, config, opts);
    case 'bedrock-converse':
      return new BedrockAdapter(id, config, opts);
    default:
      throw new ProviderError('invalid_request', `provider ${id}: unknown protocol "${String((config as { protocol?: unknown }).protocol)}"`);
  }
}

export interface ProviderRegistry {
  file: ProvidersFile;
  adapters: Map<string, ProviderAdapter>;
  /** Non-fatal problems: parse warnings and providers skipped because their protocol is not implemented. */
  diagnostics: Diagnostic[];
  /** The fetch the adapters were made with; absent: the usual one. */
  fetch?: typeof fetch;
  /** Resolve `<provider>/<model>` (or 'default' / undefined) to an adapter + bare model id. */
  resolve(ref?: string): { adapter: ProviderAdapter; model: string; capabilities?: ProviderConfig['capabilities'] } | null;
}

export interface LoadProvidersOptions extends CreateAdapterOptions {
  env?: Record<string, string | undefined>;
  fileName?: string; // default providers.yaml
}

/** Build a registry from an already-parsed ProvidersFile. */
export function buildRegistry(file: ProvidersFile, opts: CreateAdapterOptions = {}, diagnostics: Diagnostic[] = []): ProviderRegistry {
  const adapters = new Map<string, ProviderAdapter>();
  for (const [id, cfg] of Object.entries(file.providers)) {
    try {
      adapters.set(id, createAdapter(id, cfg, opts));
    } catch (err) {
      diagnostics.push({ level: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }
  return {
    file,
    adapters,
    diagnostics,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    resolve(ref?: string) {
      const r = resolveModel(ref, file);
      if (!r) return null;
      const adapter = adapters.get(r.provider);
      if (!adapter) return null;
      // Adapter-declared capabilities (e.g. Anthropic has no json_schema mode) under the user's providers.yaml overrides.
      const declared = (adapter as { capabilities?: ProviderConfig['capabilities'] }).capabilities;
      const configured = file.providers[r.provider]?.capabilities;
      const capabilities = declared || configured ? { ...(declared ?? {}), ...(configured ?? {}) } : undefined;
      return capabilities ? { adapter, model: r.model, capabilities } : { adapter, model: r.model };
    },
  };
}

/** Read `<folder>/providers.yaml`, substitute ${ENV} vars, and build adapters for every provider. */
export async function loadProviders(folderPath: string, opts: LoadProvidersOptions = {}): Promise<ProviderRegistry> {
  const { env = process.env, fileName = 'providers.yaml', ...adapterOpts } = opts;
  const path = join(folderPath, fileName);
  let src: string;
  try {
    src = await readFile(path, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new ProviderError(code === 'ENOENT' ? 'not_found' : 'unknown', `cannot read ${path}: ${(err as Error).message}`);
  }
  const { providers, diagnostics } = parseProviders(src, env);
  if (!providers) throw new ProviderError('invalid_request', diagnostics.map((d) => d.message).join('; ') || `invalid ${path}`);
  const errors = diagnostics.filter((d) => d.level === 'error');
  if (errors.length) throw new ProviderError('invalid_request', `${path}: ${errors.map((d) => d.message).join('; ')}`);
  return buildRegistry(providers, adapterOpts, [...diagnostics]);
}

// ---- shipped registry (src/providers/registry/*.yaml): defaults and documentation for the Models page picker ----

export interface RegistryEntry {
  id: string;
  name: string;
  protocol: ProviderConfig['protocol'];
  base_url: string;
  /** Environment variable the shipped example reads the key from (`${VAR}`), empty for providers without a key. */
  api_key_env?: string;
  auth?: ProviderConfig['auth'];
  headers?: Record<string, string>;
  capabilities?: ProviderConfig['capabilities'];
  region?: string;
  models?: string[];
  note?: string;
  /** Example providers.yaml snippet, built from the fields above. */
  yaml: string;
}

const REGISTRY_DIR = join(dirname(fileURLToPath(import.meta.url)), 'registry');
let registryCache: RegistryEntry[] | undefined;

/** Read the shipped registry entries (cached after the first call). */
export async function loadShippedRegistry(dir = REGISTRY_DIR): Promise<RegistryEntry[]> {
  if (dir === REGISTRY_DIR && registryCache) return registryCache;
  const out: RegistryEntry[] = [];
  let files: string[] = [];
  try { files = (await readdir(dir)).filter((f) => f.endsWith('.yaml')).sort(); } catch { return out; }
  for (const f of files) {
    const raw = YAML.parse(await readFileP(join(dir, f), 'utf8')) as Record<string, unknown>;
    const id = f.replace(/\.yaml$/, '');
    const entry: RegistryEntry = {
      id,
      name: typeof raw.name === 'string' ? raw.name : id,
      protocol: (raw.protocol as ProviderConfig['protocol']) ?? 'openai-chat',
      base_url: typeof raw.base_url === 'string' ? raw.base_url : '',
      api_key_env: typeof raw.api_key_env === 'string' ? raw.api_key_env : undefined,
      auth: raw.auth as ProviderConfig['auth'],
      headers: raw.headers as Record<string, string> | undefined,
      capabilities: raw.capabilities as ProviderConfig['capabilities'],
      region: typeof raw.region === 'string' ? raw.region : undefined,
      models: Array.isArray(raw.models) ? (raw.models as string[]) : undefined,
      note: typeof raw.note === 'string' ? raw.note.trim() : undefined,
      yaml: '',
    };
    entry.yaml = registryEntryYaml(entry);
    out.push(entry);
  }
  if (dir === REGISTRY_DIR) registryCache = out;
  return out;
}

/** A providers.yaml snippet for one entry: `providers:\n  <id>:\n    protocol: ...`. */
export function registryEntryYaml(e: RegistryEntry): string {
  const p: Record<string, unknown> = { protocol: e.protocol };
  if (e.base_url) p.base_url = e.base_url;
  if (e.region) p.region = e.region;
  if (e.api_key_env) p.api_key = '${' + e.api_key_env + '}';
  if (e.auth) p.auth = e.auth;
  if (e.headers) p.headers = e.headers;
  if (e.capabilities) p.capabilities = e.capabilities;
  if (e.models) p.models = e.models;
  return YAML.stringify({ providers: { [e.id]: p } });
}
