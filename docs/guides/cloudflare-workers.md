# Cloudflare Workers and other edge runtimes

About 5 minutes to call an agent from a Cloudflare Worker (or Deno, Bun, or another edge function runtime).

**On this page**

- [Why a separate entry](#why-a-separate-entry)
- [Install](#install)
- [A minimal Worker](#a-minimal-worker)
- [What the entry covers](#what-the-entry-covers)
- [Without the SDK](#without-the-sdk)
- [Related](#related)

## Why a separate entry

The main entry, `@agentkubeapp/core`, also carries what the `aka` CLI needs on a computer: the sign-in page on
`localhost`, the config folder in your home directory and the request-signing key. Those use Node.js modules
(`node:fs`, `node:os`, `node:http`, `node:crypto`), so a Worker cannot load it.

`@agentkubeapp/core/fetch` is the same client without them. It is the same `AgentKubeApp` class, `Client` and functions
as the main entry, with the same types, and it uses only what every edge runtime has: the global `fetch`,
`TextDecoder` and web streams. It signs in with an API key.

## Install

```bash
npm install @agentkubeapp/core
```

Make a key with the `api` scope (`aka keys create --label worker --scope api`, or **Settings** › **API keys** in the
console) and keep it as a Worker secret:

```bash
npx wrangler secret put AKA_API_KEY
```

## A minimal Worker

```ts
// src/index.ts
import { AgentKubeApp, ApiError } from '@agentkubeapp/core/fetch';

export interface Env { AKA_API_KEY: string }

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const aka = new AgentKubeApp({
      base: 'https://agentkube.app/console', // or your self-hosted runtime's URL
      token: env.AKA_API_KEY,
      // project: 'support-desk',            // optional
    });
    const { message } = await request.json<{ message: string }>();
    try {
      const turn = await aka.run('support', message);
      return Response.json({ session: turn.session, text: turn.text, files: turn.files.map((f) => f.name) });
    } catch (e) {
      if (e instanceof ApiError) return Response.json({ error: e.message }, { status: e.status });
      throw e;
    }
  },
};
```

```toml
# wrangler.toml
name = "support-worker"
main = "src/index.ts"
compatibility_date = "2026-01-01"
```

No `nodejs_compat` flag is needed. Create the client inside the handler (secrets live on `env`), and leave out the
`fetch` option: the client calls the runtime's global `fetch`. If you pass your own, pass a function, not a method
taken from an object (Workers refuse `fetch` called on the wrong object).

To stream the answer to the browser as it comes, use `chat(id).send(text, { onEvent })` and write each
`{ type: 'text', delta }` event to a `TransformStream`.

## What the entry covers

The calls an API key may make, with the same names as the main entry ([SDK reference](../reference/sdk.md)):

| What | Call |
|---|---|
| Start a conversation | `aka.createSession(agent)`, or `createConversation(aka, agent)` |
| Send a message and read the streamed reply | `aka.chat(id).send(text, { onEvent })`, `aka.run(agent, text)`, `aka.sendMessage(id, text, onEvent)` |
| Answer an approval, stop a turn | `aka.chat(id).approve(approvalId, yes)`, `aka.chat(id).stop()` |
| Read a conversation and its transcript | `conversation(aka.client, id)`, `getConversation(aka, id)` |
| List conversations | `conversations(aka.client, { agent })` |
| A conversation's files | `conversationFileList(aka.client, id)`, `getFile(aka, id, name)` (bytes) |
| The Inbox (`as` is the deciding person's email) | `inboxList(aka.client, as)`, `inboxItem(aka.client, itemId, as)`, `aka.decide(itemId, as, 'approved' \| 'changes', note?)` |
| Agents | `aka.agents()`, `agentDetail(aka.client, name)` |
| Errors | `ApiError` (`status`, `message`, `body`) |

Not in this entry: `fromConfig()`, the browser sign-in and the CLI's signing key (they need a computer's files), and
the console-only helpers. Use the main entry on Node.js for those.

## Without the SDK

Any runtime can call the API with plain `fetch`: send `Authorization: Bearer <key>`, and `accept: text/event-stream`
for a message, then read the `data:` lines of the answer. Every route is in the
[runtime API reference](../public/reference/runtime-api.md).

```ts
const res = await fetch(`${base}/api/sessions/${id}/messages`, {
  method: 'POST',
  headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
  body: JSON.stringify({ text: 'Where is order 1042?' }),
});
```

## Related

- [SDK reference](../reference/sdk.md)
- [Keys and secrets](keys-and-secrets.md)
- [API overview](../reference/api.md)
