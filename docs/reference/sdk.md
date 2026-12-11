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
waiting. To send files with a message, pass `files: [{ name, type, data }]`, with `data` in base64.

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
