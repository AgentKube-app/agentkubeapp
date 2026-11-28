// Models and providers (api-operations.md §11). Keys are set in the browser, never through the CLI.
import type { Client } from './client.js';

export interface ProviderInfo { id: string; hasKey?: boolean; models?: string[]; protocol?: string; [k: string]: unknown }
export interface ProvidersInfo { default?: string | null; builder?: string | null; embedding?: string | null; providers?: ProviderInfo[] }
export interface ProviderTest { ok: boolean; latencyMs?: number; reply?: string; error?: string }

/** GET /api/providers: the default, builder and embedding models, and each provider with its models. */
export const providers = (c: Client) => c.request<ProvidersInfo>('GET', '/api/providers');
/** POST /api/providers/test: one tiny call to `<provider>/<model>` (the default when none is given). */
export const testProvider = (c: Client, model?: string) => c.request<ProviderTest>('POST', '/api/providers/test', model ? { model } : {});
