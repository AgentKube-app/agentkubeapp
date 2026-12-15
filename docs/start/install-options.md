# Install options

About 3 minutes to choose how you run AgentKubeApp. Every option runs the same agents from the same files.

**On this page**

- [Compare](#compare)
- [Hosted](#hosted)
- [Hosted with your gateway](#hosted-with-your-gateway)
- [Self-hosted (Enterprise)](#self-hosted-enterprise)
- [From source](#from-source)
- [Related](#related)

## Compare

| Option | You run | Data and tool runs | Start here |
|---|---|---|---|
| **Hosted** (any hosted plan) | nothing | AgentKube.app, encrypted per organization; HTTP tools run there | [Getting started](getting-started.md) |
| **Hosted with your gateway** (any hosted plan: Free and Developer 1 gateway, Business up to 10) | the gateway container | your machine or cloud (Docker, Podman, Azure Container Instances, Google Cloud Run) | [Connect your gateway](../guides/connect-gateway.md) |
| **Self-hosted** (Enterprise) | the enterprise runtime, which runs your tools itself | your infrastructure, including isolated networks | [Self-hosted and air-gapped](../guides/self-hosted.md) |
| **From source** | the `aka` CLI and the gateway image, built from this repository | your machine | [CLI quick start](cli-quickstart.md) |

## Hosted

Sign up and build. Nothing to install. Tools that call an API (HTTP tools) run on AgentKube.app; command tools and
MCP servers started as a local process need a gateway. See [Accounts](accounts.md).

## Hosted with your gateway

The console and the engine stay hosted. Your tools run in the gateway container on your side, which dials out to
AgentKube.app and listens on no port (unless you turn on local app previews). Every hosted plan can pair one: Free and
Developer one gateway, the other plans up to ten. Run it with Docker or Podman, in Azure Container Instances or Google
Cloud Run, or deploy it from a GitHub workflow. See [Connect your gateway](../guides/connect-gateway.md) and
[Architecture](../concepts/architecture.md).

## Self-hosted (Enterprise)

The enterprise runtime runs in your Docker, Podman, Kubernetes or OpenShift, and serves the console, the widget and
the API. It runs your tools itself, in its own container, next to your agent folder. It is licensed and not part of this
repository: it is set up with AgentKube.app for each Enterprise customer. An Owner activates each new runtime once. See
[Self-hosted and air-gapped](../guides/self-hosted.md).

## From source

The open packages, the `aka` CLI and the gateway image build locally (Node.js 20 or later):

```bash
sh scripts/install-cli.sh          # npm ci, npm run build, and links aka into ~/.npm-global/bin
docker build -f containers/gateway/Containerfile -t agentkubeapp/gateway .
```

## Related

- [Container types](../concepts/container-types.md)
- [Architecture](../concepts/architecture.md)
