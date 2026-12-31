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
- [Sign a widget user](#sign-a-widget-user)
- [Answer an approval](#answer-an-approval)
- [Read a conversation](#read-a-conversation)
- [The builder](#the-builder)
- [Gallery](#gallery)
- [Skills: create and import](#skills-create-and-import)
- [Add a gateway](#add-a-gateway)
- [Single sign-on groups and hand-off teams](#single-sign-on-groups-and-hand-off-teams)
- [Edge runtimes (Cloudflare Workers)](#edge-runtimes-cloudflare-workers)
- [Errors](#errors)
- [Webhooks](#webhooks)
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

`fromConfig({ base?, project?, dir? })` reads `~/.agentkubeapp/` (or `AGENTKUBEAPP_HOME`, or `dir`); `base` overrides the
API's URL, which is otherwise `AGENTKUBEAPP_BASE`, then the CLI's saved base, then `https://agentkube.app/console`.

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
| `org` | Optional. The organization the token acts in; members and groups calls use its routes. `fromConfig()` fills it in. |
| `privateKey`, `session` | The CLI's signing key and session; `fromConfig()` fills them in. Not needed with an API key. |

`aka.client` is the underlying `Client`. The functions the package exports beside the class (for example
`conversation`) take it as their first argument.

## List agents

`agents()` answers the project's agents, one object per agent.

```ts
const agents = await aka.agents();
console.log(agents.map((a) => a.name));
```

`checkAgent(client, name)` checks one agent: what its steps use that does not exist. It answers an `AgentCheck`,
`{ agent, ok, missing: { skills, tools, knowledge, mcp } }`: the skills, tools and knowledge sources its agent file names
that are not there, and the MCP servers it uses that are missing or not connected. `ok` is `true` when nothing is
missing. It only reads. The same check is `aka agent <name> check` in the CLI and the MCP tool `check_agent`.

```ts
import { checkAgent } from '@agentkubeapp/core';

const check = await checkAgent(aka.client, 'support');
if (!check.ok) console.log(check.missing.skills, check.missing.tools, check.missing.knowledge, check.missing.mcp);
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

The conversation is marked with the client's `channel` (`api` unless you set it), so the conversations list shows where
it came from.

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
waiting. To send files with a message, pass `files: [{ name, type, data }]`, with `data` in base64. A zip is
kept as it is: AgentKube.app reads its list of files, never unpacks it, and refuses one that is damaged, locked with a
password or unsafe to unpack. Public chats (the website widget and the hosted chat page) do not take zip files.

### Chat with an agent in an AI app

Here the caller's own model plays the agent: an AI app's, the CLI's or your code's. AgentKube.app gives the agent's
setup, runs its tools, searches its knowledge and saves the conversation; no model is called on AgentKube.app for these
calls. The conversation's model is `caller` (`settings.model: 'caller'`). Staying in one conversation, continuing it in
another app and running a team are in [Run in your chat (and a team)](#run-in-your-chat-and-a-team).

```ts
import { startAgentChat, agentChatSetup, saveChatTurn, runAgentChatTool, searchAgentChatKnowledge } from '@agentkubeapp/core';

const chat = await startAgentChat(aka.client, 'support');      // the conversation and the agent's setup
// give chat.setup (steps, skills, tools, knowledge) and chat.note to your model
await saveChatTurn(aka.client, chat.conversation, 'user', 'Where is order 1042?');

const { hits } = await searchAgentChatKnowledge(aka.client, chat.conversation, 'order status', 3);
const run = await runAgentChatTool(aka.client, chat.conversation, 'lookup_order', { order: '1042' });
if ('waiting' in run) console.log('Waiting in the Inbox:', run.waiting.title); // a gated tool
else if ('running' in run) console.log('Still running:', run.running.tool); // AI apps only: the first run goes on
else console.log(run.ok, run.output);

await saveChatTurn(aka.client, chat.conversation, 'assistant', 'Order 1042 shipped yesterday.');
const again = await agentChatSetup(aka.client, chat.conversation); // again.pending: tools decided since the last turn
```

| Function | Route | What it does |
|---|---|---|
| `startAgentChat(client, agent, { parent?, task?, ifOpen? })` | `POST /api/sessions` | Start a conversation with model `caller`. Answers an `AgentChatStart`: `conversation` (its id), `agent` (`{ name, title, type }`), `setup` (`steps`, `skills` as `{ name, content }`, `tools` as `{ name, description, inputs }`, `knowledge` as `{ name, description? }`) and `note`. A team's setup, memory and the saved conversation come with it when the agent has them. |
| `agentChatSetup(client, id)` | `GET /api/sessions/:id/context` | The agent's setup again (an `AgentChatSetup`), with `pending`: the tools decided since the last saved turn, each `{ tool, state, output?, note? }` (run after an approval, or changes asked). |
| `saveChatTurn(client, id, role, text, options?)` | `POST /api/sessions/:id/messages` | Save one turn, `role` `'user'` or `'assistant'`. Answers `{ ok: true }` and what there is to know about the turn (`proposed` memories, a `review`); no model is called. |
| `runAgentChatTool(client, id, tool, args, options?)` | `POST /api/sessions/:id/tools/:tool` | Run one of the agent's tools. Answers `{ ok, output }`, or `{ waiting: { action, inboxItem, title } }` when the tool needs an approval: it waits in the Inbox and runs after Approve; read the result later in `agentChatSetup`'s `pending`. `maxFileMb` in the options is the largest file it may make, when over 10 MB. An AI app is told `{ running: { tool } }` when the tool takes longer than the app waits. |
| `searchAgentChatKnowledge(client, id, query, top?)` | `POST /api/knowledge/test` | Search the conversation's agent's knowledge sources, under its access rule. Answers `{ hits }`, each `{ source, text, score }`; `top` limits how many. |

## Sign a widget user

On your server, with an `api` key, mint a short-lived token for the user signed in on your site and hand it to the
widget (`data-token`, or `AgentKube.identify(token)` before it expires). Never send the key to the browser.

```ts
const { token, expires } = await aka.widgetToken({ email: 'dana@example.com', agents: ['events-desk'], ttl: 10 });
```

`ttl` is minutes, 5 to 15 (10 by default); no `agents` means every agent the key may open. The answer is
`{ token, email, agents, expires, ttl }`; the token is shown once. Signed in as a person instead of a key, you mint one
for your own email only (to try the widget as yourself); another email answers 403. The CLI's `aka keys token <email>`
calls the same route (`POST /api/widget/tokens`). For a token that opens the embedded builder instead of the widget, call
`createWidgetToken(aka.client, { email, audience: 'builder' })` (the key needs builder sign-in turned on:
`aka keys builder-signin <key> on`). See [widget.md "Signed-in users"](../public/reference/widget.md).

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

When `approval.request` is set, a tool asked for a person's approval, for example to install packages that AgentKube.app
holds for a high or critical security advisory. That is one item in the Inbox. To ask in your chat too, add
`askRequests: true`:

```ts
const turn = await aka.chat(id).send(text, {
  askRequests: true,
  onApproval: async (a) => {
    // a.request: title, packages, who may approve. Not set: a Manual or Plan approval.
    return await askMyUser(a);
  },
});
```

- `onApproval` is then called for a request only when the signed-in person may approve it. `a.request.packages` lists each
  held package with its advisories; an older gateway sends only `title` and `facts`.
- `true` approves the Inbox item and the rest of the turn streams back. `false` leaves it waiting in the Inbox.
- Without `askRequests`, `onApproval` is never called for a request, so a handler that approves every tool does not approve
  held packages. The turn ends with `approval.request` set; `approver` says who may approve it.
- The person must be signed in as an Owner. An API key alone cannot approve held packages.
- If someone decides it in the Inbox while `onApproval` is open, the turn goes on and your handler's answer is ignored. A
  refused approval is in `errors`.

Or decide it from the Inbox.
`inbox(as)` lists the items and `decide(id, as, decision, note?)` decides one, where `as` is the deciding person's
email and `decision` is `'approved'` or `'changes'`:

```ts
const { items } = await aka.inbox('me@example.com');
await aka.decide(String(items[0].id), 'me@example.com', 'approved', 'Checked the order.');
```

### AI-app approvals in the Inbox

When an AI app asks for something that needs an approval (deleting an agent, for example), it waits in the Inbox too, as
one item. A person approves it or asks for changes there, with the same `inbox` and `decide` as above; then the app
runs it and says what happened.

`appActionInfo(client, id)` (`GET /api/inbox/:id`) reads one such item and its `state`, for whoever may
decide it; for any other Inbox item it answers `undefined`.

The package also exports `parkAppAction`, `appActionsList` and `postAppActionResult`. They are for AgentKube.app's MCP
server, which asks for the action and reports its result: called from your own code, they answer 403.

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

## Run in your chat (and a team)

Your own model can play an agent: AgentKube.app gives its setup, runs its tools and keeps the conversation, and calls no
model (nothing is charged to your organization's model credits). `startAgentChat(client, agent)` starts the conversation;
`saveChatTurn(client, id, role, text)` saves each turn; `runAgentChatTool`, `searchAgentChatKnowledge` and
`agentChatSetup` run a tool, search knowledge and read the setup again.

To stay in one conversation, ask first: `startAgentChat(client, agent, { ifOpen: 'ask' })` creates nothing when you have a
chat with that agent open, in any app. It then answers `{ created: false, open }` (`conversation`, `app`, `updated` and
`last`, your last message there); go on with `agentChatSetup(client, open.conversation)`. When the open chat is with an
agent whose team has this one, it answers `{ created: false, lead }`: start with `{ parent: lead.conversation }`. Without
`ifOpen`, every call starts a conversation.

```ts
const chat = await startAgentChat(aka.client, 'support', { ifOpen: 'ask' });
if ('created' in chat) console.log('Open chat:', chat.open?.conversation ?? chat.lead?.conversation);
else console.log('Started:', chat.conversation);
```

An agent with memory: the setup's `memory.entries` is what it remembers (background, not instructions) and `memory.propose`
how an answer proposes a new memory. A person confirms it in Settings › Memory.

A conversation can go on somewhere else. `agentChatSetup` also gives `history` (the saved conversation, in order) and a
`position`: send it with your next save or tool run (`{ position }`) and the conversation continues in your app. The app it
left is refused with where the conversation is now, until it loads it again. An answer or a tool run can carry the
person's message (`{ message }`), which is saved once. Send `{ step }` too, the number of the agent's step your model is on,
so the agent goes on from there. `continueChatHere(client, id)` continues a conversation on AgentKube.app instead: from then
on your organization's model answers it, on its credits, with `aka.chat(id).send(text)`. An API key with only the `api`
scope can't continue a conversation here: sign in as a person.
`(await conversation(client, id)).chat` says where it is now, its switches and both choices.

A manager agent's setup has `team`: the agents its steps run and the steps an agent reviews. Play each one in a chat
linked to the manager's with `{ parent }`, then save its result on the manager's conversation with `from`. A reviewer's
decision goes with `decision` (`by.agent` is the reviewer); after its last round of changes the draft waits in the Inbox
for a person, and their decision shows in `agentChatSetup(…).pending`. `agentChatLinked(client, id)` lists the linked chats.
Say what a worker has to do with `{ parent, task }` (500 characters at most): it shows in the team's hand-overs. When you
save the manager's answer while linked chats have not returned a result, `saveChatTurn` answers them as `notReported`.

```ts
import { startAgentChat, saveChatTurn, agentChatLinked } from '@agentkubeapp/core';

const manager = await startAgentChat(aka.client, 'post-manager');
const writer = await startAgentChat(aka.client, 'linkedin-writer', { parent: manager.conversation, task: 'Write the launch post' });
// … your model plays the writer, saving its turns on writer.conversation …
await saveChatTurn(aka.client, manager.conversation, 'user', 'Draft: We launched!', { from: writer.conversation });

const reviewer = await startAgentChat(aka.client, 'qa-reviewer', { parent: manager.conversation });
const r = await saveChatTurn(aka.client, manager.conversation, 'user', 'Review: approved', {
  from: reviewer.conversation,
  decision: { decision: 'approved', by: { agent: 'qa-reviewer' } },
});
console.log(r.review, r.waiting); // { decision, round, maxRounds, next }, and the Inbox item when a person decides
console.log(await agentChatLinked(aka.client, manager.conversation));
```

### See what a team is doing

`conversation(client, id)` also answers the team of a manager agent, wherever it was started (an AI app, the CLI, the SDK or
the console): `linked`, one entry for each worker; `handovers`, who gave what to whom, oldest first; and `askedFrom`.
`agentChatSetup` answers the same three.

```ts
import { conversation, teamActivityText, teamStateText, teamSummaryText } from '@agentkubeapp/core';

const c = await conversation(aka.client, manager.conversation);
const now = Date.now();
console.log(teamSummaryText(c.linked ?? [], 'sdk')); // "2 workers: 1 done, 1 working"
for (const w of c.linked ?? []) {
  console.log(w.agent, teamStateText(w, now, 'sdk'), teamActivityText(w, now, 'sdk'), w.toolRuns);
  if (w.waiting) console.log('waits for', w.waiting.who, w.waiting.title);
}
for (const h of c.handovers ?? []) console.log(h.at, h.from, '›', h.to, h.text);
```

| Field of a worker | What it says |
|---|---|
| `state` | `working`, `waiting` (for a person), `quiet` (no activity for 10 minutes), `ended` (quiet for the gateway's idle time; its next saved turn or tool run starts it again), `done` or `failed` |
| `activity` | the last thing it did: `at`, `kind` (`answer`, `tool` or `waiting`) and `text` |
| `toolRuns` | how many tool runs it made |
| `waiting` | what it waits for: `title`, `who` has to decide, and `inboxItem`, or `you` when it waits for an answer in the chat |

All of them are optional: an older server does not send them.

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

### Build in your own chat

Your own app or model can build the agent instead of AgentKube.app's builder. No model of your organization is used.
The routes are the same:

1. `createBuilderSession(agent, { caller: 'ai-app' })` answers with `{ id, guide, next }`. The `guide` holds the file
   formats, your organization's agent types and how to build a team of agents.
2. `builderSend(id, text, onEvent, signal, { files, role })` sends files (`{ path, content }` or `{ path, diff }`).
   The stream gives each file taken (`source` or `diff`), each one refused (`notice`) and a `next` block:
   `{ items, ready, text }`, the list of what is still to build.
3. When `ready` is true, `applyProposals(id, blocks)` applies the files. An earlier call writes nothing and answers with
   `ready: false` and the `next` list.

```ts
import { AI_APP_CALLER, type NextItem } from '@agentkubeapp/core';

const { id, guide } = await aka.createBuilderSession('marketing', { caller: AI_APP_CALLER });
let next: NextItem[] = [];
await aka.builderSend(id, 'A marketing team for LinkedIn posts', (ev) => {
  const b = ev.type === 'block' ? (ev.block as { type: string; items?: NextItem[] }) : null;
  if (b?.type === 'next') next = b.items ?? [];
}, undefined, { files: [{ path: 'agents/marketing.md', content: manager }] });
```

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
| `galleryHide(client, org, id)`, `galleryShow(client, org, id)` | Hide a template that is not your organization's own from your organization's Gallery, or show it again (Owner or Admin). |
| `galleryPackage(client, org, id)` | A template you can see, as a zip (base64) with the file name it saves as: `template.json`, the signed template, and its files under `files/`. `aka gallery download` in the CLI. |
| `galleryImport(client, pkg, names, dryRun?, acceptUnverified?)` | Create this agent from a downloaded package (the zip as base64), as `galleryCreate` does. The server refuses an unsigned or changed package; nothing is sent to Gallery. `aka gallery import` in the CLI. |

**Badges.** A template that passes the signature check carries one badge:
- **Verified by AgentKubeApp**: a template for everyone that AgentKubeApp reviewed.
- **Verified by &lt;org&gt;**: your organization's own template, approved by its Owner or Admin.
- **Unverified**: a template for everyone that nobody reviewed. Its signature proves who published it and that it has not
  changed since, not that it is safe.

**Setup notes.** A template's `README.md` (`galleryReadmeOf(body)`) is the publisher's notes for whoever creates it.
`galleryHandoffsOf(body)` counts the hand-offs that need a team; until you set one, they go to the Inbox's unassigned
queue. An agent that hands off needs setup notes to be published (at most 2,000 characters).

## Skills: create and import

A skill is a folder `skills/<name>/` with a `SKILL.md` (a name and a one-line description in its frontmatter). These calls
need a person's sign-in (`fromConfig()`) with the right to change skills (or a `full` key); an `api` key answers 403. The same calls are
`aka skills add`, `aka skills sources`, `aka skills browse`, `aka skills import` and `aka tools import` in the CLI.

**Create a skill.** `addSkill(client, { name, description, body? })` (`POST /api/skills`) writes `skills/<name>/SKILL.md`
with the frontmatter and a starter body, and answers `201 { ok, path }`. Without a name or description it answers 400; when
the folder exists, 409 (an existing skill is never replaced).

```ts
import { fromConfig, addSkill } from '@agentkubeapp/core';

const aka = fromConfig();
const { path } = await addSkill(aka.client, { name: 'explain-charge', description: 'When a customer asks what a charge on their bill is' });
```

**Import a skill from GitHub.** Import reads a public GitHub folder that holds a `SKILL.md`, checks it on the server and
writes it into the organization's `skills/<name>/`, pinned to one commit. The three calls are in the `routes` of
`@agentkubeapp/core/http`, with their types (`SkillSourcesAnswer`, `SkillBrowseAnswer`, `SkillImportRequest`,
`SkillImportView`, `SkillImportDone`, `SkillImportRefusal`); each takes `aka.client`.

| Function | Route | What it answers |
|---|---|---|
| `routes.skillSources(client)` | `GET /api/skills/sources` | The known sources in groups: `official` (AgentKubeApp's own repository, skills and tools; `null` with `officialNote` when the server has none set), then `thirdParty`, a list of groups (`group: 'vendors'` or `'thirdParty'`, shown as **Vendors** and **Third party**), each with its `sources`. Also `count` and `limits`. Any other public GitHub link works too. |
| `routes.skillBrowse(client, { url, kind? })` | `POST /api/skills/browse` | A repository or folder: `skills` found (each folder with a `SKILL.md`: `name`, `title`, `description`, `files`, `size`, and `tooLarge` with `error` when over the limits), the Official repository's `tools` too, and `versions`: `latest` (the default branch's latest commit), `picked` (the link's own version, when it is another) and `tags`. |
| `routes.skillImport(client, { url, skill?, version?, name?, kind?, dryRun?, acceptResponsibility? })` | `POST /api/skills/import` | With `dryRun: true`, the check and nothing written: `version`, `files`, `licence`, `check` (the security check's rows), `accept.needed`, `button`, and `replaces` when it would update an earlier import. Without it, the import: `201 { ok, name, kind, dir, repo, commit, written, source, message }`, with `replaced: { from, to }` when it was an update. |

**Search the skills found.** `skillSearch(items, query)` from `@agentkubeapp/core/http` filters a browse answer's
`skills` (or `tools`) locally, with no call to the server: an item matches when its `name`, `title` or `description`
contains the query, case ignored; the query is trimmed, and an empty query keeps every item (no list gives `[]`). The
console's **Search skills** box and `aka skills browse <url> --search <text>` both use it, so every surface finds the
same skills.

```ts
import { routes, skillSearch } from '@agentkubeapp/core/http';

const found = await routes.skillBrowse(aka.client, { url: 'https://github.com/owner/repo' });
const pdf = skillSearch(found.skills, 'pdf'); // by name, title or description
```

```ts
import { fromConfig } from '@agentkubeapp/core';
import { routes, type SkillImportView } from '@agentkubeapp/core/http';

const aka = fromConfig();
const url = 'https://github.com/owner/repo/tree/main/skills/pdf';

const check = (await routes.skillImport(aka.client, { url, dryRun: true })) as SkillImportView;
console.log(check.version.text, check.files.text, check.licence.text, check.licence.notice ?? '');
for (const row of check.check.rows) console.log(row.title);

// a third-party skill needs acceptResponsibility; an Official one does not
const done = await routes.skillImport(aka.client, { url, version: check.version.sha, acceptResponsibility: check.accept.needed || undefined });
```

The rules, all kept by the server:

- **Version.** `version` is a tag, branch or commit; without it, the link's own, else the default branch's latest. The
  skill is pinned to that commit: "The skill is pinned to the commit you pick. To update it later, import it again."
- **Official and third party.** A skill from the Official repository needs no acceptance (its licence is "AgentKubeApp’s
  own licence."). A skill from any other source shows a licence notice, "Check this skill's licence yourself.
  AgentKubeApp isn't responsible for third-party skills.", and is imported only with `acceptResponsibility: true`, saying
  the person reviewed the licence and the check and takes responsibility. Without it the import answers 400 with the
  check and "Import needs acceptResponsibility: true, saying the person reviewed the licence and the check and takes
  responsibility for this skill." (In the CLI that is `--accept-responsibility`; `--yes` never counts.)
- **The check.** Every file is read on the server before anything is written, with no model call: scripts, network
  calls, destructive shell, reads of secrets, decode-and-run, and hidden text or instructions to override the agent, each
  with its file and line. It informs; only the limits block.
- **Limits.** At most 200 files and 5 MB, and a `SKILL.md` with a name and description.
- **Update (re-import).** Importing the same source again replaces it: every file of the new version is written into
  `skills/<name>/` and files the new version no longer has are removed. A different skill with that name answers 409
  "A skill called &lt;name&gt; already exists; choose another name."; pass `name` to import it under another name
  (lowercase letters, numbers and dashes, at most 64).
- **Tools.** `kind: 'tool'` imports a tool into `tools/<name>/` (a folder with a `TOOL.md`). Only the Official repository
  offers tools: "Only the official repository offers tools; third-party sources offer skills." It also needs the right
  to change MCP servers and tools.

A refusal throws an `ApiError` whose `body` is a `SkillImportRefusal`: `error` (the message), `reason` (`not a GitHub
link`, `tools official only`, `no repository`, `no version`, `no skill`, `no SKILL.md`, `too large`, `bad name`,
`name taken`, `responsibility not accepted`, `github limit`, `github unreachable`) and, for some, the check. GitHub's
limit answers 429: "GitHub's limit for this server is used up (60 calls an hour without a token). Try again later."

## Add a gateway

`addGateway(aka, params)` is the console's **Pair a gateway** and `aka gateway add`: it asks `POST /api/connector/pairing`
for a one-time pairing code and the command to run on the gateway's machine. Nothing runs where your code runs; you run
the command where the gateway goes. Sign in as a person with write on **Deploy** (an API key answers 403).

```ts
import { addGateway, fromConfig } from '@agentkubeapp/core';

const aka = fromConfig();
const added = await addGateway(aka, { image: 'standard', port: 18003 });
console.log(added.docker);      // the Docker command, with the code; Podman: added.podman
console.log(added.install?.args); // the same as argv for `docker`
```

| Param | What it is |
|---|---|
| `image` | `standard`, `dev` or `slim` (also accepted alone: `addGateway(aka, 'dev')`). |
| `sandbox` | For `dev`: run it sealed with the image's seccomp profile (default `true`). `standard` is always sealed, `slim` never. |
| `port` | The port on the gateway's machine for app previews, 1024 to 65535 (default 8800). The gateway keeps 8800 inside its container; the command publishes `-p 127.0.0.1:<port>:8800` and sets the preview address to `http://localhost:<port>`. A port outside the range throws before any request: "The port is a whole number from 1024 to 65535." |
| `name`, `volume` | The container and its `/data` volume (default `agentkubeapp-gateway` for both). |
| `previousCode` | An unused code to replace with this one (the console's **Get a new code**): it stops working and the new command keeps its names. Leave it out for a further gateway. |
| `url`, `hostname`, `network`, `ref`, `seccompFile`, `replaces` | What `aka gateway install` also sends for Docker on its own machine; leave them out for another machine. |

The answer (`GatewayPairing`) has `code`, `expiresAt`, `image`, `docker` and `podman` (the text a person pastes, the
profile saved first when sealed) and `install` (the same as argv: `prepare`, `args`, and `again`, the command without the
code). At the plan's gateway limit it throws an `ApiError` with status 409.

`gatewayPairing()` is the same function under its earlier name; it keeps working.

**A key's value.** `setGatewaySecret(aka, { name, value, gateway? })` saves a value on your gateway, as the console's
**Save to gateway** and `aka gateway secrets set` do. It is locked on your machine and only that gateway can open it. It
answers `{ name, source, gateway, message }`, plus `shadowed` and `note` when the container's own `-e` value wins.
`gateway` (an id or a name) is needed only with several gateways. `gatewaySecrets(aka)` lists the names it can save.

**The address of an MCP server's key.** The key is only sent to the address its server had when the value was saved. When that
address changes, `gatewaySecrets` answers `address: { server, address, kept, confirm: true }` for the key. Show a person both,
then `setGatewaySecret(aka, { name, confirmAddress: address.address })`, signed in as an Owner or Admin. It is refused with an
API key, and when `.mcp.json` has another address by then.

**A header of an MCP server.** `addMcpServer(aka.client, { name, kind: 'http', target, header: 'Authorization: Bearer' })` writes
the key's name in `.mcp.json`; save its value next. For a header that is not a secret, send it whole with `secret: false`.

**Signing in to an MCP server's company.** A server whose company offers a sign-in has `signIn` in `GET /api/actions`: its
`state` (`needed`, `signed-in` or `ended`), the sentence, who may. `mcpSignIn(aka.client, name)` answers `{ url }`, the
company's own page, for a person to open; `mcpSignOut(aka.client, name)` ends it. Both need an Owner or Admin who signed in, not
an API key. When an agent's tool needed it, its run carries `signIn: { server, company, tool }`.

**In Azure Container Instances or Google Cloud Run.** `target` picks where the gateway runs: `docker` (the default,
today's answer), `aci` or `cloudrun`. For a cloud target the answer has no `docker`, `podman` or `install`; it has the
target's commands, built by the server, for you to run with `az` or `gcloud`:

```ts
const aci = await addGateway(aka, { image: 'standard', target: 'aci' });
console.log(aci.code);      // the one-time code: the commands ask for it
console.log(aci.commands);  // in order: ask for the code, providers, resource group, storage account, file share, az container create
console.log(aci.update);    // later: the same name and share, a new image, no code
console.log(aci.notes);     // the sandbox it gets (not sealed), no inbound, /data must persist, Azure Files and root
for (const f of aci.files ?? []) console.log(f.path); // gateway-aci.sh, gateway-aci-update.sh
```

| Field | What it is |
|---|---|
| `target` | `aci` or `cloudrun`. |
| `lead` | The line to read first ("Run these with the Azure CLI …"). |
| `commands`, `update` | The commands in order, and the update (same name and storage, a new image). |
| `files` | The same as scripts (`path`, `content`): what the console's Download and `aka gateway add --out` save. |
| `variables`, `secrets` | `AGENTKUBEAPP_URL` with its value; `AGENTKUBEAPP_PAIR` with where it is kept (never its value). |
| `notes`, `isolation` | The sandbox note, no inbound, the storage risks; `isolation` is `weak` (ACI) or `unknown` (Cloud Run), never promised `sealed`. |
| `guide` | The step-by-step guide's path in these docs. |

The code is only in `code`: the commands and files ask for it (hidden) or read `AGENTKUBEAPP_PAIR`, stop before deleting
or deploying anything when it is empty, and can be run again with a new code. Another `target` throws before any request: "Pick where the gateway runs: Docker, Azure Container
Instances or Google Cloud Run." So do `port`, `sandbox`, `network`, `hostname` and `seccompFile` with a cloud target
("port is for Docker on a machine, …"). A server that answers a cloud target with Docker's command (an older one) throws
"This server doesn’t build the commands for Azure Container Instances yet." `cloudTargetText(answer)` gives the text
`aka gateway add` prints.

Once it pairs, the gateway's row in `gatewayStatus()` has `deployMethod`: `commands` (a cloud target's printed commands)
or `docker` (Docker on a machine); gateways paired before this have none.

**Through GitHub.** With `via` (a provider id from `almProviders()`) and `alm`, the server generates the deploy files
and the workflow for each environment and opens a pull request (the console's **Deploy with GitHub**,
`aka gateway add --via github`):

```ts
const viaGitHub = await addGateway(aka, {
  target: 'aci', via: 'github',
  alm: { repo: 'acme/infra', branch: 'main', environments: ['dev', 'prod'] }, // openChange: false for the files only
});
console.log(viaGitHub.change?.url);       // the pull request
console.log(viaGitHub.setupCommands);     // once, in your cloud: the trust for this repository's environments
console.log(viaGitHub.why);               // Owner or Admin: why a protected environment's setup line is theirs to run
```

The answer adds `files`, `variables`, `secrets`, `setupCommands`, `change`, `deployId`, `why` (for an Owner or Admin, when
a protected environment needs the line that puts AgentKube.app's check on it) and `downloadWhy` (when the provider lacks
a permission, so the files come as a download instead of a pull request). Until each environment pairs,
`gatewayStatus()` lists it under `pending` (`id`, `name`, `via`, `repo`, `target`, `environments`, `deployed`, `image`,
`change`, `can`).

**Managing a gateway from elsewhere.** `gatewayDockerCommands(action, params?)` gives the `docker` commands to run on the
gateway's machine for `logs`, `start`, `stop`, `update` or `switch` (the ones `aka gateway …` prints when Docker isn't
where it runs). `params` takes `name`, `volume`, `ref`, `run` (the `docker run` argv without the code), `prepare`, `tail`
and `follow`. `gatewayDockerText()` gives the whole message.

```ts
import { gatewayDockerCommands } from '@agentkubeapp/core';

gatewayDockerCommands('logs', { tail: '50' }).commands;
// [ 'docker logs --tail 50 agentkubeapp-gateway' ]
```

## Single sign-on groups and hand-off teams

An Owner lists the directory groups whose members may fill teams; a team is then linked to one of them. The console,
`aka sso groups` / `aka teams` and these functions call the same routes.

```ts
import { addSsoGroup, ssoGroups, saveHandoffTeam, handoffTeams, setupSteps, ssoRedirectUri, copySegments } from '@agentkubeapp/core';

// the server looks the group's name up in the directory when none is sent (as the console's search shows it);
// if the lookup fails the group is still added, by its id, and its name is filled in later when the list is read
const { groups } = await addSsoGroup(aka.client, 'entra:99999999-8888-7777-6666-555555555555');
console.log(groups.map((g) => g.name ?? g.ref));

// link a team to that group: its members now come from the group at each sync (typed members are not used)
const team = (await handoffTeams(aka.client)).teams.find((t) => t.id === 'approvers')!;
await saveHandoffTeam(aka.client, 'approvers', { ...team, membersFrom: 'entra:99999999-8888-7777-6666-555555555555' }, false);
// null (or '') removes the link; the members sent become the team's typed members again
await saveHandoffTeam(aka.client, 'approvers', { ...team, membersFrom: null }, false);
```

- `membersFrom` is `<directory>:<group id>`; anything else is refused (`422`) with the same words as the console and the
  CLI (`membersFromProblem()` checks it before sending). Left out, the team's link stays as it is. Only a group the
  Owner listed gives members: the sync refuses any other.
- `setupSteps(provider, ssoRedirectUri(base))` returns the provider's set-up steps; a step's `copy` lists the values to
  copy exactly (the redirect URI, a permission's name). `copySegments(line, step.copy)` splits a detail line into plain
  text and those values, so you can style them.

### Organization groups linked to a directory group, and project roles

An organization group can take its members from an allowed Entra group, and a group or a person can hold roles on one
project. `aka groups` / `aka project <name> team` and these functions call the same routes.

```ts
import { createGroup, linkGroup, syncGroups, projectRoles, setProjectRole, removeProjectRole } from '@agentkubeapp/core';

// a group whose members come from the directory (synced every 15 minutes and at each sign-in; read only here)
const { group, sync } = await createGroup(aka.client, { name: 'Approvers', membersFrom: 'entra:99999999-8888-7777-6666-555555555555' });
// link an existing group, or unlink it (null: its members stay, typed from then on)
await linkGroup(aka.client, 'release-managers', 'entra:99999999-8888-7777-6666-555555555555');
await linkGroup(aka.client, 'release-managers', null);
// the linked groups (or one) take their directory group's members now
const { groups, changed } = await syncGroups(aka.client);

// roles on one project: a person, a group, or entra:<id> (the group linked to it, made when there is none)
await setProjectRole(aka.client, 'support', { subjectType: 'group', subject: 'entra:99999999-8888-7777-6666-555555555555', roles: ['qa'], environments: ['prod'] });
const { roles } = await projectRoles(aka.client, 'support');
await removeProjectRole(aka.client, 'support', 'person', 'ana@example.com');
```

| Function | Route | What it does |
|---|---|---|
| `linkGroup(client, id, membersFrom)` | `PATCH /api/org/groups/:id` | Link a group to `entra:<id>`, or unlink it (`null`). |
| `syncGroups(client, id?)` | `POST /api/org/groups/sync` | The linked groups (or one) take their directory group's members now. |
| `projectRoles(client, project)` | `GET /api/org/projects/:project/roles` | Who holds roles on a project: people and groups, with their environments. |
| `setProjectRole(client, project, { subjectType, subject, roles, environments? })` | `PUT /api/org/projects/:project/roles` | Give a person or a group roles on one project (`environments`: `[]` or left out = all). |
| `removeProjectRole(client, project, subjectType, subject)` | `DELETE /api/org/projects/:project/roles/:type/:subject` | Take them away. |

- Only a group the Owner listed (`addSsoGroup`) may be linked; any other is refused (`403`). A linked group's members
  can't be edited (`409`); change them in the directory or unlink the group.
- `createGroup`'s `members` and `roles` are optional with `membersFrom`: without roles, the group gives roles only on the
  projects it is added to.
- Nobody gives roles to a group they are in: for a linked group the directory group's members count, and when the
  directory can't be asked the grant is refused (`503`), never guessed.

## Deploy a gateway through GitHub (ALM providers)

The console's **Settings › Deployment & Pipelines** and gateway card, `aka alm` and `aka gateway deploy` call the same
routes. A provider is a string from the server's list (GitHub today); its name and words ("pull request", "workflow")
come from that list, so your code never hard-codes one. Step by step: [Deploy a gateway with GitHub](../guides/deploy-gateway-with-github.md).

```ts
import { almProviders, almConnectUrl, deployGateway, gatewayDeploy, deployFinished, fromConfig, ApiError, DeployRefusedError } from '@agentkubeapp/core';

const aka = fromConfig(); // signed in as a Release manager
const { providers } = await almProviders(aka);            // [{ id: 'github', name: 'GitHub', connected, permissions, … }]
if (!providers.find((p) => p.id === 'github')?.connected) console.log('Open:', await almConnectUrl(aka, 'github'));

try {
  let run = await deployGateway(aka, 'acme-prod', { env: 'prod' });
  console.log(run.status, run.url);                       // 'waiting_for_approval', the provider's run page
  while (!deployFinished(run)) run = await gatewayDeploy(aka, 'acme-prod', run.id);
} catch (e) {
  if (e instanceof DeployRefusedError) console.error(e.status, e.refusal, e.message); // 403 'builder_cannot_deploy' …
  else throw e;
}

// an Owner or Admin skips AgentKube.app's author rule (never the provider's reviewers) with a reason; audited
await deployGateway(aka, 'acme-prod', { env: 'prod', override: { reason: 'Hotfix OPS-311' } });
```

| Function | Route | What it does |
|---|---|---|
| `almProviders(aka)` | `GET /api/alm/providers` | Every provider: `connected`, `account`, `permissions` (`needed`, `granted`), `deployTargets`, `words`. |
| `almConnectUrl(aka, provider, { returnTo? })` | `POST /api/alm/:provider/connect` | The page that installs the AgentKube.app App or accepts its new permissions; open it in a browser (Owner, Admin). `returnTo`: where the provider sends the browser back. |
| `disconnectAlm(aka, provider)` | `DELETE /api/alm/:provider` | Disconnect the organization: it stops deploys through the provider only (Owner, Admin; audited). |
| `almIdentity(aka, provider, { member? })` | `GET /api/alm/:provider/identity` | Your account linked at the provider: `{ provider, member, linked, login?, providerUserId?, linkedAt? }`; with `member`, an Owner or Admin reads that member's. Providers that link accounts show `identity: true` in `almProviders`. |
| `linkAlmIdentity(aka, provider)` | `POST /api/alm/:provider/identity` | `{ url, expiresAt }`: the provider's sign-in page that links your account. Open it once, before `expiresAt`, in a browser signed in to AgentKube.app as you; then `almIdentity` shows it linked. The sign-in is used only to read your user id and username; the token is discarded, none is kept and no new access is granted (audited). |
| `unlinkAlmIdentity(aka, provider, { member? })` | `DELETE /api/alm/:provider/identity` | Unlink your account; with `member`, an Owner or Admin removes that member's link. Answers `{ ok, removed, member }` (audited). |
| `gatewayStatus(aka)` | `GET /api/connector` | The gateways; each row may carry `deployCan`, `pendingDeploys`, `updatedOutside`, `deployMethod` and `via`. |
| `deployGateway(aka, name, { env, via?, to?, override? })` | `POST /api/connector/:id/deploy` | Start deploy: AgentKube.app sets the pairing code and starts the provider's run. `name` is the gateway's id (or its first 12 characters), its name in gateways.yaml or its label. Answers the `GatewayDeploy`, plus `commands` (on an unprotected environment where the provider may not set the secret or start the run: the lines to run, in order; never on a protected one) and `why` (for an Owner or Admin, with the setup line that puts AgentKube.app's check on a protected environment). |
| `gatewayDeploys(aka, name)` | `GET /api/connector/:id/deploys` | The gateway's deploys, newest first. |
| `gatewayDeploy(aka, name, deployId)` | `GET /api/connector/:id/deploys/:deployId` | One deploy, to follow it; `deployFinished(d)` is true once it is online, failed or refused. |
| `updateGateway(aka, name, { via?, to?, environment? })` | `POST /api/connector/:id/change` | Update the way it was deployed: `change` (the provider's pull request) or `commands` to run. Absent `to`: the latest. |
| `rollbackGateway(aka, name, { via?, environment? })` | `POST /api/connector/:id/change` | Back to the version before its last update. |

A refusal answers 403 `{ error, refusal, commands? }` and throws `DeployRefusedError`, an `ApiError` whose `refusal` is
the code (`DEPLOY_REFUSALS` lists them):

| Code | When |
|---|---|
| `not_release_manager` | not an Owner, Admin or Release manager in that environment |
| `builder_cannot_deploy` | whoever wrote or opened the change can't start it |
| `override_needs_reason`, `override_not_allowed` | an override without a reason, or not from an Owner or Admin |
| `not_connected`, `permission_missing` | the provider isn't connected, or lacks a permission (`commands`: how to do it by hand) |
| `via_required` | more than one provider is connected: pass `via` |
| `no_required_reviewers` | a protected environment has no required reviewers at the provider |
| `reviewers_unchecked` | the provider couldn't say whether it has them |
| `commit_unreadable` | the base branch couldn't be read, so no run could be tied to the deploy |
| `cannot_start_run` | the provider's App may not start the run on a protected environment (no hand-run fallback there) |
| `identity_not_linked` | on a protected environment, link your account at the provider first: `linkAlmIdentity`, Settings › Profile › Link GitHub, `aka github link` |

`message` is the same text the console and the CLI show (all of them: [Refusals](../guides/deploy-gateway-with-github.md#refusals)).
`deployRefusalOf(e)` reads the code from any error (undefined when there is none). Start deploy needs Owner, Admin or
Release manager on every environment; on a protected environment, updates and the pairing code need them too. An
override skips only the author rule and is recorded with its reason.

## Audit log and protected environments

```ts
import { audit, auditExport, protectEnvironment, unprotectEnvironment } from '@agentkubeapp/core';
import { writeFileSync } from 'node:fs';

const page = await audit(aka, { action: 'gateway.deploy.override', from: '2026-12-01', limit: 50 });
for (const r of page.records) console.log(r.at, r.actor, r.action, r.surface, r.environment, r.reason);
// page.cursor: pass it as { cursor } for the next page

writeFileSync('audit.xlsx', await auditExport(aka, { gateway: 'acme-prod' })); // Export to Excel, the same filters

await protectEnvironment(aka, 'staging');   // Owner or Admin
await unprotectEnvironment(aka, 'staging'); // the Owner only
```

| Function | Route | What it does |
|---|---|---|
| `audit(aka, query?)` | `GET /api/audit` | One page of records, newest first; filters `from`, `to` (ISO times), `actor`, `action`, `gateway`, `project`, `limit`, `cursor`. Owner and Admin. |
| `auditExport(aka, query?)` | `GET /api/audit/export?format=xlsx` | The same records as an Excel workbook: its bytes (`Uint8Array`). |
| `protectEnvironment(aka, name)` · `unprotectEnvironment(aka, name)` | `PUT /api/org/environments/:name/protected` | The Protected switch on (Owner or Admin) and off (the Owner only), on a self-hosted runtime. On by default for prod, production, prd and live names and tags (`isProtectedEnvironment(env)` tells). Audited. |

On AgentKube.app (hosted) the switch is `protected: true|false` in `environments/<name>.yaml` in the organization
repository: both functions throw an `ApiError` (400) whose message says which file to edit ("Set `protected: true` in
environments/staging.yaml to protect staging."), and `protectedFileHint(env, on)` gives the same hint from an
environment's definition (`protectedEditable: false`, `protectedFile`).

Each audit record is `{ id, at, actor, roles?, action, surface?, provider?, gateway?, project?, environment?, reason?,
detail? }`; `surface` is `console`, `cli`, `sdk`, `alm` (the provider) or `system`. The workbook's columns: When (UTC),
Who, Roles, What, From, Environment, Gateway, Project, Reason, Detail, Id.

## Roles per environment, SSO default role, project repository

A role grant may name environments (empty: all of them). The functions take the client, as the other organization calls.

```ts
import { setMemberRoles, createGroup, updateGroup, setSso, connectProjectRepository } from '@agentkubeapp/core';

await setMemberRoles(aka.client, 'priya@example.com', ['release-manager'], { environments: ['prod'] });
await createGroup(aka.client, { name: 'approvers', members: [], roles: ['release-manager'], environments: ['prod'] });
await updateGroup(aka.client, 'g1', { roles: ['builder'], environments: [] }); // [] = every environment
await setSso(aka.client, { join: true, defaultRole: 'none' }); // people who join by SSO get no organization role
await connectProjectRepository(aka.client, 'support', { github: { owner: 'acme', repo: 'support-agents' } });
```

- `setMemberRoles(client, email, roles, { environments })`: `PATCH /api/org/members/:email`; a string in place of the
  options is the organization, as before.
- `createGroup(client, { name, members?, roles?, membersFrom?, environments? })` and `updateGroup(client, id, { environments })`:
  `POST` and `PATCH /api/org/groups` (`membersFrom`: see the linked groups above).
- `setSso(client, { defaultRole: 'none' })`: `PUT /api/org/sso`, an Owner only.
- `connectProjectRepository(client, slug, { github })`: `PUT /api/projects/:slug/repo` (the same as
  `connectProjectRepo`). For `'default'` it changes the organization's own repository (hosted, the organization's Owner):
  it answers `question` and changes nothing; send it again with `confirm: 'copy'` or `'theirs'`, as the question says.
- `projectRepoChoices(client, slug)`: `GET /api/projects/:slug/repo/choices`. Hosted with GitHub, each choice has its
  `account`, and `github` holds what the console shows under the list: `add.url` (GitHub's page to share another
  repository; then ask again), `other` (the page to use another GitHub organization, Owner only) and each account's
  `problem`, if any. `projectRepo(client, slug)` gives `line.problem` when GitHub took the project's repository away.

### Re-check agent access every

How long AgentKube.app remembers that a person may use an agent (console chats, widget, SDK, CLI, AI apps) before it
checks again: every call (`0`), or 5, 15 (the default) or 60 minutes. Removing a member, changing a role, making an agent
private or changing project access takes effect at once. The console's **Settings** › **Organization** and
`aka org access-check` show and change the same setting.

```ts
import { accessView, setAccessCheckEvery, ACCESS_CHECK_MINUTES, ACCESS_CHECK_DEFAULT } from '@agentkubeapp/core';

const view = await accessView(aka.client);
console.log(view.access_check_minutes ?? ACCESS_CHECK_DEFAULT); // 0, 5, 15 or 60
await setAccessCheckEvery(aka.client, 5);                        // Owner or Admin
```

- `accessView(client)`: `GET /api/access`; the setting is `access_check_minutes`.
- `setAccessCheckEvery(client, minutes)`: `PUT /api/access/agent-check`, an Owner or Admin. `minutes` is one of
  `ACCESS_CHECK_MINUTES` (`0`, `5`, `15`, `60`; `isAccessCheckMinutes(v)` tells); it answers the access view again.

### Connected apps

AI apps (Claude, Claude Code, Codex, ChatGPT, GitHub Copilot, Microsoft Copilot Studio) sign in as a person and act with
that person's role, narrowed by the scopes they asked for. The console's **Settings** › **Models and providers** › **Connected apps** and `aka org apps` call the same
routes.

```ts
import { connectedApps, revokeConnectedApp, aiAppsAllowed, setAiAppsAllowed } from '@agentkubeapp/core';

const { apps } = await connectedApps(aka.client);           // { all: true }: everyone's (Owner or Admin)
for (const a of apps) console.log(a.app, a.scopes, a.last_used);
await revokeConnectedApp(aka.client, apps[0].id);           // it stops working right away

const { allowed, scopes_allowed } = await aiAppsAllowed(aka.client);
await setAiAppsAllowed(aka.client, true, ['agents:read', 'account:read']); // Owner
```

| Function | Route | What it does |
|---|---|---|
| `connectedApps(client, { all? })` | `GET /api/oauth/apps` | Your connected apps (`all`: everyone's in the organization, an Owner or Admin). Answers `{ apps, mcp_url?, allowed, scopes_allowed, … }`; each app is `{ id, app, client_id, client_host?, scopes, connected, last_used, email?, role? }`. |
| `revokeConnectedApp(client, id)` | `DELETE /api/oauth/apps/:id` | The app stops working right away (your own; an Owner or Admin: anyone's). Answers `{ revoked: { id, app, email } }`. |
| `aiAppsAllowed(client)` | `GET /api/org/ai-apps` | Whether people may connect AI apps: `{ allowed, scopes_allowed, set_by?, set_at?, owners?, can_change?, connections?, people? }`. |
| `setAiAppsAllowed(client, on, scopes?)` | `PUT /api/org/ai-apps` | An Owner turns AI apps on, with the scopes apps may ask for (`OAUTH_SCOPES`, `isOAuthScope(s)`), or off: every connection is revoked. Answers `{ allowed, scopes_allowed, removed?, people? }`. |

## Edge runtimes (Cloudflare Workers)

`@agentkubeapp/core/fetch` is the same SDK for runtimes without Node.js modules: Cloudflare Workers, Deno, Bun, edge
functions. It exports the same `AgentKubeApp` class, `Client` and `ApiError` as the main entry and the functions in the
table below, with the same types; it uses only the global `fetch`, `TextDecoder` and web streams, and signs in with an API key (`token`).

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
| `conversationFileList`, `conversationZip`, `getFile`, `getBytes` | A conversation's files, all of them as one zip, and their bytes |
| `inboxList`, `inboxItem`, `INBOX_FILTERS`, `isInboxFilter` | The Inbox as a person (`as`, their email) and its filters; decide with `aka.decide(id, as, decision, note?)` |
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

## A2A (Agent2Agent)

An agent whose file says `a2a: true` answers the open A2A protocol ([A2A](../guides/a2a.md)). From the SDK, on the same routes as the console and the CLI:

```ts
import { a2aCard, agentA2a, setAgentA2a, callA2aTool } from '@agentkubeapp/core';

await setAgentA2a(aka, 'quotes', true);        // a2a: true in agents/quotes.md (Steps › Save); false removes it
console.log(await agentA2a(aka, 'quotes'));     // true
const card = await a2aCard(aka, 'quotes');      // the Agent Card (an ApiError 404 while A2A is off)
console.log(card.supportedInterfaces[0].url);   // the JSON-RPC endpoint partners call with an API key

// call another organization's A2A agent through a tool of kind a2a (tools/partner-quotes/TOOL.md)
const r = await callA2aTool(aka, 'partner-quotes', 'Quote a 20ft container to Rotterdam');
if (r.result?.state === 'input-required') await callA2aTool(aka, 'partner-quotes', 'Rotterdam, Maasvlakte', r.result.task);
```

## Webhooks

`verifyWebhook({ body, headers, secret })` checks a delivery your endpoint received: the signature, the replay window
and the body. It answers `{ ok: true, event }` or `{ ok: false, error }`. To manage endpoints, use `webhooks`,
`addWebhook`, `updateWebhook`, `removeWebhook`, `rotateWebhookSecret`, `testWebhook`, `webhookDeliveries`,
`webhookDelivery` and `redeliverWebhook`. They are also exported from `@agentkubeapp/core/webhooks`. See
[Webhooks](../guides/webhooks.md).

## The full API

The class covers the common calls: `health`, `me`, `revokeToken`, `projects`, `project`, `createProject`, `agents`,
`schedules`, `setSchedule`, `putFile`, `applyFile`, sessions and chat (`createSession`, `sendMessage`, `answerApproval`,
`stop`, `run`, `chat`), the builder, `inbox`, `pick`, `decide`, `knowledge`, `indexSource`, `environments` and
`widgetToken`. The package also exports one function per area (conversations, inbox, knowledge, skills, tools, models,
deploy, tests, policy, Gallery and more). Each takes the client and calls one route.

The package has these entries:

| Import | What it is |
|---|---|
| `@agentkubeapp/core` | The class, `fromConfig()`, the CLI's sign-in and every function above (Node.js). |
| `@agentkubeapp/core/fetch` | The edge-safe subset ([Edge runtimes](#edge-runtimes-cloudflare-workers)). |
| `@agentkubeapp/core/http` | The API layer the SDK is built on: `routes` (every route written once, each taking a client), the shared answer types, `ApiError` and the event-stream reader. No Node.js module. |
| `@agentkubeapp/core/webhooks` | The webhook calls and `verifyWebhook` ([Webhooks](#webhooks)). |
| `@agentkubeapp/core/sign` | The CLI's request signing (`signCliRequest`, `checkCliRequest`). |

- Every `/api/*` route, body and event: [`public/reference/runtime-api.md`](../public/reference/runtime-api.md).
- The `aka` command for each: [CLI reference](cli.md).
- The `/v1` Platform API (organizations, licences, runtimes): [Platform API reference](platform-api.md).

## Related

- [API overview](api.md)
- [Platform API reference](platform-api.md)
- [CLI reference](cli.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
- [Cloudflare Workers and other edge runtimes](../guides/cloudflare-workers.md)
