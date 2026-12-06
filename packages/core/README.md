# @agentkubeapp/core

AgentKubeApp: make any application agentic.

`@agentkubeapp/core` is the TypeScript SDK for AgentKubeApp's API: run agents, chat and stream replies, answer
approvals, read conversations and use the builder. It is the same client the `aka` CLI is built on, and it is thin:
turns, steps, approvals and routing all run on the server; the SDK sends requests and collects the answers.

## Install

```bash
npm install @agentkubeapp/core
```

Needs Node.js 20 or later. It is an ES module (`import`, not `require`).

## Usage

With an API key (scope `api`, made with `aka keys create --label backend --scope api` or in the console under
**Settings** › **API keys**). Keep the key in a secret store or an environment variable, never in code.

```ts
import { AgentKubeApp } from '@agentkubeapp/core';

const aka = new AgentKubeApp({
  base: 'https://agentkube.app/console', // hosted; or your self-hosted runtime's URL
  token: process.env.AKA_API_KEY,
  project: 'support-desk',               // optional
});

const agents = await aka.agents();
console.log(agents.map((a) => a.name));

const result = await aka.run('support', 'Where is order 1042?');
console.log(result.text);
```

On a machine where `aka login` has run, `fromConfig()` gives a client signed in as the CLI is:

```ts
import { fromConfig } from '@agentkubeapp/core';

const aka = fromConfig({ project: 'support-desk' });
```

## Documentation

- [SDK reference](https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/reference/sdk.md): sign-in, chat and
  streaming, approvals, conversations, the builder, errors
- [All documentation](https://github.com/AgentKube-app/agentkubeapp/tree/main/docs)

## Licence

Apache-2.0. See [LICENSE](https://github.com/AgentKube-app/agentkubeapp/blob/main/LICENSE).
