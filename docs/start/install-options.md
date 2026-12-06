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
| **Hosted** (Free, Developer) | nothing | AgentKube.app, encrypted per organization | [Getting started](getting-started.md) |
| **Hosted with your gateway** (Business) | the gateway container | your machine or cloud | [Connect your gateway](../guides/connect-gateway.md) |
| **Self-hosted** (Enterprise) | the enterprise runtime and the gateway | your infrastructure, including isolated networks | [Self-hosted and air-gapped](../guides/self-hosted.md) |
| **From source** | the `aka` CLI and the gateway image, built from this repository | your machine | [Quick start from the terminal](cli-quickstart.md) |

## Hosted

Sign up and build. Nothing to install. See [Accounts](accounts.md).

## Hosted with your gateway

The console and the engine stay hosted. Your tools run in the gateway container on your side, which dials out to
AgentKube.app and listens on no port (unless you turn on local app previews). See [Architecture](../concepts/architecture.md).

## Self-hosted (Enterprise)

The enterprise runtime runs in your Docker, Podman, Kubernetes or OpenShift, and serves the console, the widget and
the API. It is licensed and not part of this repository: it is set up with AgentKube.app for each Enterprise customer.
An Owner activates each new runtime once. See [Self-hosted and air-gapped](../guides/self-hosted.md).

## From source

The open packages, the `aka` CLI and the gateway image build locally (Node.js 20 or later):

```bash
sh scripts/install-cli.sh          # npm ci, npm run build, and links aka into ~/.npm-global/bin
docker build -f containers/gateway/Containerfile -t agentkubeapp/gateway .
```

## Related

- [Container types](../concepts/container-types.md)
- [Architecture](../concepts/architecture.md)
