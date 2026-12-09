# AgentKubeApp documentation

AgentKubeApp builds agents from a conversation and keeps them as markdown files in a repository you own. This is the
documentation for AgentKubeApp and its open-source parts: the agent file format, the `aka` command line, and the gateway
that runs your tools next to your data. It also covers the hosted console and the site widget.

New here? Start with **[Getting started](start/getting-started.md)**. It takes about 10 minutes.

![The AgentKubeApp console: an agent's steps](assets/hosted/agent-steps.png)

## Contents

### Start

- [Getting started](start/getting-started.md): sign up, build your first agent, try it, go live
- [Quick start from the terminal](start/cli-quickstart.md): install `aka`, sign up, build and run an agent
- [Accounts: free and developer](start/accounts.md): which account to pick
- [Install options](start/install-options.md): hosted, hosted with your gateway, self-hosted
- [The hosted console](start/hosted-console.md): a project, an agent's steps, the project repository and the team

### Concepts

- [Architecture](concepts/architecture.md): the cloud (the "brain") and your gateway (the "hands")
- [Container types](concepts/container-types.md): every image, who runs it, its ports, env and volumes
- [Projects and agents](concepts/projects-and-agents.md): organizations, projects, agents, steps, skills
- [Files and repository](concepts/files-and-repository.md): the agent folder and `.agentkubeapp/`
- [Roles and access](concepts/roles-and-access.md): the roles matrix and grant rules
- [Feature flags](concepts/feature-flags.md): on, off and preview

### Guides

- [Connect your gateway](guides/connect-gateway.md): pair the gateway and run your tools on your machine
- [Go live](guides/go-live.md): the site widget and the hosted chat page
- [Deploy](guides/deploy.md): Docker, Podman, Cloud Run, App Service
- [Webhooks](guides/webhooks.md): signed events to your systems (conversation waiting, decided, resolved, file ready)
- [Keys and secrets](guides/keys-and-secrets.md): model keys, tool secrets, runtime secrets
- [Cloudflare Workers](guides/cloudflare-workers.md): the SDK's edge entry (`@agentkubeapp/core/fetch`) in a Worker
- [Self-hosted and air-gapped](guides/self-hosted.md): activation, licences, offline use
- [OpenShift and Kubernetes](guides/openshift-kubernetes.md): arbitrary user ids, seccomp, volumes

### Reference

- [Configuration](reference/configuration.md): settings files and environment variables
- [API overview](reference/api.md): AgentKubeApp's API and the Platform API (`openapi.yaml`)
- [SDK](reference/sdk.md): `@agentkubeapp/core`, the TypeScript client: API keys, run, chat, approvals, the builder
- [Platform API reference](reference/platform-api.md): every `/v1` operation, generated from `openapi.yaml`
- [CLI](reference/cli.md): every `aka` command
- [Agent file format](reference/agent-file-format.md): the spec
- [Troubleshooting](reference/troubleshooting.md)

### Project

- [Contributing](project/contributing.md)
- [Security](project/security.md)
- [Licence and CLA](project/licence.md)

<details>
<summary>Detailed reference pages</summary>

The pages above link to these when you need every field:

- [`public/reference/agent-file.md`](public/reference/agent-file.md): the full agent file format
- [`public/reference/tools.md`](public/reference/tools.md): tool files and the business MCP server
- [`public/reference/widget.md`](public/reference/widget.md): the widget, the hosted chat page and the embed element
- [`public/reference/runtime-api.md`](public/reference/runtime-api.md): AgentKubeApp's HTTP API (`/api/*`)
- [`public/reference/deploy.md`](public/reference/deploy.md): deploy targets and their settings
- [`public/reference/providers.md`](public/reference/providers.md): model providers and `providers.yaml`
- [`connector/images.md`](connector/images.md) and [`connector/sandbox.md`](connector/sandbox.md): the gateway image
  and its sandbox

</details>
