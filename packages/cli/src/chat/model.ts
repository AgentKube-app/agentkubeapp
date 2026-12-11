// The default model for the `aka` app's status bar (cli-look-and-feel.md §4.1), from GET /api/models.
import { configDir, listModels, readConfig, resolveBase } from '@agentkubeapp/core';
import { cliSdk } from '../commands/context.js';

export async function defaultModel(io: { env: NodeJS.ProcessEnv; fetch?: typeof fetch }): Promise<string | undefined> {
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  if (!cfg.token) return undefined;
  const api = cliSdk({ dir, base: resolveBase({ env: io.env, config: cfg }), cfg, fetch: io.fetch });
  try { return (await listModels(api)).default ?? undefined; } catch { return undefined; }
}
