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
| **Hosted with your gateway** (Business) | the connector container | your machine or cloud | [Connect your gateway](../guides/connect-gateway.md) |
| **Self-hosted** (Enterprise) | the runtime image and the connector | your infrastructure, including isolated networks | [Self-hosted and air-gapped](../guides/self-hosted.md) |
| **From source** | this repository | your machine | [CLI](../reference/cli.md) |

## Hosted

Sign up and build. Nothing to install. See [Accounts](accounts.md).

## Hosted with your gateway

The console and the engine stay hosted. Your tools run in the connector container on your side, which dials out to
AgentKube.app and listens on no port. See [Architecture](../concepts/architecture.md).

## Self-hosted (Enterprise)

The runtime image runs in your Docker, Podman, Kubernetes or OpenShift, and serves the console, the widget and the
gateway API. It is a licensed image, pulled from AgentKube.app's private registry. An Owner activates each new runtime
once. See [Self-hosted and air-gapped](../guides/self-hosted.md) and [Deploy](../guides/deploy.md).

## From source

Everything in this repository builds and runs locally:

```bash
npm ci && npm run build
npx agentkubeapp-run --folder examples/northwind --agent intake-desk "Hello"
docker build -f containers/gateway/Containerfile -t agentkubeapp/connector .
```

The basic open engine (`packages/engine-basic`) runs agents with your model key. See [CLI](../reference/cli.md).

## Related

- [Container types](../concepts/container-types.md)
- [Architecture](../concepts/architecture.md)
