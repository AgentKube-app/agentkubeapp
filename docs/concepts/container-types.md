# Container types

About 4 minutes to read. Every image AgentKubeApp uses, what it is for, who runs it, and its ports, env and volumes.

**On this page**

- [At a glance](#at-a-glance)
- [The gateway: agentkubeapp/gateway](#the-gateway-agentkubeappgateway)
  - [What's inside the gateway](#whats-inside-the-gateway)
  - [Tags: standard, dev, slim](#tags-standard-dev-slim)
  - [Ports, env and volumes](#ports-env-and-volumes)
- [The console and the widget](#the-console-and-the-widget)
- [The enterprise runtime image](#the-enterprise-runtime-image)
- [OpenShift and arbitrary user ids](#openshift-and-arbitrary-user-ids)
- [Related](#related)

## At a glance

| Image | Open source | Who runs it | Listens on | Volume |
|---|---|---|---|---|
| `agentkubeapp/gateway` (standard) | yes, `containers/gateway/Containerfile` | you, for Business and Enterprise | nothing | `/data` |
| `agentkubeapp/gateway:dev` | yes, `Containerfile.dev` | you, when tools build apps or use cloud CLIs | nothing | `/data` |
| `agentkubeapp/gateway:slim` | yes, `Containerfile.slim` | you, for Node-only tools | nothing | `/data` |
| Enterprise runtime | no, licensed | you, self-hosted | `4000` | `/data`, `/var/lib/agentkubeapp` |

## The gateway: agentkubeapp/gateway

Your gateway. It pairs once with a one-time code, then long-polls AgentKube.app for work over HTTPS and runs your
tools, each conversation in a sandbox of its own. It never runs as root, listens on no port and writes only to `/data`.

```bash
docker run -d --name agentkubeapp-gateway --restart unless-stopped \
  -e AGENTKUBEAPP_PAIR=<code> \
  -v agentkubeapp-gateway:/data agentkubeapp/gateway
```

Build it yourself from the repository root:

```bash
docker build -f containers/gateway/Containerfile -t agentkubeapp/gateway .
```

### What's inside the gateway

> **Note**
> In the source code the gateway is called the **connector** (the package `@agentkubeapp/connector`, its wire operations and
> API ids). That name is internal only; everything you see, from the image to the console, says gateway.

One container runs everything that happens on your side:

| Part | What it does |
|---|---|
| Pairing and the link | Pairs once with a one-time code, keeps its identity in `/data`, and reaches AgentKube.app only by outbound HTTPS (it listens on no port). |
| Tool runner | Runs your organization's tools (`TOOL.md` and their scripts). |
| MCP servers | Starts the MCP servers listed in `.mcp.json`, lists their tools and runs them. |
| Sandbox | Gives each conversation its own sandbox (its own user; with the seccomp profile, its own network and file system). |
| Files | Keeps the files a conversation uploads or makes, and previews of what tools build. |
| Keys and secrets | Scans your agent, tool and MCP files for keys and secrets, and keeps secret values on your side. |
| Web reading | Reads web pages for tools that are allowed to. |
| Tool packages | Installs, lists, holds and removes the packages your tools need, with a security check. |
| Schedules | Keeps the scheduled runs it was given. |

### Tags: standard, dev, slim

| Tag | Base | What tools can use | Size, about |
|---|---|---|---|
| `latest` (**Standard**) | Debian 13, Node 24 | Node 24; Python 3 with requests, Pillow, CairoSVG, python-docx, openpyxl, pypdf, reportlab, msal, matplotlib, numpy; Chromium; Noto fonts with Arabic and Urdu; Node docx, exceljs, pdf-lib; git, curl, jq; `agentkube-block` | 1.9 GB |
| `dev` (**Standard + app development**) | the standard tag | everything above, plus the .NET 8 SDK, pnpm, build tools, Google Cloud CLI, AWS CLI v2, Azure CLI | 3.5 GB |
| `slim` | Alpine, Node 24 | Node 24 only | 60 MB |

Switch tags by starting the other tag with the same `/data` volume. The gateway keeps its identity there and
reconnects as itself. Details and how to extend the image: [`connector/images.md`](../connector/images.md).

### Ports, env and volumes

**Ports:** none. The gateway only connects out.

**Volume:** `/data`, owned by user 1001 and group 0. It holds the gateway's identity and keys, `work/` (the home
folder) and `sessions/` (one folder per conversation).

**Environment you may set:**

| Variable | Default | Meaning |
|---|---|---|
| `AGENTKUBEAPP_PAIR` | | The one-time pairing code from **Settings** › **Engine and gateway**. Needed only for the first start, or to pair again. |
| `AGENTKUBEAPP_URL` | `https://agentkube.app` | Where to connect. Must be `https`. |
| `AGENTKUBEAPP_SANDBOX` | on | `off` turns the conversation sandbox off. Not recommended. |
| `AGENTKUBEAPP_FILES_KEEP_DAYS` | off | Days a conversation folder may stay untouched before it is removed. |
| `AGENTKUBEAPP_NPM_REGISTRY`, `AGENTKUBEAPP_PIP_INDEX` | the public registries | Mirrors for the packages tools declare. |

**Set by the image:** `AGENTKUBEAPP_DATA=/data`, `AGENTKUBEAPP_FLAVOUR` (`standard`, `dev` or `slim`),
`AGENTKUBEAPP_CHROMIUM`, `HOME=/data/work`.

**Security options:** run with AgentKubeApp's seccomp profile, which is inside the image, to get the **sealed** sandbox:

```bash
docker run --rm --entrypoint cat agentkubeapp/gateway /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
docker run -d --name agentkubeapp-gateway --restart unless-stopped \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-gateway:/data agentkubeapp/gateway
```

Without it the gateway falls back to a weaker mode. See [`connector/sandbox.md`](../connector/sandbox.md).

## The console and the widget

Both are AgentKube.app's own and are not part of this repository.

- **Console**: the web app you build, try and run agents in. AgentKube.app serves it on hosted plans, and the runtime
  image serves it at `/` when self-hosted.
- **Widget**: `w.js`, one dependency-free script for your site, and the hosted chat page at `/chat/<agent>`. See
  [Go live](../guides/go-live.md).

## The enterprise runtime image

For self-hosted Enterprise installs, AgentKube.app provides a private, licensed runtime image. It is built on the
public gateway image and adds the open gateway server, plus AgentKube.app's private console and widget and the
licensed engine, which it fetches and verifies at start. It listens on port `4000`, keeps the agent folder (a repository) in `/data` and its own
state in `/var/lib/agentkubeapp`, and reads its runtime secrets from your vault or a mounted secret folder. It is pulled
from AgentKube.app's private registry with enterprise credentials. See [Self-hosted and air-gapped](../guides/self-hosted.md).

## OpenShift and arbitrary user ids

Every image runs unprivileged. The gateway runs as user 1001; the runtime as an unprivileged user. Everything they
write belongs to **group 0** with group write (folders `0770`), so OpenShift's arbitrary user ids in group 0 work
without changes, and so does rootless Podman. See [OpenShift and Kubernetes](../guides/openshift-kubernetes.md).

## Related

- [Architecture](architecture.md)
- [Connect your gateway](../guides/connect-gateway.md)
- [`connector/images.md`](../connector/images.md), [`connector/sandbox.md`](../connector/sandbox.md)
