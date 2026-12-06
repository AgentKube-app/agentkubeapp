# @agentkubeapp/spec

AgentKubeApp: make any application agentic.

`@agentkubeapp/spec` is the agent file format of AgentKubeApp: the types, the parser and the serializer for agent files
(one markdown file per agent: YAML frontmatter plus a body of guardrails and steps), and the shared words the console,
the `aka` CLI and the SDK use. It has no network code and one dependency (`yaml`).

## Install

```bash
npm install @agentkubeapp/spec
```

Needs Node.js 20 or later. It is an ES module (`import`, not `require`).

## Usage

```ts
import { parseAgent, serializeAgent } from '@agentkubeapp/spec';

const source = `---
name: intake-desk
description: Greets new visitors
model: default
---

# Guardrails
- Never give medical advice.

# Step 1: Greet
Say exactly: "Hello! How can we help today?"
- capture: reason
- else -> handoff
`;

const { agent, diagnostics } = parseAgent(source);
for (const d of diagnostics) console.log(d.level, d.line, d.message);
if (agent) {
  console.log(agent.frontmatter.name, agent.steps.length);
  console.log(serializeAgent(agent)); // back to markdown
}
```

## Documentation

- [Agent file format](https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/reference/agent-file-format.md)
- [All documentation](https://github.com/AgentKube-app/agentkubeapp/tree/main/docs)

## Licence

Apache-2.0. See [LICENSE](https://github.com/AgentKube-app/agentkubeapp/blob/main/LICENSE).
