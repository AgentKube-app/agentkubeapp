# SDK

`@agentkubeapp/core` is the TypeScript SDK for AgentKubeApp's API (`/api/*`). It is the same client the `aka` CLI is
built on. It is thin: turns, steps, approvals, routing and the builder all run on the server. The SDK sends requests and
collects the answers.

**On this page**

- [Install](#install)
- [Sign in](#sign-in)
- [List agents](#list-agents)
- [Run a message](#run-a-message)
- [Chat and stream](#chat-and-stream)
- [Answer an approval](#answer-an-approval)
- [Read a conversation](#read-a-conversation)
- [The builder](#the-builder)
- [Gallery](#gallery)
- [Edge runtimes (Cloudflare Workers)](#edge-runtimes-cloudflare-workers)
- [Errors](#errors)
- [The full API](#the-full-api)
- [Related](#related)

## Install

*Available after the first release.* The package is not on npm yet.

```bash
npm install @agentkubeapp/core
```

It needs Node.js 20 or later and is an ES module (`import`, not `require`). On Cloudflare Workers and other edge
runtimes, import `@agentkubeapp/core/fetch` instead (see [Edge runtimes](#edge-runtimes-cloudflare-workers)).

## Sign in

Two ways, depending on where the API runs:

| | AgentKube.app (hosted) | A self-hosted runtime |
|---|---|---|
| Signed in as a person (`aka login`) | yes: `fromConfig()` | yes: `fromConfig()` |
| An API key with the `api` scope | yes: `token: <key>` (agent actions only, below) | yes: `token: <key>` (agent actions only, below) |
| An API key with the `builder` scope | the embedded builder's key (`<agent-builder key="…">`), below | the same |

**Signed in as a person.** On a machine where `aka login` has run, `fromConfig()` gives a client signed in as the CLI
is: the same token, its signing key and its session.

```ts
import { fromConfig } from '@agentkubeapp/core';

const aka = fromConfig({ project: 'support-desk' }); // project is optional
```

**An API key.** Make a key with the `api` scope, from the terminal
(`aka keys create --label backend --scope api`, add `--agent support` to limit it to one agent) or in the console
(**Settings** › **API keys**). The key is shown once; keep it in a secret store or an environment variable, never in
code. Then give the client the API's URL and the key; every call sends it as `Authorization: Bearer <key>`.

```ts
import { AgentKubeApp } from '@agentkubeapp/core';

const aka = new AgentKubeApp({
  base: 'https://agentkube.app/console', // hosted; or your self-hosted runtime's URL
  token: process.env.AKA_API_KEY,
  project: 'support-desk',               // optional: the project calls act in (x-agentkubeapp-project)
});
```

A key acts only for agent actions, with the same rules on AgentKube.app (hosted) and on a self-hosted runtime. On
AgentKube.app it acts in the organization it was made in (its value names it). A key may:

- list and read agents;
- start conversations, send messages, listen to replies and stop them;
- list and read conversations and their files;
- answer approvals, in the conversation and in the Inbox.

Every other call (the builder, settings, keys, files, members, groups, roles, policy, providers, the gateway) answers 403 for a key; sign
in as a person for those. The builder has its own scope, `builder`, for the embedded builder (`<agent-builder key="…">`,
`aka keys create --scope builder`): a builder key reaches the builder chat, what the element reads to show itself and the
builder's own Create and Apply of the files it proposed, and nothing else (not the agent actions above); an `api` key never
reaches the builder. A key with both scopes gets both.

**A full-access key** (scope `full`) is for automation that must do what an Owner does: the same `token: <key>`, acting
with the Owner role on every `/api/*` route (settings, members, roles, policy, agents, conversations) except managing API
keys (creating, revoking, domain restrictions, the keys list answer 403). Only an Owner makes one
(`aka keys create --label ops --scope full --expires 30`); it is for every agent and always expires (90 days unless
`--expires`, at most 365). An expired key answers 401 (`This API key expired on <date>.`). The CLI asks first:
"Full access: this key can do almost everything an Owner can — change settings, members, roles and policy, run and
change agents — except manage API keys. Treat it like an Owner's password; it expires on &lt;date&gt;."

`--scope all` is a shorthand for `widget`, `mcp`, `api` and `builder` (never `full`), asked with a warning: "This key can
open chats from websites, call your MCP servers, run your agents and change them with the builder. Keep it secret; prefer
one scope per use." Prefer one scope per use. A key limited to some agents reaches only those agents, their conversations and their Inbox
items (list conversations with `agent`). A revoked key answers
401 on its next call. Calls made with a key count toward the organization's plan limits like any other, and each one
is logged with the key's id.

The options (`ClientOptions`):

| Option | What it is |
|---|---|
| `base` | The API's base URL. A trailing slash is fine. The hosted one is `https://agentkube.app/console`. |
| `token` | An API key or a CLI token. Sent as a bearer token. |
| `project` | Optional. The slug of the project calls act in, sent as `x-agentkubeapp-project`. |
| `channel` | Optional. The channel new conversations are marked with: `api` (the default) or `cli`. The console's Conversations list shows it, so a conversation your app started reads **API**. |
| `fetch` | Your own `fetch`, for tests or a proxy. |
| `privateKey`, `session` | The CLI's signing key and session; `fromConfig()` fills them in. Not needed with an API key. |

`aka.client` is the underlying `Client`. The functions the package exports beside the class (for example
`conversation`) take it as their first argument.

## List agents

`agents()` answers the project's agents, one object per agent.

```ts
const agents = await aka.agents();
console.log(agents.map((a) => a.name));
```

## Run a message

`run(agent, message, options?)` starts a new conversation, sends one message and waits for the turn to end.

```ts
const result = await aka.run('support', 'Where is order 1042?');

console.log(result.text);                        // the agent's answer
console.log(result.files.map((f) => f.name));    // files the turn made
console.log(result.session);                     // the conversation's id
```

The answer is a `TurnResult`:

| Field | What it is |
|---|---|
| `session` | The conversation's id. |
| `text` | The assistant's text, as streamed. |
| `files` | Files the turn produced or stored (`{ name, ... }`). |
| `approval` | Set when the turn stopped to wait for an approval. See [Answer an approval](#answer-an-approval). |
| `errors` | The error messages the stream carried. |
| `stopped` | `true` when the turn was stopped. |

The conversation is marked as started from the CLI, so the console's Conversations list shows "CLI" for it.

## Chat and stream

`createSession(agent)` starts a conversation and answers `{ id }`. `chat(id)` binds to it:

- `send(text, options?)` sends a message and answers a `TurnResult`;
- `approve(id, approve, options?)` answers an approval (see below);
- `stop()` stops the running turn.

Pass `onEvent` to see each event as it arrives. Text comes as `{ type: 'text', delta }` events.

```ts
const { id } = await aka.createSession('support');
const chat = aka.chat(id);

await chat.send('Hi, I need help with an order.', {
  onEvent: (ev) => {
    if (ev.type === 'text' && typeof ev.delta === 'string') process.stdout.write(ev.delta);
  },
});

const next = await chat.send('It is order 1042.');
console.log(next.text);
```

Other events include `files`, `approval_needed`, `error`, `stopped` and `done`. Pass `signal` (an `AbortSignal`) to stop
waiting. To send files with a message, pass `files: [{ name, type, data }]`, with `data` in base64.

## Sign a widget user

On your server, with an `api` key, mint a short-lived token for the user signed in on your site and hand it to the
widget (`data-token`, or `AgentKube.identify(token)` before it expires). Never send the key to the browser.

```ts
const { token, expires } = await api.widgetToken({ email: 'dana@acme.com', agents: ['events-desk'], ttl: 10 });
```

`ttl` is minutes, 5 to 15 (10 by default); no `agents` means every agent the key may open. See
[widget.md "Signed-in users"](../public/reference/widget.md).

## Answer an approval

In Manual or Plan mode a turn stops before a tool runs and waits for a yes or no. There are two ways to answer.

Answer as it comes, with `onApproval`. Return `true` to approve, `false` to refuse; the rest of the turn streams back.

```ts
const result = await aka.run('support', 'Refund order 1042.', {
  onApproval: (a) => a.items.every((i) => i.skill === 'lookup_order'),
});
```

Or answer later. Without `onApproval`, the turn ends with `approval` set:

```ts
const chat = aka.chat(id);
const turn = await chat.send('Refund order 1042.');

if (turn.approval && !turn.approval.request) {
  console.log(turn.approval.items.map((i) => i.skill)); // what would run
  const after = await chat.approve(turn.approval.id, true);
  console.log(after.text);
}
```

When `approval.request` is set, a tool asked for a person's approval. That is decided in the Inbox, not in the chat.
`inbox(as)` lists the items and `decide(id, as, decision, note?)` decides one, where `as` is the deciding person's
email and `decision` is `'approved'` or `'changes'`:

```ts
const { items } = await aka.inbox('me@example.com');
await aka.decide(String(items[0].id), 'me@example.com', 'approved', 'Checked the order.');
```

## Read a conversation

`conversation(client, id, options?)` answers the transcript, status and files. `{ view: true }` adds what the console
shows around it.

```ts
import { conversation } from '@agentkubeapp/core';

const c = await conversation(aka.client, result.session);
console.log(c.status);
for (const m of c.transcript ?? []) console.log(`${m.role}: ${m.text ?? ''}`);
```

`conversations(client, { agent })` lists past conversations. `deleteConversation(client, id)` deletes one.

## The builder

The builder makes and changes agents from a conversation, as in the console.

1. `createBuilderSession(agent?)` starts a builder conversation (name an existing agent to change it).
2. `builderSend(id, text, onEvent)` sends a message. Proposed files and changes come as `{ type: 'block', block }`
   events, with `block.type` `source`, `diff` or `proposal`.
3. `applyProposals(id, blocks)` applies them, as the console's **Apply all**. `builderReject(id, { blockType, path })`
   turns one down.

```ts
import type { BuilderBlock } from '@agentkubeapp/core';

const { id } = await aka.createBuilderSession('support');
const blocks: BuilderBlock[] = [];

await aka.builderSend(id, 'Add a step that asks for the order number.', (ev) => {
  if (ev.type === 'text' && typeof ev.delta === 'string') process.stdout.write(ev.delta);
  if (ev.type === 'block' && ev.block && typeof ev.block === 'object') {
    const block = ev.block as BuilderBlock;
    if (block.type === 'source' || block.type === 'diff' || block.type === 'proposal') blocks.push(block);
  }
});

const applied = await aka.applyProposals(id, blocks);
console.log(applied.created, applied.applied); // new files, changed files
console.log(applied.skipped, applied.held);    // files with errors, agents waiting for a tool or skill
```

`builderSession(id)` reads a builder conversation again: its `transcript`, and `pending`, the proposals not applied
yet. `builderStop(id)` stops the builder's turn.

## Gallery

Gallery templates are signed agents an organization shares, with its own members or with everyone. They are on
AgentKube.app only, and need a person's sign-in (`fromConfig()`): an API key answers 403. The same calls are
`aka gallery` and `aka agent <name> publish` in the CLI and **Gallery** in the console.

```ts
import { fromConfig, galleryTemplates, galleryBadgeOfTemplate, galleryBadgeText, galleryCreate } from '@agentkubeapp/core';

const aka = fromConfig();
const { templates } = await galleryTemplates(aka.client);
for (const t of templates) {
  const badge = galleryBadgeOfTemplate(t);              // 'agentkubeapp' | 'org' | 'unverified', or null when the check failed
  const b = t.template.body;
  console.log(b.title, badge ? galleryBadgeText(badge, b.publisher) : t.check.message);
}

const check = await galleryCreate(aka.client, 'support-desk', { agent: 'support' }, true); // dry run: names, tools, secrets
if (check.state.ok) await galleryCreate(aka.client, 'support-desk', { agent: 'support' });
```

| Function | What it does |
|---|---|
| `galleryTemplates(client)` | Every template you can see, each with the server's signature check (`check`) and its `badge`. |
| `galleryCreate(client, template, names, dryRun?, acceptUnverified?)` | Create this agent in the current project. `dryRun` answers only the check. An unverified template needs `acceptUnverified: true`: nobody reviewed it, so read its files first. |
| `gallerySnapshot(client, agent, readme?)` | What publishing would send: the agent's files, its tools' and skills' folders and its setup notes. Hand-off teams are never sent. |
| `gallerySubmit(client, { agent, scope, verification?, title, description, category, sample?, readme? })` | Publish to Gallery. `scope: 'org'` is your organization; `'global'` is everyone, `verification: 'verified'` (reviewed by AgentKubeApp) or `'unverified'` (approved by AgentKubeApp staff, listed as Unverified with your organization as the publisher). |
| `galleryReplaces(client, org, agent, scope)` | The published template a new publish would replace, if any. |
| `galleryUnpublish(client, org, id)` | Take one of your organization's templates out of Gallery (Owner or Admin). Agents made from it keep their files. |

**Badges.** A template that passes the signature check carries one badge:
- **Verified by AgentKubeApp**: a template for everyone that AgentKubeApp reviewed.
- **Verified by &lt;org&gt;**: your organization's own template, approved by its Owner or Admin.
- **Unverified**: a template for everyone that nobody reviewed. Its signature proves who published it and that it has not
  changed since, not that it is safe.

**Setup notes.** A template's `README.md` (`galleryReadmeOf(body)`) is the publisher's notes for whoever creates it.
`galleryHandoffsOf(body)` counts the hand-offs that need a team; until you set one, they go to the Inbox's unassigned
queue. An agent that hands off needs setup notes to be published (at most 2,000 characters).

## Edge runtimes (Cloudflare Workers)

`@agentkubeapp/core/fetch` is the same SDK for runtimes without Node.js modules: Cloudflare Workers, Deno, Bun, edge
functions. It exports the same `AgentKubeApp` class, `Client`, `ApiError` and functions as the main entry, with the same
types; it uses only the global `fetch`, `TextDecoder` and web streams, and signs in with an API key (`token`).

```ts
import { AgentKubeApp, conversation, inboxList } from '@agentkubeapp/core/fetch';

const aka = new AgentKubeApp({ base: 'https://agentkube.app/console', token: env.AKA_API_KEY });
const turn = await aka.run('support', 'Where is order 1042?');
const c = await conversation(aka.client, turn.session);
```

| Exported | What it covers |
|---|---|
| `AgentKubeApp` | `createSession`, `sendMessage`, `chat(id)` (`send`, `approve`, `stop`), `run`, `agents`, `inbox`, `decide` and the rest of the class |
| `createConversation`, `getConversation`, `conversation`, `conversations`, `conversationEvents`, `sendWithFiles` | Start, read (transcript), list and follow conversations |
| `conversationFileList`, `getFile`, `getBytes` | A conversation's files, and their bytes |
| `inboxList`, `inboxItem` | The Inbox as a person (`as`, their email); decide with `aka.decide(id, as, decision, note?)` |
| `agentDetail` | One agent's parsed file |
| `ApiError`, `Client`, `parseFrame` | Errors, the underlying client, one server-sent event |

Not in it: `fromConfig()`, the browser sign-in and the CLI's signing key, which need a computer's files (a client given
`privateKey` here throws). Leave out the `fetch` option to use the runtime's own. A step-by-step Worker:
[Cloudflare Workers guide](../guides/cloudflare-workers.md).

## Errors

A call the server refuses throws an `ApiError`, with the HTTP `status`, the server's message and the answer's `body`.

```ts
import { ApiError } from '@agentkubeapp/core';

try {
  await aka.run('support', 'Hello');
} catch (e) {
  if (e instanceof ApiError && e.status === 401) console.error('Check the API key.');
  else if (e instanceof ApiError) console.error(e.status, e.message);
  else throw e;
}
```

`applyProposals` throws an `ApiError` too when a write stops the batch.

## Webhooks

`verifyWebhook({ body, headers, secret })` checks a delivery your endpoint received: the signature, the replay window
and the body. It answers `{ ok: true, event }` or `{ ok: false, error }`. To manage endpoints, use `webhooks`,
`addWebhook`, `updateWebhook`, `removeWebhook`, `rotateWebhookSecret`, `testWebhook`, `webhookDeliveries`,
`webhookDelivery` and `redeliverWebhook`. They are also exported from `@agentkubeapp/core/webhooks`. See
[Webhooks](../guides/webhooks.md).

## The full API

The class covers the common calls: `health`, `me`, `projects`, `project`, `createProject`, `agents`, `schedules`,
`setSchedule`, `putFile`, `applyFile`, sessions and chat, the builder, `inbox`, `pick`, `decide`, `knowledge`,
`indexSource`, `environments` and `widgetToken`. The package also exports one function per console area (conversations, inbox,
knowledge, tools, models, deploy, tests, policy, Gallery and more). Each takes the client and calls one route.

- Every `/api/*` route, body and event: [`public/reference/runtime-api.md`](../public/reference/runtime-api.md).
- The `aka` command for each: [CLI reference](cli.md).
- The `/v1` Platform API (organizations, licences, runtimes): [Platform API reference](platform-api.md).

## Related

- [API overview](api.md)
- [Platform API reference](platform-api.md)
- [CLI reference](cli.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
- [Cloudflare Workers and other edge runtimes](../guides/cloudflare-workers.md)
