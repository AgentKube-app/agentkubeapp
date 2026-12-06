// The default model for the `aka` app's status bar (cli-look-and-feel.md §4.1), from GET /api/models.
import { AgentKubeApp, configDir, configSessionStore, listModels, loadKey, readConfig, resolveBase } from '@agentkubeapp/core';

export async function defaultModel(io: { env: NodeJS.ProcessEnv; fetch?: typeof fetch }): Promise<string | undefined> {
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  if (!cfg.token) return undefined;
  const api = new AgentKubeApp({ channel: 'cli', base: resolveBase({ env: io.env, config: cfg }), token: cfg.token, privateKey: loadKey(dir), fetch: io.fetch, session: configSessionStore(dir) });
  try { return (await listModels(api)).default ?? undefined; } catch { return undefined; }
}
