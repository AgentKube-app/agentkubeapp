# Agent file spec v0

An agent is one markdown file: YAML frontmatter plus a body of headings. Standard frontmatter keys follow the subagent convention other hosts read. Everything AgentKubeApp adds lives under `builder:`. Other hosts ignore `builder:` and run the file as a plain assistant.

## Frontmatter

```yaml
---
name: intake-desk                 # required, file name without .md
description: Greets new patients  # required, one line
model: default                    # optional, "default" or provider/model from providers.yaml
tools: [find-patient]             # optional, MCP tool names from .mcp.json
skills: [collect-visit]           # optional, folders under skills/
knowledge: [website, policies]    # optional, source ids from knowledge.yaml every step answers from (a step's own rule overrides)
access: members                   # optional, public | signed-in | members | { teams: [hr, finance] } (absent: public; private = members); see widget.md
builder:
  type: intake                    # intake | support | scheduler | sales | custom
  memory: local                   # local | cloud; absent = no memory, except in chats run in an AI app, the CLI or an SDK (see "Memory")
  memoryProject: true             # optional, default false: also read this project's shared memory (see "Memory")
  memoryDaily: true               # optional, default false: write one digest a day under memory/daily/ (see "Memory")
  channels: [chat]                # chat
  handoff:
    team: on-call                 # team key in teams.yaml
    via: [chat, email]
    wait: 60s - 180s              # optional: the follow-up waits while a customer waits for the team, or off (see "Waiting customers")
  stats: [turns, resolution, handoff]
---
```

## Body

The body is a sequence of H1 sections. Two kinds are recognized. Any other H1 is kept as free prose that is included in every turn.

### `# Guardrails`

Bullet lines. A line starting with `Must say:` followed by a quoted phrase is enforced in code before a reply is sent. Everything else is an instruction to the model.

```markdown
# Guardrails
- Never quote a repair cost.
- Must say: "A technician will contact you within 2 hours." before ending.
```

### `# Step N: Name`

Steps are numbered from 1 with no gaps. Each step has properties, prose, and rules.

```markdown
# Step 2: Maintenance intake
mode: guided
instructions: steps/maintenance-intake.md
Ask for the unit number and a short description. Ask whether it is an emergency.
- capture: unit, issue, urgency
- if like "emergency" -> do create-ticket(priority=urgent), handoff
- if specific "no" -> step 4
- do send-email(to=leasing@example.com, template=showing-request)
- run agents [order-lookup, stock-check] together -> step 3
- run agent item-check for each items (max 10) together -> step 3
- collect: findings -> research
- knowledge: website, policies
- else -> step 2
## Guardrails
- Confirm the unit number before creating a ticket.
```

Properties, each on its own line directly after the heading, all optional:

- `mode:` `scripted` | `guided` | `autonomous`. Default `guided`.
- `instructions:` a path relative to the agent file, loaded only when this step is active. It must be in the agent's own folder (`<name>/<topic>.md`, that is `agents/<name>/`) or the shared steps folder (`steps/<topic>.md`), with no `..`, and never in a `memory/` folder; anything else is an error.
- `acknowledge: quiet | brief` (default quiet): when a `do` action runs and the destination step speaks in the same turn, `quiet` drops the step's own line so the customer gets one message with the result; `brief` keeps a short line first ("one moment while I look that up").

Prose: any non-bullet, non-property line. In `scripted` mode a line starting with `Say exactly:` followed by a quoted phrase is spoken verbatim by code when the customer arrives on the step. While the customer stays on the step (for example, a fact is still missing), the model's own reply is used so it can ask for what is missing; the scripted line is spoken again only when the step ends the conversation, resolves, or hands off.

Rules, one per bullet:

- `capture: a, b, c` declares the facts this step owns.
- `if like "<text>" -> <sequence>` is judged by the model, restricted to this step's declared branches.
- `if specific "<text>" -> <sequence>` is matched in code first, case-insensitive, whole message or exact value.
- `else -> <sequence>` is required, exactly once.
- `do <skill>(<k=v, ...>)` runs an action from skills or tools. Arguments may reference captured facts as `{unit}`.
- `run agents [a, b] together|in order -> step N` runs other agents in the folder as workers when this step is entered, then moves to step N. See "Run rows: semantics".
- `run agent <name> for each <captured list> (max N) together|in order -> step N` runs one worker per item of a captured list.
- `collect: <fact> -> <name>` gathers each worker's captured `<fact>` into the captured fact `<name>` as a JSON list in worker order.
- `on failure: wait|continue` decides what happens when a worker fails. Default `continue`. At most one per step.
- `knowledge: a, b` names the knowledge sources (ids from `knowledge.yaml`) this step answers from. Without it the frontmatter `knowledge:` list applies; without either, no retrieval runs on the step. See "Knowledge".

A sequence is a comma-separated list of zero or more `do ...` actions followed by exactly one target. Targets: `step N`, `end`, `resolve`, `handoff`, `agent <name>`.

Limits: at most five `if` rules per step. Routing is validated in code: the model may only choose among this step's declared targets, and `handoff` and `agent` destinations always come from the file, never from the model.

A step may end with `## Guardrails` and bullets, which apply only while that step is active.

## Run rows: semantics

A `run` row starts other agents of the same folder as **workers** and gathers what they find. Nothing in the parent's routing grammar changes; the row is extra work the step does on entry.

- **Fires on entry.** The row runs when the step is *entered* from another step (a branch, `else`, a transfer, or a previous row's `-> step N`). Staying on the step (`else -> same step`) does not re-run it. The step's own prose is spoken first (its scripted line or the model's reply), then the workers start.
- **Child sessions.** Each worker is an ordinary agent in the folder run in a child session of its own: its own step state and transcript, `parentId` set to the parent conversation. It starts at step 1 with no facts. Its first message is a brief: who it works for, the parent step's prose, its item (for `for each`), and the instruction to finish by reaching `resolve` or `end`. Every worker turn also sees the parent's captured facts read-only as `parent.<fact>`. After the brief, the worker is nudged with `(continue)` each turn until it reaches `resolve` or `end` (done), `handoff` (waiting), or fails.
- **together vs in order.** `together` runs workers concurrently, at most `max_workers_at_once` at a time. `in order` runs them one by one, and each brief carries the previous worker's collected facts.
- **for each.** The captured value named after `for each` is read as a list: a JSON array, or items separated by newlines or commas. `(max N)` keeps the first N items. One worker runs per item; the item is in its brief and in the `worker_start` event.
- **collect alignment.** `collect: fact -> name` writes `name` as a JSON array string with one entry per worker in run order. A worker that failed, was skipped, or did not capture the fact gives `null`, so counts always match the items. A later step reads the list from its facts like any other captured value.
- **Waiting.** A worker that routes to `handoff` asks the customer: the parent surfaces a `worker_question` with the worker's last words, keeps its step, and records the worker as waiting. The customer's next message goes to that worker, not to the parent's model. `Skip` marks the worker failed ("customer skipped"). Other workers keep running meanwhile; when several wait, they are answered one at a time.
- **Failure policy.** A worker fails on a model error, when it repeats itself without moving, or when it spends `worker_step_budget` turns without finishing. With `on failure: continue` (default) its lane ends and its collect entries are `null`. With `on failure: wait` the parent asks `Retry` or `Skip` for that worker and waits; `Retry` replays the brief from step 1, `Skip` continues with `null`.
- **Then.** When every worker is done, failed, or skipped, the collects are written and the parent moves to the row's `-> step N`, speaking that step's opening line. A step with several run rows runs them in order and follows the last row's target.
- **Stop.** Stopping the parent's turn stops the workers: running lanes are marked failed with `stopped`, nothing is collected, and the parent stays on the step.
- **Limits** live in `runtime.yaml` at the folder root, all optional:

  ```yaml
  orchestration:
    max_workers_at_once: 4             # concurrent workers in a `together` run
    max_workers_per_conversation: 20   # workers one conversation may start in total; extra items are skipped with a warning
    worker_step_budget: 12             # turns a worker may take before it is marked failed
  ```

## Knowledge

Material the business already has (its website, policy documents, uploaded files) is indexed once and retrieved per turn. The sources live in `knowledge.yaml` at the folder root:

```yaml
sources:
  - id: website
    kind: website
    url: https://northwind.health
    include: /help        # optional path prefix; only pages under it are crawled
    refresh: weekly       # manual | daily | weekly (default manual)
  - id: policies
    kind: folder
    path: knowledge/policies   # relative to the folder, or an absolute path on the runtime's disk
  - id: uploads
    kind: uploads         # files dropped through the UI land in knowledge/uploads/
```

- **Project and agent knowledge.** A source may say `project: <slug>` (only that project's agents retrieve it) and `agent: <name>` (only that agent retrieves it); a folder source under `agents/<name>/` is that agent's without saying so. A source without either is organization-wide. A source declared in a project's own repository (its `knowledge.yaml`) belongs to that project. Every indexed passage carries its source's project and agent, and an agent's retrieval reads only organization-wide passages, its own project's and its own, whatever ids it lists.
- **Ids** use letters, digits, `-` and `_`, and must be unique. An agent refers to a source by id in the frontmatter `knowledge:` list (the agent default) or in a step's `- knowledge:` rule (the step scope, which replaces the default on that step).
- **Website** sources are crawled same-origin under the `include` prefix, at most 200 pages, honoring `robots.txt`; scripts, styles, navigation and footers are dropped and headings are kept as lines. **Folder** and **uploads** sources read `.md`, `.txt`, `.html`, `.csv` and `.json` files (PDF is deferred); hidden files and files over 2 MB are skipped.
- **A step transition speaks the new step in the same turn.** When a turn moves to another step of the same agent (a model pick, an `else`, or a specific match), the departing step's line is dropped and the destination step gives its opening right away, with the customer's last message in context. The customer never sees a goodbye from one step and silence until they type again. Targets `end`, `resolve`, `handoff` and `agent` keep the departing line (it closes the conversation, or the next agent speaks).
- **Action results are spoken in the same turn.** A step's `do` actions run after the step's reply, when the routing is decided. When at least one ran and the target is a step (the next one, or the same one on a stay), that step speaks again in the same turn with `# Results of actions` in its context and a nudge to continue rather than greet. The customer sees two assistant messages: the acknowledgement ("Let me pull that up") and the result ("Your urgent visit on September 14 was $320…"). Targets `end`, `resolve`, `handoff` and `agent` do not get a follow-up: the reply already closed the conversation or the next agent speaks.

- **Indexing** splits each document into chunks of about 800 tokens with 100 tokens of overlap, cutting at headings and paragraphs first, embeds them through the provider named by `embedding:` in `providers.yaml` (else the default provider's embedding model), and stores them in Postgres with pgvector when `DATABASE_URL` is set, otherwise in `.agentkubeapp/knowledge/<source>.json`. Indexing runs as a job started from Settings › Knowledge or `POST /api/knowledge/sources/{id}/index`; `daily` and `weekly` sources are re-indexed by the runtime on that schedule. A folder whose files changed since the last index shows as stale.
- **Retrieval** runs before the model call on any step that lists sources (its own rule, else the agent default): the customer's message plus the step name is embedded, the five best passages from those sources are added to the prompt as `# Knowledge` (text, source, path, locator), and the reply stream carries a `sources` event with the same passages so the UI can show "From: policies › refund-policy.md". The model is told to answer prices, policies and facts from the passages and to say so when the answer is not there. A failed retrieval is reported as an `error` event and the turn goes on without passages.
- The uploads folder and the index under `.agentkubeapp/` never leave the runtime.

## Memory

An agent with `builder.memory` remembers lasting facts that a person accepted from its proposals. Chats a member runs in an AI app, the CLI or an SDK also read and propose memories when the setting is absent; `memory: false` turns it off there too. Its memory folder:

```
agents/<name>/memory/
  MEMORY.md            the table of contents, generated by code on every change (never edit it by hand)
  facts/<topic>.md     lasting, confirmed facts, one per file (title, type, learned in frontmatter)
  daily/YYYY-MM-DD.md  that day's digest: conversations summarised, what was learned, open threads, conversation ids
  docs/…               team reference documents (.md, .txt), committed to the repository
```

- **Where it is kept.** `facts/`, `daily/` and `MEMORY.md` live in the memory store: Postgres when `MEMORY_DATABASE_URL` is
  set (sealed with the organization's key when hosted), otherwise files in this folder. `docs/` always lives in the
  repository. The API (`GET /api/memory/<name>`) and the console show all of it as one folder. Fact files from before this
  layout (`agents/<name>/memory/<topic>.md`) are read as facts and moved to `facts/` automatically.
- **MEMORY.md** has three sections, built without a model call: Facts (one line each, with a link), Daily (the 14 most
  recent days, each with its digest's one-line summary) and Docs (each with its title or first heading).
- **Retrieval.** Before each step the facts, digests and docs that best match the message go into the prompt. With
  Postgres and an embedding model they are found through the agent's own search index (pgvector); otherwise by keyword.
  An agent only ever reads its own memory: never another agent's, never another project's.
- **Project memory.** `projects/<slug>/memory/` has the same structure and is shared by the agents of that one project.
  An agent reads it only with `memoryProject: true`, and only for its own project (an agent listed by two projects reads
  none). A proposal is saved there with `POST /api/memory/<name>/proposals/<id>` `{ "action": "accept", "scope": "project" }`;
  `GET /api/memory/<name>?scope=project` lists it.
- **Daily digests** (`memoryDaily: true`, off by default): once per agent per day that had conversations, after the day is
  over (or at runtime.yaml `memory.digest_hour`), one small call to the organization's default model writes
  `daily/YYYY-MM-DD.md`. It links conversation ids and never copies transcripts. Without a model key, or on an error, no
  digest is written and nothing else changes. Digests older than `memory.keep_daily_days` (default 90) are removed.
- **Deleting an agent** removes its memory, or with `?keepMemory=1` archives it under `<name>@deleted-<time>`, which no
  agent reads. If the archive cannot be made the delete is refused and nothing is removed.

## Other files in the folder

- `AGENTS.md`: shared instructions included in every turn of every agent.
- `skills/<name>/SKILL.md`: Agent Skills spec, `name` and `description` frontmatter, body instructions, optional `scripts/` and `references/`.
- `.mcp.json`: MCP servers, standard format.
- `providers.yaml`: model connections. See `docs/public/reference/providers.md`.
- `.env`: `KEY=value` lines loaded into the environment at start (never committed). `providers.yaml` references keys as `${VAR}`; the Connect OpenRouter flow writes `OPENROUTER_KEY` here.
- `runtime.yaml`: orchestration limits. See "Run rows: semantics".
- `agents/<name>/memory/`: the agent's memory folder (see "Memory").
- `teams.yaml`: human teams for handoff. See "teams.yaml and handoff" below.
- `knowledge.yaml`: knowledge sources. See "Knowledge".
- `knowledge/uploads/`: files uploaded through the UI (the `uploads` source). `knowledge/<anything else>/` is a conventional place for folder sources.
- `.agentkubeapp/stats.json`: per-agent counts of real sessions (widget and hosted page) for the Live status. Written by the runtime, ignored by git. See `docs/public/reference/widget.md`.

## teams.yaml and handoff

```yaml
teams:
  on-call-nurses:
    name: On-call nurses                 # optional, defaults to the key
    members: [priya@example.com, marco@example.com]
    channels: [chat]                     # chat = inbox queue; email = the packet is also mailed to `email`;
                                         # teams = a card in Microsoft Teams (see below)
    hours: "Mon-Sun 07:00-22:00 America/Chicago"
    pick: queue                          # queue | round-robin (default queue)
    wait:                                # optional: automatic follow-ups while a customer waits (or `wait: off`)
      first: 60s                         # after the customer's unanswered message (default 60s)
      second: 180s                       # after the first follow-up (default 180s)
      messages:                          # optional texts; {team} = the team's name, {back} = when the team is back
        first: "Thanks for waiting. I'm still getting someone to help you."
        second: "Someone from {team} will reach out to you as soon as possible."
        contact: "Could you leave an email or phone number so they can reach you?"
  billing:
    members: [jo@example.com]
    channels: [chat, email]
    email: billing@example.com
```

Members are emails (case-insensitive, deduplicated). `channels` (chat, email, teams) defaults to `[chat]`; `email` is required when the email channel is listed. The `teams:` wrapper may be left out, and `delivery:` is read as an alias of `channels:`. A team with errors is dropped and reported; the rest of the file still loads. `unassigned` is reserved: handoffs whose agent names no team (or a team not in the file) land in that queue, which every team member sees.

**Members from a directory group.** `members_from: <directory>:<group id>` (for example `members_from: entra:4f1c…`, an Entra ID group's object id) makes a team's members that group's, nested groups included. The sync writes them into `members` every 15 minutes on hosted, and at once with `aka teams sync` (`POST /api/teams/sync`); each change is a commit and an audit entry (`team.members.synced`). `members` may be empty until the first sync. Such a team's members are not set by hand: change the group. The directory is the organization's single sign-on app (`aka sso set`); Microsoft Graph is the one there is today. Only a group an Owner listed as syncable (`aka sso groups add <group id>`) gives members; the sync refuses any other group for that team, and the team keeps its members until the group is listed.

**Linking a team to a group without editing the file.** The team route takes the same link as `membersFrom`: `PUT /api/teams/<id>` with `{ "team": { …, "membersFrom": "entra:<group id>" } }` writes `members_from:`; `"membersFrom": null` (or `""`) removes it; left out, the link stays as it is (so a Save that doesn't know about it keeps it). The value is `<directory>:<group id>`; anything else is refused (`422`) with the same words on every surface. A team with `membersFrom` takes its members from the group: members typed on the form are not used. A team linked to a new group has no members until the next sync (every 15 minutes, or `aka teams sync`); while the group stays the same, a Save keeps the members the sync wrote. Removing the link keeps the members sent with it (the CLI sends the team's current members) as typed ones. Setting, changing or removing the link is audited (`team.members.from.changed`) and needs the same write on Team as any team change. Whether the group is one the Owner allowed is checked by the sync, which refuses any other. CLI: `aka teams add <id> --members-from entra:<group id>` (`off` removes it), or for an existing team `aka teams members <id> from entra:<group id>|off`. SDK: `saveHandoffTeam(client, id, { …, membersFrom: 'entra:<group id>' }, isNew)`.

**Setting members from another system.** `GET /api/teams/<id>/members` reads a team's members; `PUT` (`{ "members": [...] }`) replaces them and `PATCH` (`{ "add": [...], "remove": [...] }`) changes them. Only the `members` line is rewritten, and each change is audited (`team.members.changed`). An `api`-scope key made with teams (`aka keys create --scope api --team tier1,billing`) may call these, for its own teams only; CLI: `aka teams members <id> [set|add|remove <email>,…]`.

**Handoff semantics.** A `handoff` target pauses the agent: the session becomes `waiting_human`, the engine builds a context packet (two-line summary from the agent's last words, captured facts, the step reached, the branch text as the reason, the transcript so far) and emits `handoff`. The runtime then writes an inbox item for the team in the agent's `builder.handoff.team` and emits `inbox_item`. When the team lists `email`, the packet is also sent as plain text through the `email:` block in `providers.yaml` (see docs/public/reference/providers.md); without that block the item records `emailed: false` and a notice. An agent whose `handoff.team` names no team in `teams.yaml` gets a validation warning (not an error): its handoffs go to the `unassigned` queue.

**Microsoft Teams.** When the team lists `teams`, each new item is posted to Teams as an Adaptive Card (the summary, the captured facts, a link to the item in the Inbox). Where it goes:

- **A Teams conversation linked to the bot.** With the AgentKube.app Teams bot connected (`aka teams bot set`), a team member writes `@AgentKube link <team id>` in a Teams channel or chat; that team's cards then arrive there with **Approve** and **Request changes** (with a note). Pressing one is the same decision as the Inbox's (`POST /api/inbox/{id}/decision`), made as the Teams person: the bot reads their address from Teams, it must be a member of the item's team, and the item's history records it `via channel`. A gated approval shows no buttons (decide it in the Inbox). `unlink <team id>` stops it.
- **Otherwise, the team's Teams Workflows webhook** (`aka teams notify <team id> teams <url>`): the card with a link to decide in the Inbox.

The webhook address and the bot's password are kept in the organization's secrets (self-hosted: `.env`); they are written once and never shown. The bot's messaging endpoint is `<your public address>/api/channels/teams/receive`; every call to it must carry a valid Bot Framework token for the bot.

While the session waits, the customer's messages go into the transcript without a model call. A person on the team picks the conversation up in the Inbox, replies as themselves (transcript role `human` with their name, delivered live to the customer), and either hands it back to a named step (the agent resumes there and sees the human turns in its history, labelled as a person's words) or closes it (the session ends). `pick: round-robin` is recorded for Phase 3 assignment; in Phase 2 both policies show the queue to every member and anyone may pick. `hours` is informational in Phase 2.

### Waiting customers: priority and automatic follow-ups

An Inbox item is **high** priority while a customer waits for a person: a hand-off item, not handed back or closed, whose customer's latest message has no team reply after it. `waitingSince` is when that wait began (the first customer message with no team reply after it). A team reply, a hand back or closing makes it normal again; a new customer message while waiting makes it high again. Approval items (a step with `if approved` / `if changes`) are high only once the customer writes after the item was made; scheduled-run notices are always normal.

While an item is high, the agent posts fixed texts to the customer (no model call, no cost), as its own messages marked `auto: true` in the transcript and delivered live like its replies:

1. `first` seconds after `waitingSince`: "Thanks for waiting. I'm still getting someone to help you."
2. `second` seconds after the first: "Someone from <team name> will reach out to you as soon as possible." When the conversation has no captured email or phone and came through an anonymous channel (the website widget or the chat page), it adds "Could you leave an email or phone number so they can reach you?". Outside the team's `hours` (for example `Mon-Fri 08:00-18:00 America/Chicago`), it adds "The team is back <when>." (or fills `{back}` in a custom text).

Each is sent once per waiting period; a team reply starts over. The waits are set in three places, and the first that sets a value wins:

| Where | Syntax |
|---|---|
| The hand-off step | `- wait: 30s - 2m` (first wait - second wait; `then` or a comma also separate them; one value sets the first only), or `- wait: off` |
| The agent's frontmatter | `builder.handoff.wait: 60s - 180s`, or `{ first: 60s, second: 3m }`, or `off` |
| The team in teams.yaml | `wait: { first: 60s, second: 180s, messages: {...} }`, or `wait: off` |
| Default | 60 s, then 180 s |

`off` at any level turns the follow-ups off for that hand-off. Durations are seconds or `s`, `m`, `h` units, between 5 s and 24 h; a bad value is a warning and the next level applies. The texts are set on the team only.

Worker sessions (steps with `run` rows) never create inbox items: their `handoff` becomes a question to the customer, as described under "Run rows: semantics".

### An agent as the reviewer

`- handoff: agent <name>` (optionally `- handoff: agent <name> (max N rounds)`, N from 1 to 10, default 3) makes another agent of the folder the reviewer of a step's work, in place of a team. Which agent reviews is set in the file, never by the model. The step needs both `- if approved -> …` and `- if changes -> …`; a step has a team hand-off or an agent one, not both, and never run rows.

```markdown
# Step 3: Review
Tell them the draft is being reviewed.
- handoff: agent brand-checker (max 3 rounds)
- if approved -> step 4
- if changes -> step 3
- else -> step 3
```

On AgentKube.app's server runtime, arriving at the step parks the work as any hand-off does (`waiting_human`, the packet, an Inbox item for `builder.handoff.team`). Then the reviewer runs as a worker (a child session, the same machinery as run rows) with the work to review: the step's agent's latest reply, its files, the facts and the earlier rounds. It answers with a decision, `approved` or `changes` with a note, as the JSON `{"decision": "changes", "note": "…"}`, as the facts `decision` and `note` it captures, or as a reply that starts with "Approved" or "Changes:". The decision is recorded on the Inbox item exactly as a person's is (`POST /api/inbox/{id}/decision`'s state machine, the item's history and the audit trail, by `agent:<name>`), and the step's `if approved` / `if changes` rule routes it as it routes a person's. With `changes`, the note reaches the step's agent as a private comment (never shown to the customer), it redoes the work, and the reviewer looks again: a new round.

A person decides instead when the reviewer cannot: after N rounds of changes, when its reply holds no clear decision, when it fails, or when the conversation's worker limit (`max_workers_per_conversation`) is reached. The item then stays in the team's Inbox as a normal hand-off, the team's channels are told, and the thread shows every round. While the reviewer works, the team sees the item but is not notified; anyone on the team may Approve, Request changes or pick it up at any time, and that person's decision wins (the reviewer's is then not recorded).

What a person sees: the Inbox thread shows "<agent> handed this to agent <name> for review (round n of N)", one line per round ("agent <name> asked for changes (round 1 of 3): …"), and, when it comes to them, why. A decided item's outcome reads "Approved by agent <name>". The item carries `decidedBy: { agent }` and `packet.review` (`agent`, `maxRounds`, `rounds`, `escalated`); the CLI's `aka inbox <id>` and the MCP Inbox tools show the same thread and outcome. A caller may not send `by` with a decision: only the runtime records an agent's.

Every reviewer round counts against the conversation's worker limit and its model calls are added to the conversation's usage. A reviewer's approval routes `if approved` but does not count as a team's approval for `after-approval` tool rules. The parser's `agentUses(...)` lists the reviewer under `agents`.

## Runtime contract

The model returns a structured reply per turn: `text`, `routing`, `captured`. `routing` is one of the current step's declared targets by index, or `stay`. Anything else is treated as `stay`. Specific matches are decided in code before the model is called. Must-say phrases are checked after the model replies; a missing phrase is appended as a scripted line.
