# AgentKubeApp

[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-getting%20started-informational.svg)](docs/start/getting-started.md)

AgentKubeApp builds agents from a conversation and keeps them as markdown files in a repository you own. You bring the
model, the infrastructure, the data and the actions. AgentKubeApp provides the agent file format, the gateway that runs
your agents' tools next to your data, the console, and the widget that puts an agent on your site. This repository is
the open-source part, under the Apache License 2.0.

**[Get started](docs/start/getting-started.md)** · **[Documentation](docs/README.md)** ·
**[Architecture](docs/concepts/architecture.md)** · **[agentkube.app](https://agentkube.app)**

![An agent's steps in the console](docs/assets/screenshots/steps.png)

## Quick start

Try the example workspace in three commands (Node.js 20 or later):

```bash
git clone https://github.com/AgentKube-app/agentkubeapp.git && cd agentkubeapp
npm ci && npm run build
npx agentkubeapp-run --folder examples/northwind --agent intake-desk "Hello, I'd like to book an appointment"
```

Put a model key in `examples/northwind/.env` first (`providers.yaml` names the variable). For the hosted console,
a free account and your own gateway, follow **[Getting started](docs/start/getting-started.md)**.

## Screenshots

| | |
|---|---|
| ![Conversations](docs/assets/screenshots/conversations.png) **Conversations** from every source, with hand-offs | ![Build](docs/assets/screenshots/build.png) **Build**: describe a change, see the agent file |
| ![Go live](docs/assets/screenshots/go-live.png) **Go live**: widget snippet and hosted chat page | ![Monitor](docs/assets/screenshots/monitor.png) **Monitor**: usage and cost from your own keys |
| ![Roles and permissions](docs/assets/screenshots/roles.png) **Roles and permissions**, signed and enforced | ![Steps](docs/assets/screenshots/steps.png) **Steps**: tools, skills, knowledge, channels |

Screens show synthetic sample data.

## Documentation

The full table of contents is in **[docs/README.md](docs/README.md)**:

- **Start**: [Getting started](docs/start/getting-started.md), [Accounts](docs/start/accounts.md), [Install options](docs/start/install-options.md)
- **Concepts**: [Architecture](docs/concepts/architecture.md), [Container types](docs/concepts/container-types.md), [Projects and agents](docs/concepts/projects-and-agents.md), [Files and repository](docs/concepts/files-and-repository.md), [Roles and access](docs/concepts/roles-and-access.md), [Feature flags](docs/concepts/feature-flags.md)
- **Guides**: [Connect your gateway](docs/guides/connect-gateway.md), [Go live](docs/guides/go-live.md), [Deploy](docs/guides/deploy.md), [Keys and secrets](docs/guides/keys-and-secrets.md), [Self-hosted](docs/guides/self-hosted.md), [OpenShift and Kubernetes](docs/guides/openshift-kubernetes.md)
- **Reference**: [Configuration](docs/reference/configuration.md), [API](docs/reference/api.md), [CLI](docs/reference/cli.md), [Agent file format](docs/reference/agent-file-format.md), [Troubleshooting](docs/reference/troubleshooting.md)

## Repository layout

| Path | What it is |
|---|---|
| `packages/spec` | The agent file format and its parser (`@agentkubeapp/spec`): steps, `do` rows, hand-offs, roles, flags |
| `packages/client` | The typed API client every surface uses |
| `packages/api` | The Platform API contract (`openapi.yaml`) |
| `packages/providers` | Model adapters: Anthropic, OpenAI-compatible, Gemini, Bedrock, and the provider registry |
| `packages/gateway` | The gateway: sessions, files, knowledge, memory, inbox, tools (MCP), licence checks, its HTTP API |
| `packages/gateway/connector` | The connector: runs your tools on your machine and connects out (image `agentkubeapp/connector`) |
| `packages/engine-api` | The one interface an engine implements |
| `packages/engine-basic` | A basic open engine: a tool-call loop with approval holds |
| `packages/run` | Run an agent from its file: `npx agentkubeapp-run` or `runAgent()` |
| `packages/licence-check` | Verifies AgentKubeApp licence tokens with the public key |
| `apps/harness` | The web console (`apps/console` is the previous version) |
| `apps/widget` | The site chat widget (`w.js`) |
| `containers/gateway` | The `agentkubeapp/connector` image: standard, dev and slim tags |
| `examples/northwind` | A synthetic example workspace |
| `docs/` | The documentation |

## Build and test

```bash
npm ci
npm run build          # also runs the boundary check
npm test
docker build -f containers/gateway/Containerfile -t agentkubeapp/connector .
```

## Contributing

Contributions are welcome under the Contributor License Agreement in [`CLA.md`](CLA.md); the CLA bot asks on your first
pull request. See [`CONTRIBUTING.md`](CONTRIBUTING.md). Report security issues privately as described in
[`SECURITY.md`](SECURITY.md).

## Licence

Apache License 2.0, copyright AgentKube.app Inc ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)). The AgentKubeApp name and
logo are trademarks: see [`TRADEMARKS.md`](TRADEMARKS.md).
