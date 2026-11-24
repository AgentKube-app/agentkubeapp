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
builder:
  type: intake                    # intake | support | scheduler | sales | custom
  memory: local                   # local | cloud
  channels: [chat]                # chat
  handoff:
    team: on-call                 # team key in teams.yaml
    via: [chat, email]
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
- do send-email(to=leasing@acme.com, template=showing-request)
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
- `instructions:` a path relative to the agent file, loaded only when this step is active.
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

- **Ids** use letters, digits, `-` and `_`, and must be unique. An agent refers to a source by id in the frontmatter `knowledge:` list (the agent default) or in a step's `- knowledge:` rule (the step scope, which replaces the default on that step).
- **Website** sources are crawled same-origin under the `include` prefix, at most 200 pages, honoring `robots.txt`; scripts, styles, navigation and footers are dropped and headings are kept as lines. **Folder** and **uploads** sources read `.md`, `.txt`, `.html`, `.csv` and `.json` files (PDF is deferred); hidden files and files over 2 MB are skipped.
- **A step transition speaks the new step in the same turn.** When a turn moves to another step of the same agent (a model pick, an `else`, or a specific match), the departing step's line is dropped and the destination step gives its opening right away, with the customer's last message in context. The customer never sees a goodbye from one step and silence until they type again. Targets `end`, `resolve`, `handoff` and `agent` keep the departing line (it closes the conversation, or the next agent speaks).
- **Action results are spoken in the same turn.** A step's `do` actions run after the step's reply, when the routing is decided. When at least one ran and the target is a step (the next one, or the same one on a stay), that step speaks again in the same turn with `# Results of actions` in its context and a nudge to continue rather than greet. The customer sees two assistant messages: the acknowledgement ("Let me pull that up") and the result ("Your urgent visit on September 14 was $320…"). Targets `end`, `resolve`, `handoff` and `agent` do not get a follow-up: the reply already closed the conversation or the next agent speaks.

- **Indexing** splits each document into chunks of about 800 tokens with 100 tokens of overlap, cutting at headings and paragraphs first, embeds them through the provider named by `embedding:` in `providers.yaml` (else the default provider's embedding model), and stores them in Postgres with pgvector when `DATABASE_URL` is set, otherwise in `.agentkubeapp/knowledge/<source>.json`. Indexing runs as a job started from Settings › Knowledge or `POST /api/knowledge/sources/{id}/index`; `daily` and `weekly` sources are re-indexed by the runtime on that schedule. A folder whose files changed since the last index shows as stale.
- **Retrieval** runs before the model call on any step that lists sources (its own rule, else the agent default): the customer's message plus the step name is embedded, the five best passages from those sources are added to the prompt as `# Knowledge` (text, source, path, locator), and the reply stream carries a `sources` event with the same passages so the UI can show "From: policies › refund-policy.md". The model is told to answer prices, policies and facts from the passages and to say so when the answer is not there. A failed retrieval is reported as an `error` event and the turn goes on without passages.
- The uploads folder and the index under `.agentkubeapp/` never leave the runtime.

## Other files in the folder

- `AGENTS.md`: shared instructions included in every turn of every agent.
- `skills/<name>/SKILL.md`: Agent Skills spec, `name` and `description` frontmatter, body instructions, optional `scripts/` and `references/`.
- `.mcp.json`: MCP servers, standard format.
- `providers.yaml`: model connections. See `docs/public/reference/providers.md`.
- `.env`: `KEY=value` lines loaded into the environment at start (never committed). `providers.yaml` references keys as `${VAR}`; the Connect OpenRouter flow writes `OPENROUTER_KEY` here.
- `runtime.yaml`: orchestration limits. See "Run rows: semantics".
- `agents/<name>/memory/MEMORY.md` and `agents/<name>/memory/*.md`: durable memory, one fact per file.
- `teams.yaml`: human teams for handoff. See "teams.yaml and handoff" below.
- `knowledge.yaml`: knowledge sources. See "Knowledge".
- `knowledge/uploads/`: files uploaded through the UI (the `uploads` source). `knowledge/<anything else>/` is a conventional place for folder sources.
- `.agentkubeapp/stats.json`: per-agent counts of real sessions (widget and hosted page) for the Live status. Written by the runtime, ignored by git. See `docs/public/reference/widget.md`.

## teams.yaml and handoff

```yaml
teams:
  on-call-nurses:
    name: On-call nurses                 # optional, defaults to the key
    members: [priya@northwind.health, marco@northwind.health]
    channels: [chat]                     # chat = inbox queue; email = the packet is also mailed to `email`
    hours: "Mon-Sun 07:00-22:00 America/Chicago"
    pick: queue                          # queue | round-robin (default queue)
  billing:
    members: [jo@northwind.health]
    channels: [chat, email]
    email: billing@northwind.health
```

Members are emails (case-insensitive, deduplicated). `channels` defaults to `[chat]`; `email` is required when the email channel is listed. The `teams:` wrapper may be left out, and `delivery:` is read as an alias of `channels:`. A team with errors is dropped and reported; the rest of the file still loads. `unassigned` is reserved: handoffs whose agent names no team (or a team not in the file) land in that queue, which every team member sees.

**Handoff semantics.** A `handoff` target pauses the agent: the session becomes `waiting_human`, the engine builds a context packet (two-line summary from the agent's last words, captured facts, the step reached, the branch text as the reason, the transcript so far) and emits `handoff`. The runtime then writes an inbox item for the team in the agent's `builder.handoff.team` and emits `inbox_item`. When the team lists `email`, the packet is also sent as plain text through the `email:` block in `providers.yaml` (see docs/public/reference/providers.md); without that block the item records `emailed: false` and a notice. An agent whose `handoff.team` names no team in `teams.yaml` gets a validation warning (not an error): its handoffs go to the `unassigned` queue.

While the session waits, the customer's messages go into the transcript without a model call. A person on the team picks the conversation up in the Inbox, replies as themselves (transcript role `human` with their name, delivered live to the customer), and either hands it back to a named step (the agent resumes there and sees the human turns in its history, labelled as a person's words) or closes it (the session ends). `pick: round-robin` is recorded for Phase 3 assignment; in Phase 2 both policies show the queue to every member and anyone may pick. `hours` is informational in Phase 2.

Worker sessions (steps with `run` rows) never create inbox items: their `handoff` becomes a question to the customer, as described under "Run rows: semantics".

## Runtime contract

The model returns a structured reply per turn: `text`, `routing`, `captured`. `routing` is one of the current step's declared targets by index, or `stay`. Anything else is treated as `stay`. Specific matches are decided in code before the model is called. Must-say phrases are checked after the model replies; a missing phrase is appended as a scripted line.
