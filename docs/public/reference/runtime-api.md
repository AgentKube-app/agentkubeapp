# HTTP API

AgentKubeApp's `/api/*` routes: what the SDK (`@agentkubeapp/core`), the `aka` CLI and the widget call. Served by AgentKube.app (the CLI's default base is `https://agentkube.app/console`), or by the enterprise runtime when self-hosted (port `4000` by default). "The runtime" below means whichever serves them. JSON unless noted. All paths are relative to the agent folder. Sign-in: see "Sign-in" below. The CLI's command for each route: `docs/reference/cli.md`.

**Every route, written once.** `@agentkubeapp/core/http` exports `routes`: one function per route (the method, the path and, where it is fixed, the body), each taking a `Transport` (`createFetchTransport`, or the SDK's `Client`) and the answer's type. The SDK's own functions (`addSkill`, `skillList`, `toolsView`, …) wrap them. The function for a route is named beside it below where it helps, as `routes.<name>`.

**CORS.** Routes are same-origin except `/api/sessions` and `/api/sessions/*`, which answer any origin (`Access-Control-Allow-Origin: *`, methods GET, POST, OPTIONS, headers `content-type`, `accept`) so the chat widget works on the customer's website. The builder key's routes (the builder chat, what `<agent-builder>` reads, its Create and Apply) answer another site only while the organization embeds the builder (`access.embed_builder`, `aka keys embed on`): only its allowed origins (exact or `https://*.example.com`, never `*`), only with a signed-in person's builder token (an API key from a page answers 403), never with credentials; a preflight from any other origin answers 403. See `widget.md` "Embedding the builder on your site".

## Folder and files
- `GET /api/folder[?view=org|project]` → `{ root, tree: [{ path, kind: 'file'|'dir', children? }] }` (`routes.folder`)
- `GET /api/files/{path}` → `{ path, content, mtime }`; `?view=1` adds how the file is shown; `?preview=1[&entry=]` answers a `ViewAnswer` (`kind`, `link`, `download`, …; `entry`: a file inside a zip)
- `PUT /api/files/{path}` body `{ content, message? }` → `{ path, mtime, diagnostics }` (validates agent files before writing; writes anyway, returns diagnostics)
- `POST /api/files/apply` body `{ path, diff?, content?, message? }` → applies a unified diff or replaces content; returns `{ path, content, diagnostics }`
- `DELETE /api/files/{path}`

## Projects
An organization has several projects, each a folder `projects/<slug>/` with `project.yaml` and `requirements.md`; the default project (`default`) holds every agent no other project lists. A call names its project with the `x-agentkubeapp-project` header (or `?project=`); lists then show only that project's items, and an item of another project answers 404. Without it, lists show every project the caller sees.
- `GET /api/projects` → `{ projects: [{ slug, name, type, requireApproval, default, created, agents, environments, channels, files }], default, canCreate }`: the projects the caller sees (a project role shows that project; an organization role that reads project work shows all). The first call writes the default project's files when they are missing.
- `GET /api/projects/{slug}` → `{ project }`
- `POST /api/projects` `{ name, type: requirements|steps|workflow|prompt|task, requireApproval?, agent, start?: empty|example }` → 201 `{ project, files, open: requirements|build, agent }`: writes `project.yaml`, `requirements.md` and the first agent's file. The organization's Owner or Admin only.
- `PATCH /api/projects/{slug}` `{ name?, type?, requireApproval?, environments?, agents?, repo? }` → `{ project }`: Team write on that project (a Project manager runs theirs).
- `GET /api/projects/{slug}/requirements` and `PUT /api/projects/{slug}/requirements` body `{ text, message? }`: the project's `requirements.md`.
- `GET /api/projects/{slug}/repo` → `{ project, stored: organization|own, repo?, label?, source?: config|api, where }`: where the project's files are kept. Hosted, `line` and `organization` name the project's and the organization's repository, with `repository.lastCommit` `{ sha, url }`: the newest commit AgentKube.app has read or saved on its branch, left out when not known. `GET /api/projects/{slug}/repo/choices`: the repositories it may be connected to. Hosted with GitHub, each has its `account`, and `github` gives the accounts, GitHub's page to add a repository (`add.url`) and the page to use another GitHub organization (`other`, Owner only).
- `PUT /api/projects/{slug}/repo` → `{ ok, project, stored: own, repo, label, source }`: keep the project in its own repository. Self-hosted the body is `{ dir }`, the absolute path of the repository's checkout on the runtime, which must be under `AGENTKUBEAPP_PROJECT_REPOS_ROOT` (unset: refused, 409; `AGENTKUBEAPP_PROJECT_DIRS` still points projects as configuration); hosted it is `{ github: { owner, repo, branch?, dir? } }` (the organization's GitHub App installation; the organization must be linked to GitHub first). With `move: true` (the SDK's `routes.connectProjectRepo` always sends it) the project's files move there. A Project manager or Developer of the project, or the organization's Owner or Admin. For the `default` project, hosted: change the organization's own repository, the organization's Owner only, never an AI app. Without `confirm` it answers `{ ok: false, question }` and changes nothing; `confirm: "copy"` copies every file there in one commit, checks it and then switches, `confirm: "theirs"` uses the agent files that are there already. Saves are refused while it runs. Refused: the default project (self-hosted), the organization's own repository or a folder inside it, another project's repository, and a repository defining an agent, skill, tool or knowledge source name the organization uses already (409; names are unique across the organization).
- `DELETE /api/projects/{slug}/repo[?move=1]` → `{ ok, removed }`: the project reads the organization repository's `projects/{slug}/` again (`move=1`: its files move back first). Same roles.
- A move answers `moved.goLive`: the project's environments and go-live files it took along (paths in the project repository). While a move runs, a write to the organization's `knowledge.yaml` or `teams.yaml` (or the moving project's) answers 409 `{ error: "a project move is in progress …", moving, path }`; try again when it is done. The move checks its copy by reading the commit back from the remote repository (GitHub), not the runtime's working copy.

**Environments and go-live per project.** The organization repository keeps the shared infrastructure targets in `environments/<name>.yaml` (also the default project's environments; on AgentKube.app hosted, `protected: true|false` there is the environment's Protected switch), the default project's `golive/<env>.yaml` and `channels.yaml`, and the brand, allowed domains and keys (`harness/`, `runtime.yaml`). Every other project keeps its own under `projects/{slug}/` (its repository's root once it has one): `environments/<env>.yaml` (`uses: <shared target>` runs it on one of the organization's targets; its own keys win), `golive/<env>.yaml` (`widget`, `hosted_page`, `agents`) and `channels.yaml`; `widgets/<agent>/` stays with each agent. A project with no environments of its own uses the shared targets (only those its `project.yaml` `environments:` lists, when it lists some). These files are Deploy, Go live and Channels in the roles matrix, in a project as in the organization.
- `GET /api/environments` → `{ current, environments, scope: project|organization, project?, listed? }`: the current project's (the `x-agentkubeapp-project` header; none: the default project's). `?scope=org` lists the organization's shared targets.
- `GET /api/golive` → `{ project, scope, environments: [{ name, path?, uses?, golive: { environment, path, widget, hostedPage, agents, ignored } | null }], channels: [{ type, agent?, binding?, direction?, secret?, from }], ignored }`: the current project's go-live per environment and its channel bindings (its `channels.yaml` and `project.yaml` `channels:`). Never another project's file; an entry naming another project's agent is dropped and listed in `ignored`. `secret` is the reference as written, never a value. `?view=1&origin=<address>[&agent=]` adds the snippets, the hosted link and the base per environment (`routes.goLiveView`).

A project with its own repository is shown at the same paths as before: that repository's `agents/`, `skills/`, `tools/`, `knowledge/`, `tests/`, `files/` and `widgets/` at those paths, the rest of its root (`project.yaml`, `requirements.md`, `knowledge.yaml`, `.agentkubeapp/policy/grants.yaml`, and its own `environments/`, `golive/` and `channels.yaml`) under `projects/{slug}/`. A file of the project the repository does not have yet is read from the organization repository's `projects/{slug}/`; writes go to the repository that holds the file, and a new agent, skill, tool, test or knowledge file made from the project (the `x-agentkubeapp-project` header) goes to the project's repository. Organization files (`AGENTS.md`, `runtime.yaml`, `providers.yaml`, `.mcp.json`, `teams.yaml`, `knowledge.yaml`, the policy) stay in the organization repository; MCP servers come from the organization's `.mcp.json` for every project. Self-hosted, `AGENTKUBEAPP_PROJECT_DIRS` (`slug=/path,other=/path`, or a JSON object) points projects at checkouts as configuration; pointers set through the API are kept in `.agentkubeapp/project-repos.json` in the organization folder (local state, never committed). Hosted, the pointers are part of the organization's record.

## Agents
- `GET /api/agents` → `[{ name, path, description, type, steps, diagnostics, mtime, access, accessTeams? }]`
- `GET /api/agents/{name}` → `{ parsed: AgentFile, access, accessTeams?, diagnostics, raw, lastChange: { file, by?, version?, at }, delete, runtime? }`. `delete` says whether the caller may delete it, with the confirmation's words; `runtime` is the runtime line when the agent does not run on AgentKubeApp's own.
- `access` is `'public' | 'signed-in' | 'members' | 'teams'` (the file's `access:`, `public` when absent, `members` for `private`) and, for `teams`, `accessTeams: string[]`. An agent that is not public refuses whoever its level does not let in: create 403 (`private: true, access: <level>`), a message or approval answer 401 with `expired: true` once a signed user's token has lapsed (see `widget.md` "Who may talk to an agent").
- `DELETE /api/agents/{name}[?keepMemory=1][&keep=sessions]` → `{ ok, keptMemory, memoryArchive?, keptSessions, sessionsRemoved, inboxClosed }`: removes `agents/<name>.md` and `agents/<name>/` (instructions, memory), its conversations (and their files) and its Inbox items. `keep=sessions` keeps the conversations and Inbox items. With `keepMemory=1` the memory (the `memory/` folder, or the agent's rows in the memory database) is archived under `<name>@deleted-<time>` (returned as `memoryArchive`; an agent that remembers nothing gets none), so a new agent with the same name starts empty; when the archive cannot be made the agent is not deleted (503 `{ error, code: 'memory_archive_failed' }`, nothing removed). There is no restore route; the archive stays in the memory store under that key. Pending memory proposals for the agent are dismissed. 404 for an unknown agent.
- `GET /api/agents/{name}/steps` and `PUT /api/agents/{name}/steps` (the steps as a whole: `aka agent <name> steps set`).
- `GET /api/agents/{name}/knowledge` (the sources it reads and those it could attach); `POST /api/agents/{name}/knowledge/attach` and `/detach` body `{ source }`.
- `GET /api/agents/{name}/schedules`; `POST /api/agents/{name}/schedules/{id}/pause` and `/resume`.
- A2A (Agent2Agent 1.0, an agent whose file says `a2a: true`; off: 404 on both): `GET /api/agents/{name}/agent-card.json` → the A2A Agent Card (any caller who may read Agents, an API key included); `POST /api/agents/{name}/a2a` → JSON-RPC 2.0 (`SendMessage`, `SendStreamingMessage` as server-sent events, `GetTask`, `CancelTask`; header `A2A-Version: 1.0`), an API key with the `api` scope only (anyone else 401 with `WWW-Authenticate: Bearer`). A task is a conversation with `source: a2a` and, once canceled, `canceled: <time>`. See `../../guides/a2a.md`.
- `GET /api/agents/{name}/packages` (the packages its tools installed on your gateway); `DELETE /api/agents/{name}/packages/{tool}` (the next run installs them again).

## Sessions (talk to a customer agent: the SDK, `aka agent <name> chat|run`, the widget)
- `POST /api/sessions` body `{ agent, source? }` → 201 `{ id, agent, step: 1, captured: {}, source?, tagLine, … }`. `source` names where the session came from (`widget`, `chat`, `preview`); see the Go live section. Run in your chat: with `settings: { model: 'caller' }` the conversation is played by the caller's own model (no model call on AgentKube.app); its source is the caller's client (`ai-app`, `cli` or `sdk`, never the body's), its user the caller, and the answer adds `conversation`, `setup: { title, type, steps, skills, tools, knowledge }` and `note`. With `ifOpen: 'ask'` too (and no `parent`), when the caller has a chat with this agent open, or with an agent whose team has it, nothing is created → 200 `{ created: false, open?: { conversation, app, updated, last? }, lead?: { conversation, agent, app, updated } }`; another value answers 400.
- `GET /api/sessions?source=use|schedule[&agent=]` → `{ sessions }` (a signed-in member only; 401 otherwise). `?tag=use|test|schedule|public|suite[&agent=][&environment=]` lists by tag instead. `?view=1` lists both sources, each with its row, and takes the filters `src`, `from`, `env`, `status`, `date`, `q`.
- `GET /api/sessions/{id}[?view=1]` → `{ id, agent, step, captured, source?, status: 'active'|'waiting_human'|'ended'|'resolved', transcript: Message[], trail: Hop[], workers, waitingWorker }`
- `DELETE /api/sessions/{id}`
- `POST /api/sessions/{id}/messages` body `{ text, files? }` → `text/event-stream` of Events (below). `files` are `{ name, type, data }` (base64). While the session is `waiting_human` the text is appended to the transcript for the person handling it and the stream returns only `state` and `done`; no model call is made. Run in your chat: body `{ text, role: 'user'|'assistant' }` on a conversation whose model is `caller` saves that turn → 201 `{ ok: true }` (no model call); without `role` such a conversation answers 409, and `role` on any other conversation answers 400.
- `POST /api/sessions/{id}/approval` body `{ id, approve: boolean, note? }` → `text/event-stream`, as a message: the answer to an `approval_needed` event (Run / Skip, Approve / Change).
- `GET /api/sessions/{id}/events` → a long-lived `text/event-stream` subscription (keepalive comment every 10 s, closes when the client disconnects) that receives `human` and `handback` events while a person handles the session.
- `POST /api/sessions/{id}/stop` → `{ ok: true, wasRunning: boolean }`. Aborts the session's in-flight turn: the model request is cancelled through the adapter's signal and the open stream ends with `stopped`, `turn_summary`, `state`, `done`. No routing is applied. `wasRunning: false` when no turn was in flight.
- `POST /api/sessions/{id}/reset` body `{ step? }`. The conversation starts again at `step` (else 1): facts, transcript, trail, files and worker state are cleared; the session's worker sessions are deleted.
- `PATCH /api/sessions/{id}/settings` body `{ model?, effort?: low|standard|high, mode?: auto|manual|plan, folder? }`: this conversation's settings (`null` clears one; unset means the agent's own). `GET /api/models` lists the models in providers.yaml to choose from.
- `GET /api/sessions/{id}/context` (the token counts so far; a conversation whose model is `caller` adds `setup`, `note` and `pending`, the agent tools decided since its last saved turn) and `POST /api/sessions/{id}/context/clear` body `{ what: results|files|transcript|all }`.
- Files: `GET /api/sessions/{id}/files` (every file, newest first); `GET /api/sessions/{id}/files/{name}` (inline for images and PDFs, a download otherwise); `GET /api/sessions/{id}/files/{name}/view[?entry=]` (a `ViewAnswer`); `GET /api/sessions/{id}/files.zip` (made on the spot, never saved); `POST /api/sessions/{id}/files/{name}/save` body `{ path? }` (save to the repository); `POST /api/sessions/{id}/files/delete-unsaved`.
- Signed-in users (widget, hosted chat, preview): `POST /api/sessions` also takes `token` (a widget token, below); the session then carries `signedUser: { email, until }` (returned by create and `GET`). 401 for a bad or expired token, 403 when the token does not cover the agent, 400 on other sources. `POST /api/sessions/{id}/identify` body `{ token }` → `{ ok, signedUser }` signs the session again with a fresh token; 409 when the session is signed by another user.
- `POST /api/widget/tokens` body `{ email, agents?, ttl?, audience? }` → 201 `{ token, email, agents, expires, ttl, audience }` (`cache-control: no-store`). `audience` is `widget` (the default) or `builder` (a token for the embedded builder, below); a token used where its audience does not open is refused (the builder answers 401, the widget's and every other route 403). For an `api` (or `full`) key, from your server, for any email (a `builder` audience only with the key's builder sign-in switch on, and never for an Owner or Admin: see "The embedded builder" below); or a signed-in member with Go live write, for their own email only, either audience (403 `{ error: 'forbidden', message }` for anyone else's). `ttl` is minutes, 5 to 15 (default 10). The token (`awt_…`) is HMAC-signed, bound to the organization and the agents, and dies with its key; a member's own token records them and dies when they are removed or lose Go live write, and a key's token for a member dies when that member is removed (checked on every use, where the runtime knows its members: hosted, or a licensed self-hosted runtime). As `Authorization: Bearer awt_…` a widget token reaches only the Inbox list, item, pick and decision routes, acting as `email` (see `widget.md` "Signed-in users").

Worker sessions (children with `parentId`) are deleted when the parent ends or resolves. They are not listed by the sessions routes.

`Message` is `{ role: 'user'|'assistant'|'human', text, agent?, name?, ts }`. `human` turns are replies a person wrote from the Inbox; `name` is their display name (derived from the email). The engine shows the model a human turn on the agent's side of the history, labelled as a person's words.

## Inbox (handoffs and approvals waiting for a person)

Who is asking: a signed-in person is themselves (an `as` naming anyone else answers 403); an API key acts for the person named by `?as=<email>` or a body field `as` (400 without one); a widget token acts as its user. On a runtime with sign-in off, `as` names the person only when the runtime is not hosted (on AgentKube.app the person is always the one signed in). Membership is matched against `teams.yaml`: a person sees the queues of their teams; the `unassigned` queue (handoffs whose agent names no team, or a team that is not in the file) is seen by the members of a team with the id `unassigned`, else by the Owner. On a runtime with sign-in off and no hosted person, whoever runs it is treated as the Owner. An API key is never the Owner for this.

- `GET /api/inbox[?as=<email>][&q=][&state=][&tag=][&sort=newest][&projects=all]` → `{ as, name, teams: string[], items: InboxItem[] }`. `teams` are the ids this person belongs to. Only the current project's items, unless `projects=all` (every project the caller sees). `q` searches the agent, the team's name, the reason, the packet's summary and facts and the customer's name (never the transcript). `state=todo,in_progress,done` keeps items in any of those states; `tag=<tag>` keeps items with every tag given (both repeatable or comma-separated; they combine with `q`, within what the person may see). Items are ordered customers waiting first, then `todo`, `in_progress`, `done`, the newest first within each; `sort=newest` orders by the newest only. Each item has `priority: 'high'|'normal'`, `waitingSince?` (ISO: when the customer's unanswered message was sent) and `followUps?: { since, first?, second? }` (the automatic follow-ups sent in that wait); see docs/public/reference/agent-file.md "Waiting customers".
- `GET /api/inbox/{id}[?as=<email>]` → `{ item: InboxItem, session }` (the item with `priority` and `waitingSince` as in the list) with the session as `GET /api/sessions/{id}` returns it (the live transcript). 403 when the person is not in the item's team.
- `GET /api/inbox/{id}/files` → the item's conversation files (else the packet's), newest first.
- `POST /api/inbox/{id}/read` body `{ as? }`: opening an item marks it read for this person.
- `POST /api/inbox/{id}/pick` body `{ as? }` → `{ item }`. 409 when someone else has it or it is returned or closed.
- `POST /api/inbox/{id}/messages` body `{ as?, text }` → `{ ok, message, delivered }`. Only the person who picked it may reply (409 before a pick, 403 for someone else). The text is appended to the session transcript as `{ role: 'human', name, text }` and delivered as a `human` event to every open subscription of that session; `delivered` is how many there were.
- `POST /api/inbox/{id}/handback` body `{ as?, step?, note? }` → `{ item, session }`. The session becomes `active` at `step` (default: the step it stopped on; 400 for a step the agent does not have), the item becomes `returned`, and the subscription receives `handback { step }` then `state`. `note` is a private note for the agent.
- `POST /api/inbox/{id}/decision` body `{ as?, decision: 'approved'|'changes', note? }`: Approve / Request changes on an approval item; the step's routing decides where the agent resumes.
- `POST /api/inbox/{id}/close` body `{ as? }` → `{ item }`. The item becomes `closed`; a session still waiting is `ended`.

An AI app's action that needs approval (through the MCP door only; any other caller gets 403) is an Inbox approval item too, shown "From: <app>" with the same Approve / Request changes. The action's id is its item's id. AgentKube.app never runs it: the app runs it after Approve, as the person, and reports the result.

- `POST /api/inbox` body `{ app?, connection, project, command, title, facts, gate? }` → 201 `{ action, conversation, inboxItem }`: parks the action as an approval item (and a message in the app's conversation).
- `GET /api/inbox?asked=1&connection=<id>&state=approved|changes` → the caller's own items on that connection: approved and not yet run, or with changes requested and not yet seen (`[{ action, conversation, command, title, decidedBy, decidedAt, note }]`).
- `GET /api/inbox/{id}` on an AI app's item also returns `action: { action, state, command, title, facts, decidedBy?, decidedAt?, note?, doneAt?, ok? }` (`state`: `waiting`, `approved`, `changes`, `expired`, `done`, `failed`). Its requester may read it through the door.
- `POST /api/inbox/{id}/result` body `{ ok, output }` (`output` at most 8 KB) → `{ action, state }`: the requester's report of running it (`done` or `failed`, a message in the app's conversation, audited). On a `changes` item it marks the changes seen.

```ts
interface InboxItem {
  id: string; session: string; agent: string;
  team: string;            // team id from the agent's builder.handoff.team, or 'unassigned'
  teamName?: string; reason: string; packet: Packet;
  status: 'waiting' | 'picked' | 'returned' | 'closed';
  createdAt: string; updatedAt: string;
  pickedBy?: string; pickedByName?: string; pickedAt?: string;
  returnedAt?: string; returnedStep?: number; closedAt?: string; closedBy?: string;
  emailed?: boolean;       // teams with the email channel: whether the packet went out through providers.yaml `email:`
  notice?: string;         // why not, or that the team was unknown
  // computed on every answer, never stored:
  state: 'todo' | 'in_progress' | 'done';  // waiting and nobody has it | picked up | handed back, decided or closed
  type: 'approval' | 'handoff' | 'schedule';
  tags: string[];          // in order: 'customer_waiting'?, 'for_me' | 'team' (for the person asking), 'approval' | 'handoff' | 'scheduled', 'team:<team id>'
}
```

Storage: Postgres table `agentkube_inbox(id text primary key, data jsonb, updated_at)` when `DATABASE_URL` is set, otherwise `.agentkubeapp/inbox.json` in the folder.

## Teams
- `GET /api/teams[?scope=project][&view=1]` → `{ teams: Team[], members: string[], yaml: string | null, diagnostics }`. `members` is every email across teams; `yaml` is the raw file, null when absent. `scope=project`: the current project's own `teams.yaml`; `view=1` adds the agents handing off to each team.
- `PUT /api/teams[?scope=project]` body `{ yaml }` writes `teams.yaml` (422 with `diagnostics` when it has errors; warnings are returned and the file is written). Agents whose `builder.handoff.team` names no team re-validate on the write.
- One team: `PUT /api/teams/{id}[?scope=project]` body `{ team, new? }` (save one team; `new: true` for a new id; `team.membersFrom`: `<directory>:<group id>` links the team to a directory group, `null` or `""` removes the link, left out it stays; such a team takes its members from the group, not the typed ones) and `DELETE /api/teams/{id}[?scope=project]`. Members: `GET /api/teams/{id}/members`, `PUT` body `{ members }`, `PATCH` body `{ add?, remove? }`. `POST /api/teams/sync`: teams that take members from directory groups are synced again.
- `GET /api/teams/{id}/notify` → `{ team, channels: { teams: { name, settings: { webhook: { label, set } } } } }`: whether each team channel setting is set, never its value. `PUT /api/teams/{id}/notify/teams` body `{ settings: { webhook } }` (https only) sets the team's Teams Workflows webhook; `DELETE` removes it. Write on Team.
- `GET /api/channels/teams`, `POST /api/channels/teams/connect` body `{ settings: { app_id, app_password, tenant? } }`, `DELETE /api/channels/teams`: the Microsoft Teams bot (the password is never answered). `POST /api/channels/teams/receive` is the bot's messaging endpoint: no sign-in, a valid Bot Framework token required (401 otherwise).

`Team` is `{ id, name, members: string[], channels: ('chat'|'email')[], email?, hours?, pick: 'queue'|'round-robin', wait?: { off?, first?, second?, messages? }, membersFrom? }`. See docs/public/reference/agent-file.md "teams.yaml".

## Build chat

The builder chat (`aka agent <name> edit`, the embedded builder) uses `/api/builder/sessions`: create, send a message and read the `text/event-stream` reply (`/messages`), `stop`, read, `reject` a proposal, `apply` what it proposed, `archive` the chat, mark seen. These routes serve AgentKubeApp's agent-building service; their messages and events are not a stable public contract and may change without notice.

## Providers
- `GET /api/providers` → `{ default, builder, embedding, providers: [{ id, protocol, base_url, hasKey, models?, region?, note?, capabilities? }] }` (`hasKey` is true for Bedrock when AWS credentials are present; `builder` and `embedding` are the `<provider>/<model>` refs from providers.yaml or null). `GET /api/providers/{id}/models` per keyed provider is the live check: answered means connected.
- `POST /api/providers/test` body `{ model }` (or `{ provider }`: the server picks the model and names it; `{}`: the default model) → `{ ok, latencyMs, reply?, error? }`
- `PUT /api/providers` body `{ yaml }` writes providers.yaml
- `PUT /api/providers/roles` body `{ default?, builder?, embedding? }`: set (a ref) or clear (`null`) a role's model. `DELETE /api/providers/{id}` removes a provider (its key stays where it is).
- `GET /api/providers/registry` → `{ entries: [{ id, name, protocol, base_url, api_key_env?, auth?, headers?, capabilities?, region?, models?, note?, yaml }] }` — the shipped entries (anthropic, bedrock, openrouter, azure-openai, groq, together, ollama); `yaml` is a providers.yaml snippet. `GET /api/providers/schemas`: what each provider's settings need.
- `GET /api/providers/{id}/models` → `{ provider, models: [{ id, capabilities? }], cached }` through the adapter's `listModels`, cached 60 s per provider; 404 for an unknown provider, 502 when the listing fails
- `POST /api/providers/openrouter/connect/start` → `{ url, state }` — the OpenRouter PKCE authorize URL; open it in a popup
- `GET /api/providers/openrouter/callback?code&state` — exchanges the code, writes `OPENROUTER_KEY` to `.env`, adds `openrouter` to providers.yaml, reloads, and redirects (302) with `connected=openrouter` or `error=<message>`. See `providers.md` "Connect OpenRouter".
- `POST /api/providers/{id}/key` `{ key, registry?, base_url?, region? }` → `{ ok, provider, env, envFile, added }` (docs/public/reference/providers.md "Add key"); `GET /api/providers/signin` → `{ flows }`; `POST /api/providers/openai/connect/start`, `GET /api/providers/openai/callback` when "Sign in with ChatGPT" is enabled

## Skills
- `GET /api/skills[?view=1]` → `{ skills: [{ name, path, description, body, usedBy: string[], diagnostics, inProject, copy?, source?, changed? }] }` — every `skills/<name>/SKILL.md`; `usedBy` lists agents whose frontmatter `skills:` names it. `inProject`: the project whose repository holds it (null: the organization's). Without a project header every project the caller sees is listed; with one, that project's and the organization's only. `source` is set on an imported skill (`{ source: 'official'|'third-party', repo, path, commit, ref?, kind, importedBy, importedAt, short, tag }`; `tag` is "Imported · owner/repo @ a1b2c3d" or "Official · @ a1b2c3d"). `view=1` adds `changed`, when each SKILL.md last changed. SDK: `skillList`, `skillsView`.
- `POST /api/skills` body `{ name, description, body? }` → 201 `{ ok, path }` — writes `skills/<name>/SKILL.md` with the frontmatter and a starter body (`body` replaces it). The name is made lowercase with dashes. Refusals: 400 `skill needs a name (letters, digits, dashes)`, 400 `skill needs a one-line description`, 409 `skills/<name> already exists` (an existing skill is never replaced). SDK: `addSkill` (`routes.createSkill`); CLI: `aka skills add <name> --description <text>`.

### Import a skill (or an Official tool) from GitHub

The server does all of it: the sources, reading the public GitHub repository, the versions, the files, the licence, the security check and the limits. Every text in the answers is in the SDK's words, and beside it the same message as a `WordRef` (`{ key, vars? }`: `word`, `buttonWord`, `noticeWord`, …) so each surface can show its own wording. The shapes (`SkillSourcesAnswer`, `SkillBrowseRequest`, `SkillBrowseAnswer`, `SkillImportRequest`, `SkillImportAnswer`, `SkillImportView`, `SkillImportRefusal`) are exported from `@agentkubeapp/core/http`. Who may: write on Skills; an Official tool also needs write on MCP and tools (403 `{ error: 'forbidden', need, message }`, 401 when nobody is signed in). Imports go to the organization's `skills/` (`tools/` for a tool), whatever project the call names.

- `GET /api/skills/sources` → `SkillSourcesAnswer`: `official` (AgentKubeApp's own repository: skills and tools; `null` when the server has none set, with `officialNote` "No official repository for AgentKube.app yet."), then `thirdParty`, the groups in order, each `{ group: 'vendors'|'thirdParty', word, sources: [{ id, name, repo, kinds: ['skill'], note? }] }` (headings Official, Vendors, Third party), `count`, `limits: { maxFiles: 200, maxBytes: 5242880 }`, `noteFile: '.agentkubeapp-source.json'` and `footerWord` (any other public GitHub link works too). `routes.skillSources`; `aka skills sources`.
- `POST /api/skills/browse` body `{ url, kind?: 'skill'|'tool' }` → `SkillBrowseAnswer`: `{ repo, official, kinds, url, path?, versions: { latest, picked?, tags }, skills?, tools?, moreSkills?, moreTools?, notice?, found, truncated?, limits }`. `url` is a GitHub link (`https://github.com/owner/repo[/tree/<ref>/<folder>]`, a link to the SKILL.md itself, or `owner/repo`). `skills` are the folders with a SKILL.md (each `{ name, title, path, description, files, bytes, size, tooLarge?, error? }`, at most 200 listed); `tools` (Official only) are `tools/<name>/` folders with a TOOL.md. `versions.latest` is the default branch's latest commit, `tags` the newest five tags; each version is pinned to its commit (`{ ref?, sha, short, date?, text }`, `text` like "main @ a1b2c3d (3 days ago)"). A link to a folder with no SKILL.md lists the repository's skills with `notice` "No SKILL.md in <path>/. A skill's folder needs a SKILL.md with a name and description." `routes.skillBrowse`; `aka skills browse <url>`. To search the skills found, `skillSearch(answer.skills, query)` from `@agentkubeapp/core/http` filters them with no further call (by `name`, `title` or `description`, case ignored; an empty query keeps all); the console's search box and `aka skills browse <url> --search <text>` use it. The flow: browse lists the skills, you pick one, then the check (`dryRun: true` below) shows its versions, the licence notice and the acceptance.
- `POST /api/skills/import` body `{ url, skill?, version?, name?, kind?, dryRun?, acceptResponsibility? }`. `skill`: the folder (browse's `path`) or its name, else the link's folder; `version`: a tag, branch or commit, else the link's, else the default branch's latest; `name`: the name to import as (lowercase letters, numbers and dashes, at most 64), else the folder's. `routes.skillImport`; `aka skills import <url> [--skill] [--version] [--name] [--accept-responsibility]`, and for an Official tool `aka tools import <url> [--tool] [--version] [--name]` (`kind: 'tool'`).
  - `dryRun: true` → 200 `{ ok: true, dryRun: true, …SkillImportView }`, nothing written: `{ official, kind, repo, path, name, dir, title, version, files: { count, bytes, text, list }, licence, check: { title, rows, look, lookText? }, accept: { needed, text? }, button, replaces?, limits }`. The check is static (no model call): Scripts, Network calls, Reads secrets and Hidden text or instructions to override the agent always; Destructive shell and Decode and run only when found; each row `{ id, look, n, title, label, items: [{ file, line?, text }], more? }` ("Look closely: 3 scripts", "Network calls: none found").
  - The licence: Official is "AgentKubeApp’s own licence." with no notice. Every other source (Vendors and Third party) looks for a licence file in the folder, then at the repository's top (`{ found, file?, path?, where?: 'folder'|'repository', text, notice, content? }`), with the notice "Check this skill's licence yourself. AgentKubeApp isn't responsible for third-party skills." and `accept: { needed: true, text: 'I reviewed the licence and the check, and I take responsibility for this skill.' }`.
  - The import (no `dryRun`) → 201 `{ ok: true, name, kind, dir, official, repo, path, commit, written, source, replaced?, message }` ("Imported <name> into skills/<name>/ · owner/repo @ a1b2c3d"). A non-Official source needs `acceptResponsibility: true` (400 `responsibility not accepted` with the check otherwise); Official needs none. The files are written pinned to the commit, with the source note `.agentkubeapp-source.json` beside them; the SKILL.md (a TOOL.md that names itself) is written with the name it is imported as. An Official tool is served by your MCP within a few seconds.
  - **Re-import to update.** Importing the same source (same repository, folder and kind) again under the same name is a Replace: the check carries `replaces: { name, from, to, fromCommit, text, button }` ("Replace <name> (a1b2c3d → e4f5g6h)"), the new version's files are written and files it no longer has are removed, and the answer carries `replaced: { from, to }`.
- Refusals (`SkillImportRefusal`: `{ error, word, reason, … }`): 400 `not a GitHub link`, `tools official only` (only the official repository offers tools), `no SKILL.md`, `too large` (with `files`, `bytes`, `limits`: at most 200 files and 5 MB), `bad name`, `responsibility not accepted`; 404 `no repository`, `no version`, `no skill`; 409 `name taken` (another skill or tool of that name: choose another with `name`; carries the check); 429 `github limit` (60 GitHub calls an hour per server without a token); 502 `github unreachable`.

## Tools, MCP servers and deploy components
- `GET /api/tools[?view=1]` → `{ tools: [{ name, path, tool, schema, usedBy, diagnostics, inProject, source? }], dir }` (`source` as for skills, on an imported Official tool; `view=1` adds who may use New tool and Test this tool); `POST /api/tools` (the New tool form: `{ name, description, kind: http|sql|command, args, http?, sql?, command?, connection?, notes }`) writes `tools/<name>/TOOL.md`; `POST /api/tools/{name}/test` `{ args }` → `{ ok, result | error, ms }`. See `tools.md`. Import an Official tool: `POST /api/skills/import` with `kind: 'tool'` (above).
- `GET /api/actions[?view=1]` → `{ servers: [{ name, kind: 'http' | 'stdio', target, status: 'ok' | 'error', error?, tools: [{ name, description? }] }], usedBy: { [tool]: string[] }, configured, diagnostics }` — the MCP servers in `.mcp.json`, each connected lazily to list its tools; a server that does not answer is reported with its error.
- `POST /api/actions/servers` body `{ name, kind: 'http'|'stdio', target, header? }` or `{ demo: true }` → `{ ok, name, server, path, message }`: one more entry in `.mcp.json` (connect it with Reconnect).
- `POST /api/actions/reconnect` → `{ servers }` — closes every MCP connection and connects again; same shape as `GET /api/actions`.
- The business and demo MCP servers run as their own services (see `tools.md`): `/mcp` and `GET /api/health` → `{ ok, role: 'mcp', mode: 'business' | 'demo', data, tools, toolsDir, auth }`.
- `GET /api/deploy/components` and `GET /api/deploy/{target}?components=…`; see `deploy.md`.

Copies of the organization's shared skills, tools and steps in a project: `GET /api/shared[?agent=]`, and `GET /api/shared/{kind}/{name}/changes`, `POST …/copy`, `POST …/take` body `{ resolutions? }` (409 with the conflicts while any is unresolved), `POST …/keep`.

## Organization, domain restrictions, API keys
- Owner only: `PUT /api/access/origins` and `POST /api/access/origins { add | remove }` (the allowed origins and `enforce_origins`), `PUT /api/access/embed` and `POST /api/access/embed/rotate` answer `403 { error: 'forbidden', need: 'settings.write', owner: true, message }` for anyone but an Owner. Effective organization roles count, so an Owner through a group passes. An Admin still reads them (`GET /api/access`). A files-API write of `runtime.yaml` (`PUT /api/files/runtime.yaml`, `POST /api/files/apply`, `DELETE`) that changes `access.allowed_origins`, `access.enforce_origins`, `access.embed_builder` or `access.embed_key` gets the same 403 for anyone but an Owner. Each change writes the audit event `access.embed.changed` `{ via, changes: { <field>: { from, to } } }` with who made it. `embed_key` is logged as its fingerprint (`p_` + 12 hex), never its value.
- `GET /api/access[?view=1]`, `PUT /api/org` `{ id, name }`, `PUT /api/access/origins`, `POST /api/access/keys`, `DELETE /api/access/keys/{id}` (by the key's id, never its value) — see `widget.md` "Access". `PUT /api/access/keys/{id}/builder-signin` body `{ on: boolean }` → 200 `{ …access view, key }`: whether an `api` or `full` key may sign people in to the builder (an Owner only: 403 otherwise; 400 for another scope or body; 404 for an unknown id). `POST /api/access/keys` also takes `builder_signin: true` (an Owner only). The keys list shows `builder_signin: true` on a key that may. `POST /api/sessions` with `source: widget | chat` takes `org` and `key` and answers 403 when the workspace's access rules refuse them.
- `PUT /api/access/files` `{ keep_days }`: how many days a conversation's files are kept after its last activity (0: until it is deleted). `GET /api/access/roles-table`: the roles matrix.

## Go live (`widget.md`)
- `GET /w.js` → the chat widget script (`text/javascript`; 404 when not available)
- `GET /chat/{agent}` → `text/html`, the hosted chat page: the widget inline for that agent, `<title>` = the agent's name. 404 for an unknown agent. `?preview=1` renders the Go live preview: query params `accent`, `position`, `welcome`, `name`, `avatar` map to the widget's `data-*` attributes, `inline=1` picks the inline variant, `nobrand=1` hides the brand line; sessions from it carry `source: 'preview'`.
- `GET /builder.js` → the embeddable builder script
- `GET /embed-preview.html?accent=&agent=&theme=` → a page with one `<agent-builder runtime="/">`
- `GET /api/reachability` → `{ mode: 'cloud'|'local', publicUrl?, reachable: boolean, checkedAt?, error? }`. `mode` is `cloud` when `AGENTKUBEAPP_PUBLIC_URL` is set (the customer exposed the runtime or runs it in their cloud): the runtime fetches `<publicUrl>/api/health` with a 5 s timeout and caches the result for 60 s; `?refresh=1` probes again. `local` means the variable is unset: not reachable from the internet; expose it yourself to go live.
- `GET /api/stats` → `{ agents: { [name]: { sessions, lastSessionAt, sources: { widget?, chat? } } } }` from `.agentkubeapp/stats.json`. `GET /api/stats/summary[?window=7d|30d|90d|all]`, `GET /api/stats/organization[?window=]` and `GET /api/stats/environments[?since=][&agent=]`: the Monitor counts.

## Knowledge (docs/public/reference/agent-file.md "Knowledge")
- `GET /api/knowledge` (`?agent=<name>`: only what that agent may read: organization-wide, its project's, its own) → `{ sources: Source[], store: 'postgres'|'files', embedding: { provider, model: string|null } | null, embeddingError?, diagnostics }`. Each source has `inProject` (its repository's project, its `project:` tag, or for a source tagged only `agent:` that agent's project; null: organization-wide); project filtering as for skills. `Source` is the `knowledge.yaml` entry plus `{ name, status: 'new'|'indexed'|'indexing'|'failed'|'stale', chunks, documents, lastIndexed?, error?, job?, changed?, nextRefresh?, usedBy: [{ agent, step? }] }`. `model: null` means the provider's default embedding model. `changed` counts files added, changed or removed since the last index (folder and uploads sources). 503 when the runtime has no knowledge service.
- `POST /api/knowledge/sources` body `{ id, kind: 'website'|'folder'|'uploads', url?, include?, path?, refresh?, name?, index?: boolean }` → 201 `{ source, job?, diagnostics }`. Writes `knowledge.yaml` and starts indexing unless `index: false`. 422 with `diagnostics` on an invalid or duplicate source.
- `PUT /api/knowledge/sources/{id}` body `{ refresh?, url?, include?, path?, name? }` → `{ source, diagnostics }` (kind and id cannot change).
- `DELETE /api/knowledge/sources/{id}` → `{ ok: true }`. Removes the source from `knowledge.yaml` and its chunks from the index.
- `POST /api/knowledge/sources/{id}/index` body `{ retry? }` → 202 `{ job }`. Starts a background job (returns the running one when one is in flight). `POST /api/knowledge/index`: index now over every source the caller lists that is not indexing.
- `GET /api/knowledge/jobs/{id}` → `{ id, source, status: 'running'|'done'|'failed', phase: 'fetching'|'embedding', done, total?, lastItem?, error?, startedAt, finishedAt? }`. `total` is unknown while a website is being crawled. Poll it for the progress line.
- `POST /api/knowledge/uploads` multipart/form-data with one or more `file` fields → 201 `{ files: string[], skipped: string[], source, job? }`. Files are saved under `knowledge/uploads/` (basename only, unsafe characters replaced); an `uploads` source is added to `knowledge.yaml` when none exists, and indexed. Files of other types are listed in `skipped`.
- `POST /api/knowledge/test` body `{ query, sources?: string[], k?, agent?, conversation? }` → `{ passages: [{ source, path, locator, text, score }] }`. What an agent would be given for that message. Only sources of projects the caller sees; a source tagged only `agent:` belongs to that agent's project. `agent` (or `conversation`, one whose model is `caller`) searches only that agent's sources, after its access rule (`k` at most 20). 502 when embedding fails.
- `POST /api/knowledge/check`: the knowledge and memory check, each part tried end to end.

## Memory
- `GET /api/memory/{agent}` → `{ index, files: [{ path, title, type, learned, body }], proposed: [{ id, text, type, session }] }`
- `POST /api/memory/{agent}/proposals/{id}` body `{ action: 'accept'|'dismiss' }`
- `GET /api/memory`: every agent's memory with the pending proposals. `POST /api/memory` body `{ action: 'accept'|'dismiss', items?: [{ agent, id }] }`: the listed proposals, or every open one when none are listed.

## Health, version, deploy (docs/public/reference/deploy.md)
- `GET /api/health` → `{ ok, agents, builder, license: { required, state, org?, expires? }, workspace, environment, runtimeId }`; `environment` is this deployment's tag (`AGENTKUBEAPP_ENVIRONMENT`, `local` when unset) and `runtimeId` the runtime's id, derived from its public key and kept in `.agentkubeapp/runtime.json` (the private key is in the operator's secret store); `workspace` is the first H1 of `AGENTS.md`, else the folder basename; `license.state` is `ok`, `not required`, or why the token fails (`missing`, `expired`, `bad signature`, `malformed`, `not yet valid`)
- `GET /api/version` → `{ version, build, node, mode: 'postgres'|'files', folder }`; `build` is `AGENTKUBEAPP_BUILD` from the image (null in a dev checkout)
- `GET /api/deploy/targets` → `[{ id, name, note, status: 'ready'|'placeholder', mono }]` (docker, podman, cloudrun, appservice, aws)
- `GET /api/deploy/{target}?image=&port=&components=&mcpPort=&demoMcpPort=&environment=` → `{ target, files: [{ name, content }], commands: string[], steps: string[], envKeys: string[] }`; the image defaults to `agentkubeapp/gateway:<latest version>`, the port to `4000`; `envKeys` are the `${VAR}` names in the folder's providers.yaml; 404 for an unknown target
- `GET /api/deploy/latest` → `{ version }`, the newest published version

## Other routes the SDK calls
Each is in `routes` with its own one-line description; the CLI command for each is in `docs/reference/cli.md`.
- Engine: `GET /api/engine-settings`, `GET /api/agent-types[/{type}]`, `GET /api/engine/runtime[?agent=]`, `PUT /api/engine/runtime` `{ runtime }`. `GET /api/services`, `GET /api/features`.
- Your gateway: `GET /api/connector`, `POST /api/connector/pairing[?repair=1]`, `DELETE /api/connector/{id}`, `GET /api/connector/secrets`, `GET|PUT /api/connector/sandbox`, `PUT /api/connector/placement`, `GET /api/connector/packages`, `DELETE /api/connector/packages/{id}`, `PUT /api/connector/packages/policy` `{ dependencies }`, `GET /api/connector/packages/sbom` (CycloneDX JSON). See `docs/guides/connect-gateway.md`. `POST /api/connector/pairing` also takes `target` (`docker`, `aci`, `cloudrun`), `via` (a deploy provider id) and, with `via`, `alm { repo, branch?, folder?, environments, openChange? }`; a cloud target answers `commands`, `update`, `files`, `variables`, `secrets`, `notes`, `isolation`, `guide`, and `via` answers `files`, `setupCommands`, `change`, `deployId`, `why`, `downloadWhy`. `GET /api/connector` rows may carry `deployCan`, `pendingDeploys`, `updatedOutside`, `deployMethod`, `via`, and the answer `pending` (gateways added through a provider, not yet paired everywhere).
- Gateway deploys (`docs/guides/deploy-gateway-with-github.md`): `POST /api/connector/{id}/deploy` `{ environment, via?, to?, override?: { reason } }` → `{ deploy, commands?, why? }` (refused: `403 { error, refusal, commands? }`), `GET /api/connector/{id}/deploys` → `{ deploys }`, `GET /api/connector/{id}/deploys/{deployId}` → `{ deploy, commands? }`, `POST /api/connector/{id}/change` `{ action: update|rollback, to?, via?, environment? }` → `{ change?, commands?, deploy? }`.
- Deploy providers: `GET /api/alm/providers` → `{ providers }` (any member), `POST /api/alm/{provider}/connect` `{ returnTo? }` → `{ url }` and `DELETE /api/alm/{provider}` → `{ ok }` (Owner, Admin), `GET|POST|DELETE /api/alm/{provider}/identity[?member=<email>]` (a member's linked account at the provider; identity only).
- Audit log (Owner, Admin): `GET /api/audit[?from=&to=&actor=&action=&gateway=&project=&limit=&cursor=]` → `{ records, cursor? }` (also `/api/org/audit`), `GET /api/audit/export?format=xlsx` (the same filters; headers `x-audit-rows`, `x-audit-truncated`). See `docs/reference/api.md`.
- Tests: `GET /api/tests`, `GET /api/tests/cases/{name}`, `GET /api/tests/run?agent=[&case=]` (the estimate), `POST /api/tests/run` `{ agent, case?, confirm: true }`, `GET /api/tests/jobs/{id}`, `GET|DELETE /api/tests/runs/{id}`.
- Gallery: `GET /api/catalog/templates`, `POST /api/catalog/snapshot` `{ agent, readme? }`, `POST /api/catalog/submissions`, `POST /api/catalog/create` `{ template, names, dryRun?, acceptUnverified? }`, `POST /api/catalog/import` `{ package, names, dryRun?, acceptUnverified? }`.
- Webhooks: `GET|POST /api/webhooks`, `PATCH|DELETE /api/webhooks/{id}`, `POST /api/webhooks/{id}/rotate` `{ now? }`, `POST /api/webhooks/{id}/test`, `GET /api/webhooks/deliveries[?endpoint=&state=&event=&limit=]`, `GET /api/webhooks/deliveries/{id}`, `POST /api/webhooks/deliveries/{id}/redeliver`. See `docs/guides/webhooks.md`.
- Cloud accounts: `GET|POST /api/cloud-accounts`, `DELETE /api/cloud-accounts/{id}`.
- The signed roles policy: `GET /api/policy`, `POST /api/policy/sync`, `POST /api/policy/import` (a signed `roles.md`, `text/markdown`), `GET /api/policy/pending`, `POST /api/policy/pending/{id}/approve|reject`, `GET /api/policy/scheduled`, `POST /api/policy/scheduled/{id}/cancel`, `POST /api/policy/recover` `{ token }`, `POST /api/policy/recover/end`.
- Single sign-on: `GET|PUT|DELETE /api/org/sso`, `POST /api/org/sso/test`, `GET|POST /api/org/sso/groups` (POST `{ group, name? }`: without `name` the server looks it up in the directory; a failed lookup still adds the group by its id), `GET /api/org/sso/groups/search?q=`, `DELETE /api/org/sso/groups/{group}`, and the trusted apps (below).

## Events (server-sent, `data:` JSON per line)
```ts
type Event =
  | { type: 'message_start'; id: string; role: 'assistant'; agent: string; auto?: boolean }
  | { type: 'text'; delta: string }
  | { type: 'block'; block: Block }           // a structured block in the reply
  | { type: 'routing'; from: number; to: Target; via: 'specific'|'model'|'else'|'stay'; agent: string; reason?: string }
  // A `do` action is about to run (its `action` event follows when it ends); the model is writing these `?` arguments.
  | { type: 'action_start'; skill: string; args: Record<string,string> }
  | { type: 'action_writing'; skill: string; args: string[] }
  | { type: 'action'; skill: string; args: Record<string,string>; result?: unknown; error?: string }
  | { type: 'plan'; text: string; items: Array<{ skill: string; what: string; name?: string }> }
  | { type: 'tool_call'; skill: string; args: Record<string,string> }
  // An action waits for an answer: POST /api/sessions/{id}/approval { id, approve, note? }.
  | { type: 'approval_needed'; approval: PendingApproval }
  // The person's files were stored (before the reply), or a tool returned files (`agent: true`).
  | { type: 'files'; files: FileRef[]; agent?: true }
  // A deliverable was started or got a new version.
  | { type: 'deliverable'; deliverable: Deliverable }
  | { type: 'transfer'; from: string; to: string; packet: Packet }
  | { type: 'handoff'; packet: Packet }
  // Inbox: right after `handoff`, the queue item created for the team. Not emitted for worker sessions (they ask the customer instead).
  | { type: 'inbox_item'; id: string; team: string }
  // A person acted on the conversation's Inbox item (pick, reply, hand back, decision, close). Never sent on a
  // conversation's event stream; only observers of the session (such as webhooks) see it.
  | { type: 'inbox_action'; item: string; action: 'pick' | 'reply' | 'handback' | 'decision' | 'close'; by: string; team: string; decision?: 'approved' | 'changes' }
  // The conversation waits for a team: the customer's message was added for them (no agent reply).
  | { type: 'queued'; team?: string; text: string }
  // On the session's event subscription only (GET /api/sessions/{id}/events): a person's reply, and the hand-back to the agent.
  | { type: 'human'; name: string; text: string; team?: string } // team: the team's display name (absent for the unassigned queue)
  | { type: 'handback'; step: number }
  // An automatic follow-up while the customer waits for the team: message_start { auto: true }, text, follow_up, done.
  // Fixed text, no model call; in the transcript as { role: 'assistant', auto: true }.
  | { type: 'follow_up'; which: 'first'|'second'; text: string }
  | { type: 'memory_proposed'; id: string; text: string }
  | { type: 'guardrail'; mustSay: string; appended: boolean }
  // Knowledge retrieval ran for this reply (the step or agent lists sources): the passages the model was given, in rank order.
  // Emitted right after message_start and before the first text delta.
  | { type: 'sources'; passages: [{ source: string; path: string; locator: string; text: string }] }
  | { type: 'state'; step: number; captured: Record<string,string>; status: string }
  | { type: 'error'; message: string }
  // Progress while a turn runs.
  | { type: 'status'; phase: 'thinking'|'writing'|'validating'|'retrying'|'waiting_tool'; detail?: string; attempt?: number; of?: number; model?: string }
  | { type: 'phase'; phase: string }                                 // an opaque phase name
  | { type: 'tool_call_start'; id: string; name: string; file?: boolean }  // file: the arguments stream a file (path, content)
  | { type: 'tool_call_delta'; id: string; delta: string }          // argument text (JSON) for live rendering
  | { type: 'tool_call_end'; id: string; name: string; args: unknown; result: unknown; ok: boolean }
  | { type: 'usage'; promptTokens: number; completionTokens: number; model: string }
  // The turn ran on another runtime than AgentKubeApp's own, or Claude was asked for and AgentKubeApp's ran (`warning`).
  | { type: 'runtime'; agent: string; runtime: 'agentkubeapp'|'claude'; requested: 'agentkubeapp'|'claude'; warning?: string }
  // The turn was stopped through the stop route. Always followed by turn_summary, state, done.
  | { type: 'stopped' }
  // Orchestration (steps with `run` rows, docs/public/reference/agent-file.md "Run rows: semantics"): one lane per worker.
  | { type: 'worker_start'; id: string; agent: string; item?: string; index: number; of: number }
  | { type: 'worker_update'; id: string; step: number; finding?: string; status: 'running'|'waiting'|'done'|'failed' }
  | { type: 'worker_question'; id: string; agent: string; question: string; options: string[] }   // next message goes to this worker
  | { type: 'worker_end'; id: string; ok: boolean; collected?: Record<string,string>; error?: string }
  | { type: 'collect'; into: string; count: number }  // the parent's fact `into` now holds a JSON list of `count` entries
  // Right before `state` on every turn: model calls made, wall time, how the turn ended.
  | { type: 'turn_summary'; calls: number; ms: number; outcome: 'completed'|'stopped'|'timeout'|'error' }
  | { type: 'done' };
```

The stream may also carry `draft_tool` and `engine_tool` events (a record of the engine's own tools); clients may ignore them, and any other type they do not know.

Every turn closes with `turn_summary`, `state`, `done`. `calls` counts model calls including a timeout retry; `outcome` is `stopped` after a stop, `timeout` when a model call timed out twice, `error` when an `error` event was emitted, otherwise `completed`. A stopped turn emits, in this order: `stopped`, `turn_summary`, `state`, `done`. Nothing else is emitted after the stop fires: no text, block, tool event or error.

### Event order around a handoff

A customer message that routes to `handoff`: `message_start`, `text` (the agent's closing line, must-say phrases enforced), `routing { to: handoff }`, `handoff { packet }`, `inbox_item { id, team }`, `turn_summary`, `state { status: 'waiting_human' }`, `done`. The packet is also mailed when the team lists the `email` channel and `providers.yaml` has an `email:` block (the item records `emailed`). From then on the customer's messages return only `state`, `done`; the person's replies and the hand-back arrive on `GET /api/sessions/{id}/events`. After `handback`, the next customer message runs the agent again at the chosen step, with the human turns in its history.

### Event order in an orchestrating turn

A customer message that enters a step with `run agents [a, b] together -> step 3` and `collect: result -> results`:

```
routing                       the parent moved to the orchestrating step
message_start, text           the step's own opening line
worker_start (a), worker_start (b)
worker_update (a, status: done, finding), worker_end (a, ok, collected)
worker_update (b, status: done, finding), worker_end (b, ok, collected)
collect { into: 'results', count: 2 }
message_start, text           step 3's opening line
turn_summary, state, done     state.step is 3; turn_summary.calls includes the workers' model calls
```

`worker_update` is emitted after every worker turn with the worker's step and the first line of its reply as `finding`; the last one carries the terminal status. A worker that reaches `handoff` emits `worker_update { status: 'waiting' }` then `worker_question` instead of `worker_end`; the turn then closes with the parent still on its step and `waitingWorker` set, and the customer's next message is routed to that worker: the stream carries that worker's `worker_update`/`worker_end` (or another `worker_question`), then `collect` and the next step's opening once no lane waits. A failed worker emits `worker_update { status: 'failed' }` and `worker_end { ok: false, error }`; under `on failure: wait` a `worker_question` with options `['Retry', 'Skip']` follows and the next message is routed the same way. A stop during a run ends the stream with `stopped`, `turn_summary`, `state`, `done` and marks running lanes failed with `stopped`.

## Sign-in

On whenever a control plane is configured (`AGENTKUBEAPP_CONTROL_URL`), or by `AGENTKUBEAPP_AUTH=on|off`. When on, every `/api/*` route needs a session cookie or `Authorization: Bearer <key>` with an `api`-, `builder`- or `full`-scope key (`aka keys`), except the public set: `/api/health`, `/api/version`, `/api/auth/*`, `/api/license/callback`, `/api/sessions` and `/api/sessions/*` (the widget and hosted page, gated by API keys and domain restrictions), `/api/reachability`, and everything outside `/api` (`/w.js`, `/builder.js`, `/chat/*`). A refused call answers `401 { error: 'sign in required', signin: '/api/auth/start' }`. On AgentKube.app (hosted) only, the CLI signs in with `POST /api/cli/token` (its sign-in code exchanged for its token) and signs out with `DELETE /api/cli/token`; a self-hosted runtime has no such route. An api-scope key reaches only the agent actions, with the same rules as on AgentKube.app (see the SDK reference, "Sign in"): listing and reading agents, running and chatting with them, reading conversations and their files, and answering approvals; every other route (the builder, files, settings, keys, providers, policy, members) answers `403 { error: 'forbidden', message }` for a key. A builder-scope key is the embedded builder's and reaches only what the element calls: the builder chat (`POST /api/builder/sessions`, `GET /api/builder/sessions/{id}`, its `messages`, `stop`, `reject`, `apply`, `seen`, `archive` and `identify`), what it reads to show itself (`GET /api/auth/me`, `/api/health`, `/api/agents`, `/api/agents/{name}`, `/api/folder`, `/api/stats`, `/api/reachability`) and the builder's own Create and Apply (`PUT /api/files/{path}`, `POST /api/files/apply`), which must name the builder chat they came from (`builderSession`) and never change `runtime.yaml`. Everything else (members, policy, keys, the licence, settings, providers, the agent actions) answers the same 403. A key with both scopes gets both. A builder key limited to some agents is refused the builder (it works across agents). A full-access key (`full`, an Owner's, always expiring: 401 once expired) acts with the Owner role on every route except managing API keys (`GET /api/access`, `/api/access/keys`, `/api/access/origins`, `/api/access/embed` answer the same 403). A builder key is for your servers: from a page on another origin it answers 403. A builder key's chat may carry the signed-in user of the page embedding it (a builder token: `token` in `POST /api/builder/sessions`, or `POST /api/builder/sessions/{id}/identify { token }`); a builder key's Apply and file writes for that chat are then made as that user while the token is valid (401 `{ expired: true }` after, or once its minting key is revoked or its member removed), else as the key. A user whose token an `api` key minted is attributed as `<email> via API key <key id>`, never as the user alone; a token the person got by signing in (their own, or through the public key) commits as them.

**The embedded builder.** `<agent-builder pk="pk_…">` on another site sends a **builder token** (`awt_…`, audience `builder`, 15 minutes) as `Authorization: Bearer` on every call. The token names a person; the call then acts as that person with their own role (the same permissions and approval flow as when they sign in), and it reaches only the builder key's routes above (anything else: 403). A builder token is made three ways, each only for an allowed origin while embedding is on:

- `GET /builder-signin?pk=&origin=&state=&nonce=` (hosted: `/builder/{org}/builder-signin`): the Sign in pop-up. Signed in as a member of the organization, it posts `{ type: 'agentkube-builder-token', state, nonce, token, email, expires }` to the opener at exactly `origin`, then closes.
- `POST /api/builder/token` body `{ pk, idToken }` → `{ token, email, expires, ttl, audience: 'builder' }`: the host app's own ID token from the organization's single sign-on provider, checked (signing keys, issuer, an audience in the trusted apps, expiry, email domain, membership or joining by the single sign-on rules) and never stored. Hosted only; a self-hosted runtime answers 501.
- `POST /api/widget/tokens { email, audience: 'builder' }` from your server with an `api` (or `full`) key whose **may sign people in to the builder** switch is on (`builder_signin`, off by default; an Owner sets it: `PUT /api/access/keys/{id}/builder-signin { on }`, `aka keys builder-signin <key> on|off`). Refusals (403 `{ error: 'forbidden', message }`): the switch off; the person an Owner or Admin (their own organization roles or their groups'); not a member; or a runtime that does not know its members' roles (self-hosted without sign-in or a licence). The token carries the key's agents when the key is limited to some (held to the key's rule: agent pages and lists only, the builder chat answers 403). Every use checks again (the key and its switch, the person still a member and not an Owner or Admin): 401 otherwise. Every call with such a token is logged with the key's id, and its changes are made as `<email> via API key <key id>` (hosted: the commit's author).

`POST /api/builder/token` body `{ pk, token }` refreshes one still valid. Origins (the builder's CORS, the exchange and the pop-up): exact ones only, `https://host[:port]`, or `http://localhost[:port]` / `http://127.0.0.1[:port]`. The builder ignores wildcard entries (`https://*.x`) in the allowed origins, while the widget keeps using them. Refusals: 401 for a public key that is not the current one, 403 for an origin not allowed, 429 beyond 60 exchanges a minute per public key, 400 for another body. `POST /api/builder/sessions` with a builder token: 429 beyond 30 every 10 minutes per public key. An ended token answers 401 `{ expired: true }`. Rotating the public key (`POST /api/access/embed/rotate`, an Owner only) ends every token made with the old one.

Trusted apps (the audiences single sign-on pass-through accepts): `GET /api/org/sso/trusted-apps` → `{ apps: [{ app, added, by }], sso }` (Settings read); `POST /api/org/sso/trusted-apps { app }` → 201 and `DELETE /api/org/sso/trusted-apps/{app}`, an Owner only (403 otherwise, 409 duplicate, 404 not listed).

- `GET /api/auth/me` → `{ enabled, control, user: { uid, email, org, role } | null }`.
- `GET /api/auth/start` → 302 to the control plane's `/signin?return=<origin>/api/auth/callback&runtime=<workspace>&purpose=session`.
- `GET /api/auth/callback?code=` → the runtime exchanges the code server to server, checks that the person belongs to this runtime's organization (the licence's org, else `org.id` in runtime.yaml), sets the `ak_session` cookie (HttpOnly, SameSite=Lax, Secure on https, 12 hours, HMAC-signed with the session secret from the secret store: `AGENTKUBEAPP_SESSION_SECRET` or `AGENTKUBEAPP_SECRETS_DIR/session-secret`) and goes to `/`; a stranger is sent back with an error and no cookie. An owner signing in to a runtime that has no licence yet is sent on through `/api/license/connect`.
- `POST /api/auth/logout` clears the cookie.

The embedded builder (`<agent-builder pk="…">`) passes the signed-in person's builder token instead (above), sent as a bearer on every call; an API key from a page gets 403 on the builder. The runtime never sees a password: identity is the control plane's.

## Empty folder

A runtime started on an empty folder (no `AGENTS.md`, no `agents/`) without `AGENTKUBEAPP_DEMO=1` writes the starter files: `AGENTS.md`, `README.md`, `providers.yaml` (no keys), `runtime.yaml` with the org id from `AGENTKUBEAPP_LICENSE` when there is one, `.mcp.json`, `.gitignore`, and empty `agents/`, `skills/`, `tools/`. The same files the onboarding bundle's "Start empty" ships, so a folder born either way looks the same.

## Organization: members, groups, environments, runtimes

Proxied to the control plane with the runtime's licence, naming the signed-in person (owners change, members read): `GET /api/org/members`, `POST /api/org/members { email, role }`, `PATCH /api/org/members/{email}`, `DELETE /api/org/members/{email}`, `GET|POST /api/org/groups`, `GET|PATCH|DELETE /api/org/groups/{id}`, `GET|PUT /api/org/environments` (tags), `GET /api/org/environments/defined`, `PUT|DELETE /api/org/environments/{name}` (environments as objects: tags, target, components, image, URLs), `PUT /api/org/environments/{name}/protected` `{ protected }` → `{ name, protected }` (on: Owner, Admin; off: Owner; on AgentKube.app hosted the switch is `protected:` in `environments/<name>.yaml` and the route answers `400` with the file to edit), `POST /api/org/groups/sync` `{ id? }` (linked groups take their directory group's members now), `GET|PUT /api/org/projects/{project}/roles`, `DELETE /api/org/projects/{project}/roles/{type}/{subject}` (project roles; a group subject may be `entra:<id>`), `GET /api/org/runtimes`. Member, group and project-role grants take `environments` (empty: all); groups take `membersFrom` (`entra:<id>`). The runtime checks in with the control plane every minute (`AGENTKUBEAPP_CHECKIN_INTERVAL_MS`) with its version and the URLs of its services (widget from `AGENTKUBEAPP_PUBLIC_URL`, the `url` MCP servers in `.mcp.json`). A rendered deployment carries the chosen environment tag (`GET /api/deploy/{target}?environment=qa2`, `{{environment}}` in the templates; docker defaults to `local`, cloud targets to `prod`).

## Licence

A licence is required on a self-hosted runtime connected to AgentKube.app, or when `AGENTKUBEAPP_LICENSE_REQUIRED=1`. The token in `AGENTKUBEAPP_LICENSE` is `akl1.<payload>.<signature>` (base64url; payload `{ v: 1, org, iat, exp }`; Ed25519 signature over `akl1.<payload>`), verified offline against the embedded public key or `AGENTKUBEAPP_PUBLIC_KEY`. When required and not valid:

- `PUT /api/files/agents/<name>.md` and `POST /api/files/apply` with `content` for a path that is not yet an agent → `402 { error, license }`. Editing an existing agent, skills, tools, knowledge and every other file are unaffected.
- Starting or continuing a Build chat → `402 { error, license }`, before any model call.
- Customer sessions, the widget, the inbox and every other route keep working: a lapsed licence never stops a live agent.

Activation and renewal (`/api/license`, `/api/license/connect`, `/api/license/callback`): see `docs/guides/self-hosted.md`.

The verifying key: `AGENTKUBEAPP_PUBLIC_KEY` (`dev` names the development key), else the production key built into production images, else the development key in a checkout. A production image with no key reports `license.state: 'no public key'` and verifies nothing.

## Diagnostics

The runtime appends JSON lines to `<folder>/.agentkubeapp/runtime.log` (ignored by git). When the file passes 5 MB it is renamed to `runtime.log.1`; one rotated file is kept.

```ts
// one per model call
{ ts, kind: 'call', session, agent, step?: number, model, toolsOffered: number, toolCalled?: string,
  ms, promptTokens?, completionTokens?, finish?: 'stop'|'length'|'tool_calls'|'content_filter'|'other',
  outcome: 'ok'|'retry'|'timeout'|'error'|'stopped', error?: string }
// one per turn
{ ts, kind: 'turn', session, agent, calls: number, ms: number, outcome: 'completed'|'stopped'|'timeout'|'error' }
```

Agent calls carry `step`. `toolCalled` lists the tool names the model called, comma-separated. A call that timed out and was retried is logged with `outcome: 'retry'`, followed by the retry's own line.

When a chat hangs, stop the turn (Ctrl-C in `aka agent <name> chat`, or `POST /api/sessions/{id}/stop`) and read the conversation with `aka conversation <id>`.
