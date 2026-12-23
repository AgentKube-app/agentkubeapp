# A2A: let other agents call yours, and call theirs

AgentKube.app speaks **A2A** (Agent2Agent), the open protocol of the Linux Foundation's A2A project
([a2a-protocol.org](https://a2a-protocol.org)), version **1.0**, JSON-RPC binding. Two directions:

- **Inbound**: another company's agent (built with any A2A SDK) finds your agent by its Agent Card and sends it messages.
- **Outbound**: a step of your agent sends a message to another company's A2A agent with a tool of kind `a2a`.

A2A runs on your organization's model credits, server-side, exactly like an API conversation. It is separate from the AI
apps (Claude, ChatGPT) that use AgentKube.app through MCP: an AI app's token cannot call the A2A endpoint.

## 1. Turn it on for one agent

A2A is off for every agent until its file says so:

```yaml
---
name: quotes
description: Prices a shipment and books it after approval
a2a: true
---
```

Or from the CLI (the same edit, saved as Steps › Save):

```sh
aka agent quotes a2a on      # off turns it off again
aka agent quotes a2a card    # prints the card's address and the card
```

Off, both A2A addresses answer 404.

## 2. The Agent Card

```
GET https://agentkube.app/console/api/agents/quotes/agent-card.json
Authorization: Bearer <an API key with the api scope>
```

(A self-hosted runtime: its own address instead of `https://agentkube.app/console`.) The card names the agent, its
description, its endpoint (`supportedInterfaces[0].url`, `…/api/agents/quotes/a2a`, binding `JSONRPC`, version `1.0`),
streaming, text and JSON in and out, one skill (the agent's purpose and its steps' names, never their instructions) and the
security scheme: an AgentKube.app API key as a Bearer token. Give the card's address and a key to the partner who calls you.

## 3. Call it with an API key

```sh
curl https://agentkube.app/console/api/agents/quotes/a2a \
  -H "Authorization: Bearer $AKA_API_KEY" -H "A2A-Version: 1.0" -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"m1","role":"ROLE_USER","parts":[{"text":"Quote 3 pallets Rotterdam to Lyon"}]}}}'
```

| A2A | AgentKube.app |
|---|---|
| A task (and its context) | One conversation, source `a2a` (task id = context id = conversation id) |
| `SendMessage` | A message in that conversation (no `taskId`: a new conversation); waits for the reply unless `configuration.returnImmediately` |
| `SendStreamingMessage` | The same, as server-sent events: the task, each reply as a `statusUpdate`, the artifacts, the final state |
| `GetTask` | Reads the conversation |
| `CancelTask` | The existing Stop, then the conversation ends |
| `TASK_STATE_WORKING` | A reply is running |
| `TASK_STATE_INPUT_REQUIRED` | The agent waits: for the caller's next message, or for an approval or a team in the Inbox (`metadata.agentkubeapp.waiting`: `reply`, `approval`, `team`) |
| `TASK_STATE_COMPLETED` | The conversation ended; the last reply and the captured facts come back as artifacts |
| `TASK_STATE_FAILED` / `TASK_STATE_CANCELED` | The reply failed / CancelTask |

Everything a conversation has applies unchanged: the agent's `access` rule (an API key is the organization's integration,
which every level lets in), approvals (a `needs-ok` tool waits for a person in AgentKube.app; the partner cannot approve
it), hand-offs to your teams, Monitor and the cost on your credits, webhooks. Approve in AgentKube.app (the conversation's
approval card, or the Inbox) and the task goes on; the partner's next `GetTask` sees it.

Not offered: `ListTasks`, `SubscribeToTask`, push notifications and the extended card (`UnsupportedOperationError`).
Version 0.3 callers (`message/send`) are told to use 1.0 (`VersionNotSupportedError`). Files (`raw` parts) are refused;
text, data and links are read as text.

## 4. Call other companies' A2A agents

Add a tool of kind `a2a` (`tools/<name>/TOOL.md`):

```yaml
---
name: partner-quotes
description: Ask the partner's quoting agent for a price
kind: a2a
a2a:
  card: https://partner.example.com/.well-known/agent-card.json
  key: ${PARTNER_A2A_KEY}
  timeout: 60
---
```

Put `PARTNER_A2A_KEY` in your organization's secrets ([Keys and secrets](keys-and-secrets.md)); the key is never written
in the file. A step calls it like any tool:

```markdown
- do partner-quotes(message="Price 3 pallets Rotterdam to Lyon")
```

The result is the remote's answer (`state`, `text`, `artifacts`, `task`, `context`). When the remote asks for more
(`input-required`) the result says `pending: true`; call the tool again with `task=<the task>` to answer it. Rules,
approvals and `needs-ok` apply as for any tool. Try it from the CLI with `aka tools test partner-quotes --args '{"message":"Quote a 20ft container"}'`
or the SDK's `callA2aTool`. Every field: [Tool files](../public/reference/tools.md#a2a).
