# HTTP API

AgentKubeApp's `/api/*` routes: what the console, the `aka` CLI and the widget call. Served by AgentKube.app (the CLI's default base is `https://agentkube.app/console`), or by the enterprise runtime when self-hosted (port `4000` by default). "The runtime" below means whichever serves them. JSON unless noted. All paths are relative to the agent folder. Sign-in: see "Console sign-in" below. The CLI's command for each route: `docs/reference/cli.md`.

**CORS.** Routes are same-origin except `/api/sessions` and `/api/sessions/*`, which answer any origin (`Access-Control-Allow-Origin: *`, methods GET, POST, OPTIONS, headers `content-type`, `accept`) so the chat widget works on the customer's website. The builder key's routes (the builder chat, what `<agent-builder>` reads, its Create and Apply) answer another site only while the organization embeds the builder (`access.embed_builder`, `aka keys embed on`): only its allowed origins (exact or `https://*.example.com`, never `*`), only with a signed-in person's builder token (an API key from a page answers 403), never with credentials; a preflight from any other origin answers 403. See `widget.md` "Embedding the builder on your site".

## Folder and files
- `GET /api/folder` → `{ root, tree: [{ path, kind: 'file'|'dir', children? }] }`
- `GET /api/files/{path}` → `{ path, content, mtime }`
- `PUT /api/files/{path}` body `{ content, message? }` → `{ path, mtime, diagnostics }` (validates agent files before writing; writes anyway, returns diagnostics)
- `POST /api/files/apply` body `{ path, diff?, content?, message? }` → applies a unified diff or replaces content; returns `{ path, content, diagnostics }`
- `DELETE /api/files/{path}`

## Agents
- `GET /api/agents` → `[{ name, path, description, type, steps, diagnostics, mtime }]`
- `GET /api/agents/{name}` → `{ parsed: AgentFile, diagnostics, raw }`

## Projects
An organization has several projects, each a folder `projects/<slug>/` with `project.yaml` and `requirements.md`; the default project (`default`) holds every agent no other project lists. A call names its project with the `x-agentkubeapp-project` header (or `?project=`); lists then show only that project's items, and an item of another project answers 404. Without it, lists show every project the caller sees.
- `GET /api/projects` → `{ projects: [{ slug, name, type, requireApproval, default, created, agents, environments, channels, files }], default, canCreate }`: the projects the caller sees (a project role shows that project; an organization role that reads project work shows all). The first call writes the default project's files when they are missing.
- `GET /api/projects/{slug}` → `{ project }`
- `POST /api/projects` `{ name, type: requirements|steps|workflow|prompt|task, requireApproval?, agent, start?: empty|example }` → 201 `{ project, files, open: requirements|build, agent }`: writes `project.yaml`, `requirements.md` and the first agent's file. The organization's Owner or Admin only.
- `PATCH /api/projects/{slug}` `{ name?, type?, requireApproval?, environments?, agents?, repo? }` → `{ project }`: Team write on that project (a Project manager runs theirs).
- `GET /api/projects/{slug}/repo` → `{ project, stored: organization|own, repo?, label?, source?: config|api, where }`: where the project's files are kept.
- `PUT /api/projects/{slug}/repo` → `{ ok, project, stored: own, repo, label, source }`: keep the project in its own repository. Self-hosted the body is `{ dir }`, the absolute path of the repository's checkout on the runtime, which must be under `AGENTKUBEAPP_PROJECT_REPOS_ROOT` (unset: refused, 409; `AGENTKUBEAPP_PROJECT_DIRS` still points projects as configuration); hosted it is `{ github: { owner, repo, branch?, dir? } }` (the organization's GitHub App installation; the organization must be linked to GitHub first). A Project manager or Developer of the project, or the organization's Owner or Admin. Refused: the default project, the organization's own repository or a folder inside it, another project's repository, and a repository defining an agent, skill, tool or knowledge source name the organization uses already (409; names are unique across the organization).
- `DELETE /api/projects/{slug}/repo` → `{ ok, removed }`: the project reads the organization repository's `projects/{slug}/` again. Same roles.
- A move (`move: true`) answers `moved.goLive`: the project's environments and go-live files it took along (paths in the project repository). While a move runs, a write to the organization's `knowledge.yaml` or `teams.yaml` (or the moving project's) answers 409 `{ error: "a project move is in progress …", moving, path }`; try again when it is done. The move checks its copy by reading the commit back from the remote repository (GitHub), not the runtime's working copy.

**Environments and go-live per project.** The organization repository keeps the shared infrastructure targets in `environments/<name>.yaml` (also the default project's environments, as before), the default project's `golive/<env>.yaml` and `channels.yaml`, and the brand, allowed domains and keys (`harness/`, `runtime.yaml`). Every other project keeps its own under `projects/{slug}/` (its repository's root once it has one): `environments/<env>.yaml` (`uses: <shared target>` runs it on one of the organization's targets; its own keys win), `golive/<env>.yaml` (`widget`, `hosted_page`, `agents`) and `channels.yaml`; `widgets/<agent>/` stays with each agent. A project with no environments of its own uses the shared targets (only those its `project.yaml` `environments:` lists, when it lists some). These files are Deploy, Go live and Channels in the roles matrix, in a project as in the organization.
- `GET /api/environments` → `{ current, environments, scope: project|organization, project?, listed? }`: the current project's (the `x-agentkubeapp-project` header; none: the default project's). `?scope=org` lists the organization's shared targets.
- `GET /api/golive` → `{ project, scope, environments: [{ name, path?, uses?, golive: { environment, path, widget, hostedPage, agents, ignored } | null }], channels: [{ type, agent?, binding?, direction?, secret?, from }], ignored }`: the current project's go-live per environment and its channel bindings (its `channels.yaml` and `project.yaml` `channels:`). Never another project's file; an entry naming another project's agent is dropped and listed in `ignored`. `secret` is the reference as written, never a value.

A project with its own repository is shown at the same paths as before: that repository's `agents/`, `skills/`, `tools/`, `knowledge/`, `tests/`, `files/` and `widgets/` at those paths, the rest of its root (`project.yaml`, `requirements.md`, `knowledge.yaml`, `.agentkubeapp/policy/grants.yaml`, and its own `environments/`, `golive/` and `channels.yaml`) under `projects/{slug}/`. A file of the project the repository does not have yet is read from the organization repository's `projects/{slug}/`; writes go to the repository that holds the file, and a new agent, skill, tool, test or knowledge file made from the project (the `x-agentkubeapp-project` header) goes to the project's repository. Organization files (`AGENTS.md`, `runtime.yaml`, `providers.yaml`, `.mcp.json`, `teams.yaml`, `knowledge.yaml`, the policy) stay in the organization repository; MCP servers come from the organization's `.mcp.json` for every project. Self-hosted, `AGENTKUBEAPP_PROJECT_DIRS` (`slug=/path,other=/path`, or a JSON object) points projects at checkouts as configuration; pointers set through the API are kept in `.agentkubeapp/project-repos.json` in the organization folder (local state, never committed). Hosted, the pointers are part of the organization's record.

## Sessions (talk to a customer agent, used by the Test tab and the widget)
- `POST /api/sessions` body `{ agent, source? }` → `{ id, agent, step: 1, captured: {}, source? }`. `source` names where the session came from (`widget`, `chat`, `preview`); see the Go live section.
- `GET /api/sessions/{id}` → `{ id, agent, step, captured, source?, status: 'active'|'waiting_human'|'ended'|'resolved', transcript: Message[], trail: Hop[], workers, waitingWorker }`
- `POST /api/sessions/{id}/messages` body `{ text }` → `text/event-stream` of Events (below). While the session is `waiting_human` the text is appended to the transcript for the person handling it and the stream returns only `state` and `done`; no model call is made.
- `GET /api/sessions/{id}/events` → a long-lived `text/event-stream` subscription (keepalive comment every 10 s, closes when the client disconnects) that receives `human` and `handback` events while a person handles the session.
- `POST /api/sessions/{id}/stop` → `{ ok: true, wasRunning: boolean }`. Aborts the session's in-flight turn: the model request is cancelled through the adapter's signal and the open stream ends with `stopped`, `turn_summary`, `state`, `done`. No routing is applied. `wasRunning: false` when no turn was in flight.
- `POST /api/sessions/{id}/reset` body `{ step? }`. Clears facts, transcript, trail and worker state; the session's worker sessions are deleted.
- Signed-in users (widget, hosted chat, preview): `POST /api/sessions` also takes `token` (a widget token, below); the session then carries `signedUser: { email, until }` (returned by create and `GET`). 401 for a bad or expired token, 403 when the token does not cover the agent, 400 on other sources. `POST /api/sessions/{id}/identify` body `{ token }` → `{ ok, signedUser }` signs the session again with a fresh token; 409 when the session is signed by another user.
- `POST /api/widget/tokens` body `{ email, agents?, ttl?, audience? }` → 201 `{ token, email, agents, expires, ttl, audience }` (`cache-control: no-store`). `audience` is `widget` (the default) or `builder` (a token for the embedded builder, below); a token used where its audience does not open is refused (the builder answers 401, the widget's and every other route 403). For an `api` (or `full`) key, from your server, for any email (a `builder` audience only with the key's builder sign-in switch on, and never for an Owner or Admin: see "The embedded builder" below); or a signed-in member with Go live write, for their own email only, either audience (403 `{ error: 'forbidden', message }` for anyone else's). `ttl` is minutes, 5 to 15 (default 10). The token (`awt_…`) is HMAC-signed, bound to the organization and the agents, and dies with its key; a member's own token records them and dies when they are removed or lose Go live write, and a key's token for a member dies when that member is removed (checked on every use, where the runtime knows its members: hosted, or a licensed self-hosted runtime). As `Authorization: Bearer awt_…` a widget token reaches only the Inbox list, item, pick and decision routes, acting as `email` (see `widget.md` "Signed-in users").

Worker sessions (children with `parentId`) are deleted when the parent ends or resolves. They are not listed by the sessions routes.

`Message` is `{ role: 'user'|'assistant'|'human', text, agent?, name?, ts }`. `human` turns are replies a person wrote from the Inbox; `name` is their display name (derived from the email). The engine shows the model a human turn on the agent's side of the history, labelled as a person's words.

## Inbox (handoffs waiting for a person)

Without console sign-in, identity is a `?as=<email>` query, a body field `as`, or the `X-AgentKubeApp-User` header, matched against team membership in `teams.yaml`. A person sees the queues of their teams plus the `unassigned` queue (handoffs whose agent names no team, or a team that is not in the file). Real sign-in is Phase 3.

- `GET /api/inbox?as=<email>[&q=][&state=][&tag=][&sort=newest]` → `{ as, name, teams: string[], items: InboxItem[] }`. `teams` are the ids this person belongs to (empty when the address is in no team; then `items` is empty too). `q` searches the agent, the team's name, the reason, the packet's summary and facts and the customer's name (never the transcript). `state=todo,in_progress,done` keeps items in any of those states; `tag=<tag>` keeps items with every tag given (both repeatable or comma-separated; they combine with `q`, within what the person may see). Items are ordered customers waiting first, then `todo`, `in_progress`, `done`, the newest first within each; `sort=newest` orders by the newest only. Each item has `priority: 'high'|'normal'`, `waitingSince?` (ISO: when the customer's unanswered message was sent) and `followUps?: { since, first?, second? }` (the automatic follow-ups sent in that wait); see docs/public/reference/agent-file.md "Waiting customers".
- `GET /api/inbox/{id}?as=<email>` → `{ item: InboxItem, session }` (the item with `priority` and `waitingSince` as in the list) with the session as `GET /api/sessions/{id}` returns it (the live transcript). 403 when the person is not in the item's team.
- `POST /api/inbox/{id}/pick` body `{ as }` → `{ item }`. 409 when someone else has it or it is returned or closed.
- `POST /api/inbox/{id}/messages` body `{ as, text }` → `{ ok, message, delivered }`. Only the person who picked it may reply (409 before a pick, 403 for someone else). The text is appended to the session transcript as `{ role: 'human', name, text }` and delivered as a `human` event to every open subscription of that session; `delivered` is how many there were.
- `POST /api/inbox/{id}/handback` body `{ as, step? }` → `{ item, session }`. The session becomes `active` at `step` (default: the step it stopped on; 400 for a step the agent does not have), the item becomes `returned`, and the subscription receives `handback { step }` then `state`.
- `POST /api/inbox/{id}/close` body `{ as }` → `{ item }`. The item becomes `closed`; a session still waiting is `ended`.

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
- `GET /api/teams` → `{ teams: Team[], members: string[], yaml: string | null, diagnostics }`. `members` is every email across teams (the Inbox's "Who are you" list); `yaml` is the raw file, null when absent.
- `PUT /api/teams` body `{ yaml }` writes `teams.yaml` (422 with `diagnostics` when it has errors; warnings are returned and the file is written). Agents whose `builder.handoff.team` names no team re-validate on the write.
- `GET /api/teams/{id}/notify` → `{ team, channels: { teams: { name, settings: { webhook: { label, set } } } } }`: whether each team channel setting is set, never its value. `PUT /api/teams/{id}/notify/teams` body `{ settings: { webhook } }` (https only) sets the team's Teams Workflows webhook; `DELETE` removes it. Write on Team.
- `GET /api/channels/teams`, `POST /api/channels/teams/connect` body `{ settings: { app_id, app_password, tenant? } }`, `DELETE /api/channels/teams`: the Microsoft Teams bot (the password is never answered). `POST /api/channels/teams/receive` is the bot's messaging endpoint: no sign-in, a valid Bot Framework token required (401 otherwise).

`Team` is `{ id, name, members: string[], channels: ('chat'|'email')[], email?, hours?, pick: 'queue'|'round-robin', wait?: { off?, first?, second?, messages? } }`. See docs/public/reference/agent-file.md "teams.yaml".

## Build chat

The console's **Build** chat uses `/api/builder/sessions` (create, send a message and read the `text/event-stream` reply, stop, read, mark seen). These routes serve AgentKubeApp's agent-building service; their messages and events are not a stable public contract and may change without notice.

## Providers
- `GET /api/providers` → `{ default, builder, embedding, providers: [{ id, protocol, base_url, hasKey, models?, region?, note?, capabilities? }] }` (`hasKey` is true for Bedrock when AWS credentials are present; `builder` and `embedding` are the `<provider>/<model>` refs from providers.yaml or null). The Models cards call `GET /api/providers/{id}/models` once per keyed provider as the live check: answered means Connected.
- `POST /api/providers/test` body `{ model }` → `{ ok, latencyMs, reply?, error? }`
- `PUT /api/providers` body `{ yaml }` writes providers.yaml
- `GET /api/providers/registry` → `{ entries: [{ id, name, protocol, base_url, api_key_env?, auth?, headers?, capabilities?, region?, models?, note?, yaml }] }` — the shipped entries (anthropic, bedrock, openrouter, azure-openai, groq, together, ollama); `yaml` is a providers.yaml snippet
- `GET /api/providers/{id}/models` → `{ provider, models: [{ id, capabilities? }], cached }` through the adapter's `listModels`, cached 60 s per provider; 404 for an unknown provider, 502 when the listing fails
- `POST /api/providers/openrouter/connect/start` → `{ url, state }` — the OpenRouter PKCE authorize URL; open it in a popup
- `GET /api/providers/openrouter/callback?code&state` — exchanges the code, writes `OPENROUTER_KEY` to `.env`, adds `openrouter` to providers.yaml, reloads, and redirects (302) to `/#/settings/models?connected=openrouter` or `…&error=<message>`. See `providers.md` "Connect OpenRouter".

- `POST /api/providers/{id}/key` `{ key, registry?, base_url?, region? }` → `{ ok, provider, env, envFile, added }` (docs/public/reference/providers.md "Add key"); `GET /api/providers/signin` → `{ flows }`; `POST /api/providers/openai/connect/start`, `GET /api/providers/openai/callback` when "Sign in with ChatGPT" is enabled

## Skills and actions (workspace pages)
- `GET /api/skills` → `{ skills: [{ name, path, description, body, usedBy: string[], diagnostics, inProject }] }` — every `skills/<name>/SKILL.md`; `usedBy` lists agents whose frontmatter `skills:` names it. `inProject`: the project whose repository holds it (null: the organization's). Without a project header (the organization's Settings) every project the caller sees is listed; with one, that project's and the organization's only. `GET /api/tools` the same.
- `POST /api/skills` body `{ name, description, body? }` → 201 `{ ok, path }` — writes `skills/<slug>/SKILL.md` with the frontmatter and a starter body; 400 without a name or description, 409 when the folder exists
- `GET /api/actions` → `{ servers: [{ name, kind: 'http' | 'stdio', target, status: 'ok' | 'error', error?, tools: [{ name, description? }] }], usedBy: { [tool]: string[] }, configured, diagnostics }` — the MCP servers in `.mcp.json`, each connected lazily to list its tools; a server that does not answer is reported with its error. `.mcp.json` itself is edited through the file routes.

## Agents
- `GET /api/agents` and `GET /api/agents/{name}` carry `access: 'public' | 'signed-in' | 'members' | 'teams'` (the file's `access:`, `public` when absent, `members` for `private`) and, for `teams`, `accessTeams: string[]`. An agent that is not public refuses whoever its level does not let in: create 403 (`private: true, access: <level>`), a message or approval answer 401 with `expired: true` once a signed user's token has lapsed (see `widget.md` "Who may talk to an agent").
- `DELETE /api/agents/{name}[?keepMemory=1]` → `{ ok, keptMemory }` — removes `agents/<name>.md` and `agents/<name>/` (instructions, memory); with `keepMemory=1` the memory (the `memory/` folder, or the agent's rows in the memory database) is archived under `<name>@deleted-<time>` (returned as `memoryArchive`), so a new agent with the same name starts empty. There is no restore route; the archive stays in the memory store under that key. Pending memory proposals for the agent are dismissed. 404 for an unknown agent.

## Organization, domain restrictions, API keys
- N7, Owner only: `PUT /api/access/origins` and `POST /api/access/origins { add | remove }` (the allowed origins and `enforce_origins`), `PUT /api/access/embed` and `POST /api/access/embed/rotate` answer `403 { error: 'forbidden', need: 'settings.write', owner: true, message }` for anyone but an Owner. Effective organization roles count, so an Owner through a group passes. An Admin still reads them (`GET /api/access`). A files-API write of `runtime.yaml` (`PUT /api/files/runtime.yaml`, `POST /api/files/apply`, `DELETE`) that changes `access.allowed_origins`, `access.enforce_origins`, `access.embed_builder` or `access.embed_key` gets the same 403 for anyone but an Owner. Each change writes the audit event `access.embed.changed` `{ via, changes: { <field>: { from, to } } }` with who made it. `embed_key` is logged as its fingerprint (`p_` + 12 hex), never its value.
- `GET /api/access`, `PUT /api/org`, `PUT /api/access/origins`, `POST /api/access/keys`, `DELETE /api/access/keys/{key}` — see `widget.md` "Access". `PUT /api/access/keys/{id}/builder-signin` body `{ on: boolean }` → 200 `{ …access view, key }`: whether an `api` or `full` key may sign people in to the builder (an Owner only: 403 otherwise; 400 for another scope or body; 404 for an unknown id). `POST /api/access/keys` also takes `builder_signin: true` (an Owner only). The keys list shows `builder_signin: true` on a key that may. `POST /api/sessions` with `source: widget | chat` takes `org` and `key` and answers 403 when the workspace's access rules refuse them.

## Tools, MCP servers and deploy components
- `GET /api/tools` → `{ tools: [{ name, path, tool, schema, usedBy, diagnostics }], dir }`; `POST /api/tools` (a ToolFile) writes `tools/<name>/TOOL.md`; `POST /api/tools/{name}/test` `{ args }` → `{ ok, result | error, ms }`. See `tools.md`.
- `POST /api/actions/reconnect` → `{ servers }` — closes every MCP connection and connects again; same shape as `GET /api/actions`.
- The business and demo MCP servers run as their own services (see `tools.md`): `/mcp` and `GET /api/health` → `{ ok, role: 'mcp', mode: 'business' | 'demo', data, tools, toolsDir, auth }`.
- `GET /api/deploy/components` and `GET /api/deploy/{target}?components=…`; see `deploy.md`.

## Go live (`widget.md`)
- `GET /w.js` → the chat widget script (`text/javascript`; 404 when not available)
- `GET /chat/{agent}` → `text/html`, the hosted chat page: the widget inline for that agent, `<title>` = the agent's name. 404 for an unknown agent. `?preview=1` renders the Go live preview: query params `accent`, `position`, `welcome`, `name`, `avatar` map to the widget's `data-*` attributes, `inline=1` picks the inline variant, `nobrand=1` hides the brand line; sessions from it carry `source: 'preview'`.
- `GET /builder.js` → the embeddable builder script
- `GET /embed-preview.html?accent=&agent=&theme=` → a page with one `<agent-builder runtime="/">`, for Settings → Embed the builder
- `GET /api/reachability` → `{ mode: 'cloud'|'local', publicUrl?, reachable: boolean, checkedAt?, error? }`. `mode` is `cloud` when `AGENTKUBEAPP_PUBLIC_URL` is set (the customer exposed the runtime or runs it in their cloud): the runtime fetches `<publicUrl>/api/health` with a 5 s timeout and caches the result for 60 s; `?refresh=1` probes again. `local` means the variable is unset: not reachable from the internet, and the Go live tab shows the two options (relay: decision pending, not built; expose it yourself).
- `GET /api/stats` → `{ agents: { [name]: { sessions, lastSessionAt, sources: { widget?, chat? } } } }` from `.agentkubeapp/stats.json`

## Knowledge (docs/public/reference/agent-file.md "Knowledge")
- `GET /api/knowledge` (`?agent=<name>`: only what that agent may read: organization-wide, its project's, its own) → `{ sources: Source[], store: 'postgres'|'files', embedding: { provider, model: string|null } | null, embeddingError?, diagnostics }`. Each source has `inProject` (its repository's project, its `project:` tag, or for a source tagged only `agent:` that agent's project; null: organization-wide); project filtering as for skills. `Source` is the `knowledge.yaml` entry plus `{ name, status: 'new'|'indexed'|'indexing'|'failed'|'stale', chunks, documents, lastIndexed?, error?, job?, changed?, nextRefresh?, usedBy: [{ agent, step? }] }`. `model: null` means the provider's default embedding model. `changed` counts files added, changed or removed since the last index (folder and uploads sources). 503 when the runtime has no knowledge service.
- `POST /api/knowledge/sources` body `{ id, kind: 'website'|'folder'|'uploads', url?, include?, path?, refresh?, name?, index?: boolean }` → 201 `{ source, job?, diagnostics }`. Writes `knowledge.yaml` and starts indexing unless `index: false`. 422 with `diagnostics` on an invalid or duplicate source.
- `PUT /api/knowledge/sources/{id}` body `{ refresh?, url?, include?, path?, name? }` → `{ source, diagnostics }` (kind and id cannot change).
- `DELETE /api/knowledge/sources/{id}` → `{ ok: true }`. Removes the source from `knowledge.yaml` and its chunks from the index.
- `POST /api/knowledge/sources/{id}/index` → 202 `{ job }`. Starts a background job (returns the running one when one is in flight).
- `GET /api/knowledge/jobs/{id}` → `{ id, source, status: 'running'|'done'|'failed', phase: 'fetching'|'embedding', done, total?, lastItem?, error?, startedAt, finishedAt? }`. `total` is unknown while a website is being crawled. Poll it for the progress line.
- `POST /api/knowledge/uploads` multipart/form-data with one or more `file` fields → 201 `{ files: string[], skipped: string[], source, job? }`. Files are saved under `knowledge/uploads/` (basename only, unsafe characters replaced); an `uploads` source is added to `knowledge.yaml` when none exists, and indexed. Files of other types are listed in `skipped`.
- `POST /api/knowledge/test` body `{ query, sources?: string[], k? }` → `{ passages: [{ source, path, locator, text, score }] }`. What an agent would be given for that message. Only sources of projects the caller sees; a source tagged only `agent:` belongs to that agent's project. 502 when embedding fails.

## Memory
- `GET /api/memory/{agent}` → `{ index, files: [{ path, title, type, learned, body }], proposed: [{ id, text, type, session }] }`
- `POST /api/memory/{agent}/proposals/{id}` body `{ action: 'accept'|'dismiss' }`

## Health, version, deploy (docs/public/reference/deploy.md)
- `GET /api/health` → `{ ok, agents, builder, license: { required, state, org?, expires? }, workspace, environment, runtimeId }`; `environment` is this deployment's tag (`AGENTKUBEAPP_ENVIRONMENT`, `local` when unset; shown as a pill in the console header, highlighted for prod-like names) and `runtimeId` the runtime's id, derived from its public key and kept in `.agentkubeapp/runtime.json` (the private key is in the operator's secret store); `workspace` is the first H1 of `AGENTS.md`, else the folder basename; `license.state` is `ok`, `not required`, or why the token fails (`missing`, `expired`, `bad signature`, `malformed`, `not yet valid`)
- `GET /api/version` → `{ version, build, node, mode: 'postgres'|'files', folder }`; `build` is `AGENTKUBEAPP_BUILD` from the image (null in a dev checkout)
- `GET /api/deploy/targets` → `[{ id, name, note, status: 'ready'|'placeholder', mono }]` (docker, podman, cloudrun, appservice, aws)
- `GET /api/deploy/{target}?image=&port=&databaseUrl=` → `{ target, files: [{ name, content }], commands: string[], steps: string[], envKeys: string[] }`; the image defaults to `agentkubeapp/gateway:<latest version>`, the port to `4000`; `envKeys` are the `${VAR}` names in the folder's providers.yaml; 404 for an unknown target
- `GET /api/deploy/latest` → `{ version }`, the newest published version

## Events (server-sent, `data:` JSON per line)
```ts
type Event =
  | { type: 'message_start'; id: string; role: 'assistant'; agent: string }
  | { type: 'text'; delta: string }
  | { type: 'block'; block: Block }           // a structured block in the reply
  | { type: 'routing'; from: number; to: Target; via: 'specific'|'model'|'else'|'stay'; agent: string }
  | { type: 'action'; skill: string; args: Record<string,string>; result?: unknown; error?: string }
  | { type: 'transfer'; from: string; to: string; packet: Packet }
  | { type: 'handoff'; packet: Packet }
  // Inbox: right after `handoff`, the queue item created for the team. Not emitted for worker sessions (they ask the customer instead).
  | { type: 'inbox_item'; id: string; team: string }
  // On the session's event subscription only (GET /api/sessions/{id}/events): a person's reply, and the hand-back to the agent.
  | { type: 'human'; name: string; text: string; team?: string } // team: the team's display name (absent for the unassigned queue)
  | { type: 'handback'; step: number }
  // An automatic follow-up while the customer waits for the team: message_start { auto: true }, text, follow_up, done.
  // Fixed text, no model call; in the transcript as { role: 'assistant', auto: true }.
  | { type: 'follow_up'; which: 'first'|'second'; text: string }
  | { type: 'memory_proposed'; id: string; text: string }
  | { type: 'guardrail'; mustSay: string; appended: boolean }
  // Knowledge retrieval ran for this reply (the step or agent lists sources): the passages the model was given, in rank order.
  // Emitted right after message_start and before the first text delta. The UI shows "From: <source> › <path>" that expands to the passages.
  | { type: 'sources'; passages: [{ source: string; path: string; locator: string; text: string }] }
  | { type: 'state'; step: number; captured: Record<string,string>; status: string }
  | { type: 'error'; message: string }
  // Progress while a turn runs.
  | { type: 'status'; phase: 'thinking'|'writing'|'validating'|'retrying'|'waiting_tool'; detail?: string; attempt?: number; of?: number; model?: string }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; delta: string }          // argument text (JSON) for live rendering
  | { type: 'tool_call_end'; id: string; name: string; args: unknown; result: unknown; ok: boolean }
  | { type: 'usage'; promptTokens: number; completionTokens: number; model: string }
  // The turn was stopped through the stop route. Always followed by turn_summary, state, done.
  | { type: 'stopped' }
  // Orchestration (steps with `run` rows, docs/public/reference/agent-file.md "Run rows: semantics"): one lane per worker.
  | { type: 'worker_start'; id: string; agent: string; item?: string; index: number; of: number }
  | { type: 'worker_update'; id: string; step: number; finding?: string; status: 'running'|'waiting'|'done'|'failed' }
  | { type: 'worker_question'; id: string; agent: string; question: string; options: string[] }   // next message goes to this worker
  | { type: 'worker_end'; id: string; ok: boolean; collected?: Record<string,string>; error?: string }
  | { type: 'collect'; into: string; count: number }  // the parent's fact `into` now holds a JSON list of `count` entries
  // Right before `state` on every turn : model calls made, wall time, how the turn ended.
  | { type: 'turn_summary'; calls: number; ms: number; outcome: 'completed'|'stopped'|'timeout'|'error' }
  | { type: 'done' };
```

Every turn closes with `turn_summary`, `state`, `done`. `calls` counts model calls including a timeout retry, so the UI can show "· 3 calls"; `outcome` is `stopped` after a stop, `timeout` when a model call timed out twice, `error` when an `error` event was emitted, otherwise `completed`. A stopped turn emits, in this order: `stopped`, `turn_summary`, `state`, `done`. Nothing else is emitted after the stop fires: no text, block, tool event or error.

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

## Console sign-in

On whenever a control plane is configured (`AGENTKUBEAPP_CONTROL_URL`), or by `AGENTKUBEAPP_AUTH=on|off`. When on, every `/api/*` route needs a session cookie or `Authorization: Bearer <key>` with an `api`-, `builder`- or `full`-scope key (Settings › API keys), except the public set: `/api/health`, `/api/version`, `/api/auth/*`, `/api/license/callback`, `/api/sessions` and `/api/sessions/*` (the widget and hosted page, gated by API keys and domain restrictions), `/api/reachability`, and everything outside `/api` (the console files, `/w.js`, `/builder.js`, `/chat/*`). A refused call answers `401 { error: 'sign in required', signin: '/api/auth/start' }`. An api-scope key reaches only the agent actions, with the same rules as on AgentKube.app (see the SDK reference, "Sign in"): listing and reading agents, running and chatting with them, reading conversations and their files, and answering approvals; every other route (the builder, files, settings, keys, providers, policy, members) answers `403 { error: 'forbidden', message }` for a key. A builder-scope key is the embedded builder's and reaches only what the element calls: the builder chat (`POST /api/builder/sessions`, `GET /api/builder/sessions/{id}`, its `messages`, `stop`, `reject`, `apply`, `seen`, `archive` and `identify`), what it reads to show itself (`GET /api/auth/me`, `/api/health`, `/api/agents`, `/api/agents/{name}`, `/api/folder`, `/api/stats`, `/api/reachability`) and the builder's own Create and Apply (`PUT /api/files/{path}`, `POST /api/files/apply`), which must name the builder chat they came from (`builderSession`) and never change `runtime.yaml`. Everything else (members, policy, keys, the licence, settings, providers, the agent actions) answers the same 403. A key with both scopes gets both. A builder key limited to some agents is refused the builder (it works across agents). A full-access key (`full`, an Owner's, always expiring: 401 once expired) acts with the Owner role on every route except managing API keys (`GET /api/access`, `/api/access/keys`, `/api/access/origins`, `/api/access/embed` answer the same 403). A builder key is for your servers: from a page on another origin it answers 403. A builder key's chat may carry the signed-in user of the page embedding it (a builder token: `token` in `POST /api/builder/sessions`, or `POST /api/builder/sessions/{id}/identify { token }`); a builder key's Apply and file writes for that chat are then made as that user while the token is valid (401 `{ expired: true }` after, or once its minting key is revoked or its member removed), else as the key. A user whose token an `api` key minted is attributed as `<email> via API key <key id>`, never as the user alone; a token the person got by signing in (their own, or through the public key) commits as them.

**The embedded builder (G4, H2).** `<agent-builder pk="pk_…">` on another site sends a **builder token** (`awt_…`, audience `builder`, 15 minutes) as `Authorization: Bearer` on every call. The token names a person; the call then acts as that person with their own role (the same permissions and approval flow as in the console), and it reaches only the builder key's routes above (anything else: 403). A builder token is made three ways, each only for an allowed origin while embedding is on:

- `GET /builder-signin?pk=&origin=&state=&nonce=` (hosted: `/builder/{org}/builder-signin`): the Sign in pop-up. Signed in as a member of the organization, it posts `{ type: 'agentkube-builder-token', state, nonce, token, email, expires }` to the opener at exactly `origin`, then closes.
- `POST /api/builder/token` body `{ pk, idToken }` → `{ token, email, expires, ttl, audience: 'builder' }`: the host app's own ID token from the organization's single sign-on provider, checked (signing keys, issuer, an audience in the trusted apps, expiry, email domain, membership or joining by the single sign-on rules) and never stored. Hosted only; a self-hosted runtime answers 501.
- `POST /api/widget/tokens { email, audience: 'builder' }` from your server with an `api` (or `full`) key whose **may sign people in to the builder** switch is on (`builder_signin`, off by default; an Owner sets it: `PUT /api/access/keys/{id}/builder-signin { on }`, `aka keys builder-signin <key> on|off`). Refusals (403 `{ error: 'forbidden', message }`): the switch off; the person an Owner or Admin (their own organization roles or their groups'); not a member; or a runtime that does not know its members' roles (self-hosted without sign-in or a licence). The token carries the key's agents when the key is limited to some (held to the key's rule: agent pages and lists only, the builder chat answers 403). Every use checks again (the key and its switch, the person still a member and not an Owner or Admin): 401 otherwise. Every call with such a token is logged with the key's id, and its changes are made as `<email> via API key <key id>` (hosted: the commit's author).

`POST /api/builder/token` body `{ pk, token }` refreshes one still valid. Origins (the builder's CORS, the exchange and the pop-up): exact ones only, `https://host[:port]`, or `http://localhost[:port]` / `http://127.0.0.1[:port]`. The builder ignores wildcard entries (`https://*.x`) in the allowed origins, while the widget keeps using them. Refusals: 401 for a public key that is not the current one, 403 for an origin not allowed, 429 beyond 60 exchanges a minute per public key, 400 for another body. `POST /api/builder/sessions` with a builder token: 429 beyond 30 every 10 minutes per public key. An ended token answers 401 `{ expired: true }`. Rotating the public key (`POST /api/access/embed/rotate`, an Owner only) ends every token made with the old one.

Trusted apps (the audiences single sign-on pass-through accepts): `GET /api/org/sso/trusted-apps` → `{ apps: [{ app, added, by }], sso }` (Settings read); `POST /api/org/sso/trusted-apps { app }` → 201 and `DELETE /api/org/sso/trusted-apps/{app}`, an Owner only (403 otherwise, 409 duplicate, 404 not listed).

- `GET /api/auth/me` → `{ enabled, control, user: { uid, email, org, role } | null }`.
- `GET /api/auth/start` → 302 to the control plane's `/signin?return=<origin>/api/auth/callback&runtime=<workspace>&purpose=session`.
- `GET /api/auth/callback?code=` → the runtime exchanges the code server to server, checks that the person belongs to this runtime's organization (the licence's org, else `org.id` in runtime.yaml), sets the `ak_session` cookie (HttpOnly, SameSite=Lax, Secure on https, 12 hours, HMAC-signed with the session secret from the secret store: `AGENTKUBEAPP_SESSION_SECRET` or `AGENTKUBEAPP_SECRETS_DIR/session-secret`) and goes to `/`; a stranger is sent to `/#/signin?error=…` with no cookie. An owner signing in to a runtime that has no licence yet is sent on through `/api/license/connect`.
- `POST /api/auth/logout` clears the cookie.

The console shows a Sign in page until there is a session and the signed-in email with Sign out in the sidebar. The embedded builder (`<agent-builder pk="…">`) passes the signed-in person's builder token instead (above), sent as a bearer on every call; an API key from a page gets 403 on the builder. The runtime never sees a password: identity is the control plane's.

## Onboarding in the console

`GET /start` serves the onboarding page in console mode: Create an account is already done, New environment, Download and run, Connect, and in Advanced mode the first version; Skip onboarding goes to the console. It calls `PUT /api/org/environments/{name}`, `POST /api/org/bundles` (proxied to the account server with the licence, naming the signed-in owner; the zip and its `X-Bundle` metadata pass through) and `GET /api/org/onboarding/{env}` (progress). Reached from the account menu's **Get started**.

## Empty folder

A runtime started on an empty folder (no `AGENTS.md`, no `agents/`) without `AGENTKUBEAPP_DEMO=1` writes the starter files: `AGENTS.md`, `README.md`, `providers.yaml` (no keys), `runtime.yaml` with the org id from `AGENTKUBEAPP_LICENSE` when there is one, `.mcp.json`, `.gitignore`, and empty `agents/`, `skills/`, `tools/`. The same files the onboarding bundle's "Start empty" ships, so a folder born either way looks the same.

## Organization: members, environments, runtimes

Proxied to the control plane with the runtime's licence, naming the signed-in person (owners change, members read): `GET /api/org/members`, `POST /api/org/members { email, role }`, `DELETE /api/org/members/{email}`, `GET|PUT /api/org/environments` (tags), `GET /api/org/environments/defined`, `PUT|DELETE /api/org/environments/{name}` (environments as objects: tags, target, components, image, URLs), `GET /api/org/runtimes`. The runtime checks in with the control plane every minute (`AGENTKUBEAPP_CHECKIN_INTERVAL_MS`) with its version and the URLs of its services (console, widget from `AGENTKUBEAPP_PUBLIC_URL`, the `url` MCP servers in `.mcp.json`); Deploy › Environments shows them and whether each environment's runtime is connected. Shown under Settings › General as Members and Environments; the Deploy page offers the environment tags and stamps the chosen one into the rendered deployment (`GET /api/deploy/{target}?environment=qa2`, `{{environment}}` in the templates; docker defaults to `local`, cloud targets to `prod`).

## Licence

A licence is required on a self-hosted runtime connected to AgentKube.app, or when `AGENTKUBEAPP_LICENSE_REQUIRED=1`. The token in `AGENTKUBEAPP_LICENSE` is `akl1.<payload>.<signature>` (base64url; payload `{ v: 1, org, iat, exp }`; Ed25519 signature over `akl1.<payload>`), verified offline against the embedded public key or `AGENTKUBEAPP_PUBLIC_KEY`. When required and not valid:

- `PUT /api/files/agents/<name>.md` and `POST /api/files/apply` with `content` for a path that is not yet an agent → `402 { error, license }`. Editing an existing agent, skills, tools, knowledge and every other file are unaffected.
- Starting or continuing a Build chat → `402 { error, license }`, before any model call.
- Customer sessions, the widget, the inbox and every other route keep working: a lapsed licence never stops a live agent.

Activation and renewal (`/api/license`, `/api/license/connect`, `/api/license/callback`): see `docs/guides/self-hosted.md`.

The verifying key: `AGENTKUBEAPP_PUBLIC_KEY` (`dev` names the development key), else the baked production key in production images, else the development key in a checkout. A production image with no key reports `license.state: 'no public key'` and verifies nothing.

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

When a chat hangs, stop the turn (Ctrl-C in `aka agent <name> chat`, **Stop** in the console) and open the conversation in **Conversations**, or read it with `aka conversation <id>`.
