// Models and providers (api-operations.md §11). Keys are set in the browser, never through the CLI.
import type { Client } from './client.js';
export {
  MODEL_ROLES, MODEL_ROLE_LABELS, CARD_STATE_WORDS, removeProviderQuestion, providerRemovalRefusal, effectiveBuilder, roleChoices, isModelRef, cardState, keyRejected,
  vendorLabel, settingsProblems, modelChips, keyEnv, roleClearRefusal, type ModelRole, type CardState, type ProviderSettingsSchema, type ProviderSettingField,
} from '@agentkubeapp/spec';

export interface ProviderInfo { id: string; hasKey?: boolean; models?: string[]; protocol?: string; [k: string]: unknown }
export interface ProvidersInfo { default?: string | null; builder?: string | null; embedding?: string | null; providers?: ProviderInfo[] }
export interface ProviderTest { ok: boolean; latencyMs?: number; reply?: string; error?: string; provider?: string; model?: string | null }
/** Whether this person may use a control, with the console's faded title. */
export interface ModelsAllowed { allowed: boolean; title: string }
/** Capability 21: GET /api/providers?view=1, the screen as the console draws it. */
export interface ProvidersView extends ProvidersInfo {
  effective?: { builder: string | null };
  also?: Array<{ id: string; name: string }>;
  /** Each card's key variable ("key ${ ENV } · set"). */
  keyVars?: Record<string, string>;
  can?: { setDefault: ModelsAllowed; setBuilder: ModelsAllowed; setEmbedding: ModelsAllowed; test: ModelsAllowed; remove: ModelsAllowed; addWithKey: ModelsAllowed };
}
export interface RegistryEntryInfo { id: string; name: string; protocol: string; base_url?: string; api_key_env?: string; region?: string; models?: string[]; note?: string }
export interface ProviderWrite { ok: boolean; message?: string; warnings?: string[]; diagnostics?: Array<{ level: string; message: string }> }

/** GET /api/providers: the default, builder and embedding models, and each provider with its models. */
export const providers = (c: Client) => c.request<ProvidersInfo>('GET', '/api/providers');
/** Capability 21: GET /api/providers?view=1 (+ the builder the console shows, Also available, who may use each control). */
export const providersView = (c: Client) => c.request<ProvidersView>('GET', '/api/providers?view=1');
/** POST /api/providers/test: one tiny call to `<provider>/<model>` (the default when none is given). */
export const testProvider = (c: Client, model?: string) => c.request<ProviderTest>('POST', '/api/providers/test', model ? { model } : {});
/** Capability 21: Test connection on a provider: the server picks the model (the console card's first chip) and names it. */
export const testProviderOf = (c: Client, provider: string) => c.request<ProviderTest>('POST', '/api/providers/test', { provider });
/** GET /api/providers/:id/models: the provider's live model list (the console card's check). */
export const liveModels = (c: Client, id: string) => c.request<{ provider: string; models: Array<{ id: string }>; cached?: boolean }>('GET', `/api/providers/${encodeURIComponent(id)}/models`);
/** GET /api/providers/registry: the vendors Add a provider offers. */
export const providerRegistry = (c: Client) => c.request<{ entries: RegistryEntryInfo[] }>('GET', '/api/providers/registry');
/** Capability 21: GET /api/providers/schemas: each vendor plug's settings schema. */
export const providerSchemas = (c: Client) => c.request<{ schemas: import('@agentkubeapp/spec').ProviderSettingsSchema[] }>('GET', '/api/providers/schemas');
/** Capability 21: PUT /api/providers/roles: set (a ref) or clear (null) the default / builder / embedding model. */
export const setProviderRoles = (c: Client, roles: Partial<Record<'default' | 'builder' | 'embedding', string | null>>) => c.request<ProviderWrite>('PUT', '/api/providers/roles', roles);
/** Capability 21: DELETE /api/providers/:id: Remove provider. */
export const removeProvider = (c: Client, id: string) => c.request<ProviderWrite>('DELETE', `/api/providers/${encodeURIComponent(id)}`);
