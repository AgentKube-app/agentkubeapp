# AgentKube.app

### Open-source AI development lifecycle (AI-DLC)

[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/release-0.4.0-informational.svg)](release-notes/0.4.0.md)
[![Docs](https://img.shields.io/badge/docs-getting%20started-informational.svg)](docs/start/getting-started.md)

**Build, run and govern AI agents from your terminal, your code, or inside your own application.** Agents are plain
files in your repository. Their tools run on a gateway inside your own network, with your own model keys. Every change
is reviewed, approved and recorded.

**Developers start here:**
**[CLI quick start](docs/start/cli-quickstart.md)** · **[CLI reference](docs/reference/cli.md)** · **[SDK reference](docs/reference/sdk.md)** · **[Platform API](docs/reference/platform-api.md)**

**Security and compliance:**
**[Compliance (SOC 2, SOX, ISO 27001, HIPAA)](docs/project/compliance.md)** · **[Security](docs/project/security.md)** · **[Architecture](docs/concepts/architecture.md)** · **[Roles and access](docs/concepts/roles-and-access.md)**

**More:** [What's new in 0.4.0](release-notes/0.4.0.md) · [Documentation](docs/README.md) · [Real-world use cases](docs/overview/use-cases.md) · [Two ways to integrate](docs/overview/two-ways-to-integrate.md) · [Why it's different](docs/overview/why-different.md) · [agentkube.app](https://agentkube.app)

## Two problems AgentKube.app solves

| | The problem | What AgentKube.app does |
|---|---|---|
| **1. [AI-DLC: deliver agents like software](#1-ai-dlc-deliver-agents-like-software)** | Agents reach real users without written requirements, tests, approvals or an audit trail, and nobody can say who changed what. | Runs the AI-driven development lifecycle for agents: Inception, Construction and Operation. Every artifact is a file in your Git repository. |
| **2. [Make any application agentic](#2-make-any-application-agentic)** | Putting agents inside your own product means building a builder, a runtime, tools, model keys and approvals yourself. | Embeds the agent builder and the runtime API in your application: your pages talk to agents, and your users build their own. |

## 1. AI-DLC: deliver agents like software

AgentKube.app runs the AI-driven development lifecycle (AI-DLC) for agents, in three phases: Inception, Construction
and Operation. An intent becomes units (agents and their steps), the units are built in small, tested, approved
changes (bolts), and the bolts move through your environments to live. What people say to the agent comes back as the
next intent.

<p align="center">
  <img src="docs/assets/positioning/ai-dlc.svg" width="100%" alt="AI-DLC on AgentKube.app: three windows for Inception, Construction and Operation, each with its people, artifacts and screen (requirements, build chat, release), above the flow from intent to units, bolts, environments and live agents, with conversations, cost and the audit log feeding the next intent">
</p>

| Phase | People | What happens | Artifacts | More |
|---|---|---|---|---|
| 1. Inception | Business analyst, stakeholder, project manager, AI builder | The team and the AI turn the intent into units: which agents, which steps, which test cases. | `requirements.md`, test cases | [Projects and agents](docs/concepts/projects-and-agents.md) |
| 2. Construction | Builder, developer, QA, AI builder | The builder plays back its plan; the team corrects it and approves. Each change is tested and approved in the Inbox before it lands. | `agents/<name>.md`, skills, `TOOL.md`, MCP servers | [Getting started](docs/start/getting-started.md) |
| 3. Operation | Release manager, infrastructure, security | Deploys per environment through GitHub; production needs a second approver. Tools run on a gateway in your own network. Conversations, cost and the audit log are watched, and conversations can be handed to people. | `golive/<env>.yaml`, `gateways.yaml`, `teams.yaml`, audit log | [Deploy](docs/guides/deploy.md) · [Connect your gateway](docs/guides/connect-gateway.md) |

## 2. Make any application agentic

Don't just integrate AI agents into your application. Give your users the ability to build their own.

AgentKube.app provides an embeddable agent-building experience and reusable agent infrastructure that can be integrated
directly into new or existing applications. Through embeddable widgets and APIs, your users can create, configure, test,
deploy and interact with agents without leaving your application.

You own the application experience. AgentKube.app powers the agent infrastructure.

<p align="center">
  <img src="docs/assets/positioning/embedded-apps.svg" width="100%" alt="Three applications (an organization portal, a consumer mobile app and your application), each with an embedded AgentKube.app agent builder. Each application's own pages talk to the agents through the AgentKube.app integration layer (embeddable widgets, Runtime API): one sends a message to an agent, another receives the agent's reply. All run on the same AgentKube.app infrastructure and an execution gateway on your own APIs, systems and credentials">
</p>

<p align="center"><strong>Your application. Your users. Their agents.</strong><br>
Users build and interact with agents without leaving the application they already use.</p>

### What you get

- The `aka` CLI and the SDK, on the same API as the console.
- Embeddable agent-building capabilities within your application.
- Reusable agent harness, tools, skills and MCP integrations.
- Model flexibility with your own model keys.
- Agent testing, deployment and monitoring.
- Execution gateways within your own infrastructure: Docker, Podman, Azure Container Instances or Google Cloud Run.
- Change control: protected environments, deploys through GitHub, and the person who starts a deploy can't approve it.
- An audit log of who did what and from where (console, CLI, SDK or your AI app), exportable to Excel.
- Human approvals for sensitive operations.
- Version-controlled agent definitions.

## One interface: console, CLI and SDK

Everything you can do in the AgentKube.app console you can do with the `aka` command line and the SDK, on the same API
and with the same rules: build and run agents, connect a gateway, deploy it through GitHub, protect production, manage
access from your directory groups, and read or export the audit log.

| You want to | Console | CLI | SDK |
|---|---|---|---|
| Build an agent by describing it | Build chat | `aka agent new <name> "<what it does>"` | `aka.builderSend` |
| Run an agent | Try | `aka agent <name> chat` | `aka.run` |
| Connect a gateway next to your data | Settings › Execution & Gateway | `aka gateway add` | `addGateway` |
| Deploy the gateway through GitHub | Settings › Deployment & Pipelines | `aka gateway add --via github` | `addGateway` with `via: 'github'` · `deployGateway` |
| See who did what, and export it | Audit log › Export to Excel | `aka audit` · `aka audit export --out <file>` | `audit` · `auditExport` |

## Use it from your AI app

AgentKube.app works inside your AI app through its MCP server at `https://agentkube.app/mcp`: build agents, check
knowledge and decide Inbox items from the chat you already use.

| AI app | Where |
|---|---|
| Claude | Claude.ai (web and desktop) and Claude Code |
| Codex | The Codex CLI, the Codex IDE extension and the ChatGPT desktop app |
| ChatGPT | Business, Enterprise and Edu, on the web |
| GitHub Copilot | VS Code, Visual Studio, JetBrains and the Copilot CLI |
| Microsoft Copilot Studio | The agents you build in Copilot Studio |

Microsoft 365 Copilot Chat is coming soon.

- You sign in with your AgentKube.app account (or your organization's SSO) in the browser. No key to copy.
- The app acts as you: it sees only what your role allows, and only what you allowed on the consent screen.
- Deleting, resetting, disconnecting, publishing and member changes wait for approval in the Inbox. The audit log names
  the app on the changes it records.
- You can also build an agent or chat with one there: your AI app's own model does the work, so your organization's
  model credits are not used.

**Only want AI apps?** [Sign up for AI apps](https://agentkube.app/signup/developer?for=ai-apps) before you connect the
app: there is no approval to wait for, and AI apps are already on. In any other account, an Owner turns on AI apps first.
The setup for each app is in **[Use AgentKube.app from your AI app](docs/mcp.md)**.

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

<table>
<tr>
<th>Inside the <code>aka</code> home: <code>/</code> commands</th>
<th>In your terminal prompt: full <code>aka</code> commands</th>
</tr>
<tr>
<td><img src="docs/assets/cli/slash-commands.png" alt="The aka 0.3.0 home after /whoami, /gateway status and /audit 4, with the / menu open" width="100%"></td>
<td><img src="docs/assets/cli/full-commands.png" alt="A shell running aka whoami, aka gateway status, aka agents --project default and aka audit 4" width="100%"></td>
</tr>
</table>

Or from the source code: `git clone https://github.com/AgentKube-app/agentkubeapp.git && cd agentkubeapp && sh scripts/install-cli.sh`.

The full walk-through is the **[CLI quick start: build your own agentic environment](docs/start/cli-quickstart.md)**
(0.4.0). To call AgentKube.app from your own code, see the **[SDK reference](docs/reference/sdk.md)**. To run your
agents' tools next to your data, see [Connect your gateway](docs/guides/connect-gateway.md).

## This repository

This repository is the open-source part of AgentKube.app, under the Apache License 2.0: the agent file format, the
`aka` command line and its SDK, the model adapters, the tool runner, and the gateway that runs your agents' tools next to
your data.

## Documentation

The full table of contents is in **[docs/README.md](docs/README.md)**:

- **Start**: [Getting started](docs/start/getting-started.md), [CLI quick start](docs/start/cli-quickstart.md), [Accounts](docs/start/accounts.md), [Install options](docs/start/install-options.md), [Hosted console](docs/start/hosted-console.md)
- **Concepts**: [Architecture](docs/concepts/architecture.md), [Container types](docs/concepts/container-types.md), [Projects and agents](docs/concepts/projects-and-agents.md), [Files and repository](docs/concepts/files-and-repository.md), [Roles and access](docs/concepts/roles-and-access.md), [Feature flags](docs/concepts/feature-flags.md)
- **Guides**: [Connect your gateway](docs/guides/connect-gateway.md), [Use it from your AI app](docs/mcp.md), [A2A (Agent2Agent)](docs/guides/a2a.md), [Go live](docs/guides/go-live.md), [Deploy](docs/guides/deploy.md), [Keys and secrets](docs/guides/keys-and-secrets.md), [Self-hosted](docs/guides/self-hosted.md), [OpenShift and Kubernetes](docs/guides/openshift-kubernetes.md)
- **Reference**: [CLI](docs/reference/cli.md), [SDK](docs/reference/sdk.md), [Platform API](docs/reference/platform-api.md), [API](docs/reference/api.md), [Configuration](docs/reference/configuration.md), [Agent file format](docs/reference/agent-file-format.md), [Telemetry](docs/reference/telemetry.md), [Troubleshooting](docs/reference/troubleshooting.md)
- **Project**: [Compliance](docs/project/compliance.md), [Security](docs/project/security.md), [Contributing](docs/project/contributing.md), [Licence](docs/project/licence.md)

## Repository layout

| Path | What it is |
|---|---|
| `packages/spec` | The agent file format and its parser (`@agentkubeapp/spec`): steps, `do` rows, hand-offs, roles, flags |
| `packages/cli` | The command line, `aka` (also `agentkubeapp`; npm package `agentkubeapp`) |
| `packages/core` | The SDK (`@agentkubeapp/core`): a client on the AgentKube.app API, sign-in and request signing; the CLI uses it too |
| `packages/api` | The Platform API contract (`@agentkubeapp/api`, `openapi.yaml`) |
| `packages/providers` | Model adapters (`@agentkubeapp/providers`): Anthropic, OpenAI-compatible, Gemini, Bedrock, and the provider registry |
| `packages/tools` | Tool files (`@agentkubeapp/tools`): the `TOOL.md` parser, the tool runner (sql, http, command, a2a), HTML to text, the Northwind demo tools and data |
| `packages/mcp` | The MCP server behind `https://agentkube.app/mcp`, for AI apps. Source only: it is not published to npm |
| `packages/connector` | The gateway: runs your tools on your machine and connects out (image `agentkubeapp/gateway`) |
| `packages/licence-check` | Verifies AgentKube.app licence tokens with the public key (`@agentkubeapp/licence-check`) |
| `containers/gateway` | The `agentkubeapp/gateway` image: standard, dev and slim tags |
| `examples/northwind` | A synthetic example workspace |
| `release-notes/` | What changed in each release |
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
