#!/usr/bin/env node
// The door as a server. Settings (environment):
//   PORT               where it listens (4700)
//   AGENTKUBEAPP_BASE  the console API base its calls go to, e.g. https://agentkube.app/console
//   MCP_PUBLIC_URL     the address AI apps use, without /mcp (https://agentkube.app)
//   MCP_DOOR_SECRET    the shared secret sent as x-agentkubeapp-door on every call (required; never logged)
import { serve } from '@hono/node-server';
import { resolveBase } from '@agentkubeapp/core';
import { DOOR_VERSION } from './adapter.js';
import { createDoor } from './door.js';

const env = process.env;
const secret = env.MCP_DOOR_SECRET ?? '';
if (!secret) {
  console.error('agentkubeapp-mcp: MCP_DOOR_SECRET is not set, so the door does not start.');
  process.exit(1);
}
const port = Number(env.PORT || 4700);
const base = resolveBase({ env });
const publicUrl = (env.MCP_PUBLIC_URL || 'https://agentkube.app').replace(/\/+$/, '');
const door = createDoor({ base, secret, publicUrl });
serve({ fetch: door.fetch, port, hostname: '0.0.0.0' }, () => console.log(`agentkubeapp-mcp ${DOOR_VERSION} on :${port}, ${publicUrl}/mcp, calls ${base}`));
