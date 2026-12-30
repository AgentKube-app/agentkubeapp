# Agent file format

An agent is one markdown file: YAML frontmatter plus a body of headings. Standard keys follow the subagent convention
other hosts read; everything AgentKubeApp adds lives under `builder:`, which other hosts ignore. The parser is
`@agentkubeapp/spec` ([`packages/spec`](../../packages/spec)).

**On this page**

- [Example](#example)
- [Frontmatter](#frontmatter)
- [Steps](#steps)
- [Guardrails](#guardrails)
- [Parse it from code](#parse-it-from-code)
- [Related](#related)

## Example

```markdown
---
name: intake-desk
description: Greets new patients and books a first visit
model: default
tools: [find-patient, book-appointment]
skills: [collect-visit-details]
builder:
  type: intake
  handoff:
    team: front-desk
---

# Guardrails
- Never give medical advice.
- Must say: "A team member will confirm by email." before ending.

# Step 1: Greet
mode: scripted
Say exactly: "Hello! How can we help today?"
- capture: reason
- if like "appointment" -> step 2
- else -> handoff

# Step 2: Book
mode: guided
Ask for their email, then book the first free slot.
- capture: email
- do find-patient(email={email})
- else -> handoff
```

## Frontmatter

| Key | Required | Meaning |
|---|---|---|
| `name` | yes | The file name without `.md` |
| `description` | yes | One line |
| `model` | | `default` or `provider/model` from `providers.yaml` |
| `tools` | | MCP tool names |
| `skills` | | Folders under `skills/` |
| `knowledge` | | Source ids from `knowledge.yaml` |
| `runtime` | | `agentkubeapp` or `claude`: what runs the agent's steps (absent: the organization's default) |
| `access` | | Who may talk to the agent, everywhere (widget, hosted chat page, API sessions, members' own conversations, channels, approvals in a conversation). `public` (absent: `public`): anyone. `signed-in`: anyone authenticated (a widget token, an SSO or AgentKube.app sign-in, a verified channel identity). `members`: members of the organization (`private`, the earlier word, is the same). `{ teams: [hr, finance] }`: only people in those teams of `teams.yaml` (a team may take its members from a directory group, `members_from`). An API key is the organization's integration and passes every level. A channel user passes a level other than `public` only with a verified identity (Microsoft Teams on a single-tenant bot); Slack, WhatsApp, SMS and email are refused. An unknown word is a warning (the default applies); a teams form that names no team is an error (the agent does not run) |
| `a2a` | | `true`: the agent answers the open [A2A (Agent2Agent)](../guides/a2a.md) protocol: its Agent Card at `/api/agents/<name>/agent-card.json` and its JSON-RPC endpoint at `/api/agents/<name>/a2a`, for callers with an API key (scope `api`). Absent or `false`: off, both answer 404. Another value is a warning (off). Turn it on with `aka agent <name> a2a on` |
| `builder.type` | | The agent type: `intake`, `support`, `scheduler`, `sales`, `custom` or `workflow` ship; an organization may add its own (`aka agent-types`) |
| `builder.handoff.team` | | A team in `teams.yaml` |
| `builder.memory` | | `local` or `cloud`: the agent remembers accepted facts (absent: no memory). Chats a member runs in an AI app, the CLI or an SDK also read and propose memories when it is absent; `false` turns it off there too |
| `builder.memoryProject` | | `true`: also read its own project's shared memory, `projects/<slug>/memory/` (default `false`) |
| `builder.memoryDaily` | | `true`: write one digest a day under `memory/daily/` with the default model (default `false`) |

## Steps

`# Step N: Name`, numbered from 1 with no gaps. Each step has a `mode` (`scripted`, `guided` or `autonomous`), prose,
and rows:

| Row | Meaning |
|---|---|
| `capture: a, b` | Facts to collect |
| `do tool(arg=value)` | Call a tool, with `{fact}` placeholders |
| `if like "..." -> step N` | Go to a step when the message means this |
| `if specific "..." -> step N` | Go to a step on an exact answer |
| `handoff` | Pause for a person in the hand-off team's Inbox |
| `handoff: <team>` | On arrival, hand the work to that team's Inbox; `if approved -> …` and `if changes -> …` route their decision |
| `handoff: agent <name> (max N rounds)` | On arrival, another agent reviews the work and approves it or asks for changes (routed by `if approved` / `if changes`, as a person's decision); after N rounds of changes (1–10, default 3) or an unclear reply, `builder.handoff.team` decides in the Inbox. The team sees the review and can decide at any time |
| `if approved -> …` / `if changes -> …` | Where the reviewer's decision goes (a team's or an agent's) |
| `knowledge: a, b` | Answer from these sources in this step |
| `run agents [a, b] together -> step N` | Run other agents in parallel, then continue |
| `else -> step N` | The fallback |

## Guardrails

`# Guardrails` holds bullet lines for every reply. A `Must say: "..."` line is enforced in code before a reply is sent.
Everything else is an instruction to the model.

## Parse it from code

```ts
import { parseAgent, validate, serializeAgent } from '@agentkubeapp/spec';
```

The full specification, with run rows, knowledge, memory and hand-off semantics:
[`public/reference/agent-file.md`](../public/reference/agent-file.md).

## Related

- [Projects and agents](../concepts/projects-and-agents.md)
- [Files and repository](../concepts/files-and-repository.md)
- [CLI](cli.md)
- [A2A (Agent2Agent)](../guides/a2a.md)
