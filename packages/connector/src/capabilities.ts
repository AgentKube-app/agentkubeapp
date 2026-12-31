// What this connector can run: the image flavour (AGENTKUBEAPP_FLAVOUR, set by each Containerfile) and which of
// CAPABILITY_COMMANDS are on its PATH. Reported to AgentKubeApp with the tool list, so the builder and the console know what
// tools may need, and a tool whose needs are missing says so instead of failing in a conversation.
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import { BLOCK_COMMAND, BLOCKS, CAPABILITY_COMMANDS, FLAVOURS, type Capabilities, type Flavour } from './wire.js';

export function detectCapabilities(env: Record<string, string | undefined> = process.env): Capabilities {
  const dirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const has = (cmd: string) => dirs.some((d) => { try { accessSync(path.join(d, cmd), constants.X_OK); return true; } catch { return false; } });
  const commands = CAPABILITY_COMMANDS.filter((c) => has(c) || (c === 'chromium' && !!env.AGENTKUBEAPP_CHROMIUM && exists(env.AGENTKUBEAPP_CHROMIUM)));
  const flavour = (FLAVOURS as readonly string[]).includes(env.AGENTKUBEAPP_FLAVOUR ?? '') ? env.AGENTKUBEAPP_FLAVOUR as Flavour : 'custom';
  // The gateway blocks come with the `agentkube-block` command (standard and dev images).
  return { flavour, commands: [...commands], ...(has(BLOCK_COMMAND) ? { blocks: [...BLOCKS] } : {}), mcpSignIn: true };
}

function exists(p: string): boolean { try { accessSync(p, constants.X_OK); return true; } catch { return false; } }
