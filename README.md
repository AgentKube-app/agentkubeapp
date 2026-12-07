# AgentKubeApp

[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-getting%20started-informational.svg)](docs/start/getting-started.md)

**[Real-world use cases](docs/overview/use-cases.md)** · **[Two ways to integrate](docs/overview/two-ways-to-integrate.md)** · **[Why it's different](docs/overview/why-different.md)**<br>
**[Get started](docs/start/getting-started.md)** · **[Documentation](docs/README.md)** · **[Architecture](docs/concepts/architecture.md)** · **[agentkube.app](https://agentkube.app)**

## Make any application agentic.

Don't just integrate AI agents into your application. Give your users the ability to build their own.

AgentKube provides an embeddable agent-building experience and reusable agent infrastructure that can be integrated
directly into new or existing applications.

Through embeddable widgets and APIs, your users can create, configure, test, deploy and interact with agents without
leaving your application.

You own the application experience. AgentKube powers the agent infrastructure.

<p align="center">
  <img src="docs/assets/positioning/embedded-apps.svg" width="100%" alt="Three applications (an organization portal, a consumer mobile app and your application), each with an embedded AgentKube agent builder, connected through the AgentKube integration layer (embeddable widgets, Runtime API) to the same AgentKube infrastructure and an execution gateway on your own APIs, systems and credentials">
</p>

<p align="center"><strong>Your application. Your users. Their agents.</strong><br>
Users build and interact with agents without leaving the application they already use.</p>

### What you get

- Embeddable agent-building capabilities within your application.
- APIs to build custom agent experiences.
- Reusable agent harness, tools, skills and MCP integrations.
- Model flexibility with your own model keys.
- Agent testing, deployment and monitoring.
- Execution gateways within your own infrastructure.
- Human approvals for sensitive operations.
- Version-controlled agent definitions.

Build the capabilities that make your application unique. Let AgentKube provide the agent infrastructure.

**Your application. Your users. Their agents. Powered by AgentKube.**

**[Real-world use cases](docs/overview/use-cases.md)** · **[Two ways to integrate](docs/overview/two-ways-to-integrate.md)** · **[Why it's different](docs/overview/why-different.md)**

## This repository

This repository is the open-source part of AgentKube.app, under the Apache License 2.0: the agent file format, the
`aka` command line and its SDK, the model adapters, the tool runner, and the gateway that runs your agents' tools next to
your data.

**[Get started](docs/start/getting-started.md)** · **[Documentation](docs/README.md)** · **[Architecture](docs/concepts/architecture.md)** · **[agentkube.app](https://agentkube.app)**

## Quick start

Build and run agents from your terminal (Node.js 20 or later):

```bash
curl -fsSL https://agentkube.app/install.sh | sh
aka signup
aka agent new events-desk "Helps staff plan events: asks for the title, date, time and place, flags clashes with events already on the calendar, suggests free times, and sends the draft to a coordinator for approval"
aka agent events-desk chat
```

The builder asks its questions in the chat (such as where your calendar lives), plays back its plan, and creates the
agent only after you approve.

![The aka CLI: the AgentKube.app header and a chat with an agent](docs/assets/cli/chat.png)

Or from the source code: `git clone https://github.com/AgentKube-app/agentkubeapp.git && cd agentkubeapp && sh scripts/install-cli.sh`.

The full walk-through is **[Quick start: build and run agents from your terminal](docs/start/cli-quickstart.md)**. To run
your agents' tools next to your data, see [Connect your gateway](docs/guides/connect-gateway.md).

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
| `packages/cli` | The command line, `aka` (also `agentkubeapp`; npm package `agentkubeapp`) |
| `packages/core` | The SDK the CLI uses (`@agentkubeapp/core`): a client on AgentKubeApp's API, sign-in and request signing |
| `packages/api` | The Platform API contract (`@agentkubeapp/api`, `openapi.yaml`) |
| `packages/providers` | Model adapters (`@agentkubeapp/providers`): Anthropic, OpenAI-compatible, Gemini, Bedrock, and the provider registry |
| `packages/tools` | Tool files (`@agentkubeapp/tools`): the `TOOL.md` parser, the tool runner (sql, http, command), HTML to text, the Northwind demo tools and data |
| `packages/connector` | The gateway: runs your tools on your machine and connects out (image `agentkubeapp/gateway`) |
| `packages/licence-check` | Verifies AgentKubeApp licence tokens with the public key (`@agentkubeapp/licence-check`) |
| `containers/gateway` | The `agentkubeapp/gateway` image: standard, dev and slim tags |
| `examples/northwind` | A synthetic example workspace |
| `docs/` | The documentation |

## Build and test

```bash
npm ci
npm run build          # also runs the boundary check
npm test
docker build -f containers/gateway/Containerfile -t agentkubeapp/gateway .
```

## Contributing

Contributions are welcome under the Contributor License Agreement in [`CLA.md`](CLA.md); the CLA bot asks on your first
pull request. See [`CONTRIBUTING.md`](CONTRIBUTING.md). Report security issues privately as described in
[`SECURITY.md`](SECURITY.md).

## Licence

Apache License 2.0, copyright AgentKube.app Inc ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)). The AgentKubeApp name and
logo are trademarks: see [`TRADEMARKS.md`](TRADEMARKS.md).
