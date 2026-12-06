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
| `agentkubeapp/gateway:dev` | yes, `containers/gateway/Containerfile.dev` | you, when tools build apps or use cloud CLIs | nothing | `/data` |
| `agentkubeapp/gateway:slim` | yes, `containers/gateway/Containerfile.slim` | you, for Node-only tools | nothing | `/data` |
| Enterprise runtime | no, licensed | you, self-hosted | `4000` | `/data`, `/var/lib/agentkubeapp` |

The gateway listens on port `8800` only when you turn on app previews (`AGENTKUBEAPP_PREVIEW_LOCAL`, below).

## The gateway: agentkubeapp/gateway

Your gateway. It pairs once with a one-time code, then long-polls AgentKube.app for work over HTTPS and runs your
tools, each conversation in a sandbox of its own. It never runs as root, listens on no port (unless you turn on app previews) and writes only
to `/data`.

```bash
docker run -d --name agentkubeapp-gateway --restart unless-stopped \
  -e AGENTKUBEAPP_PAIR=<code> \
  -v agentkubeapp-gateway:/data agentkubeapp/gateway
```

Or let the CLI pair and start it: `aka gateway install`. It uses the tag AgentKube.app offers as the default (`dev`
unless the server says otherwise); choose with `--image standard|dev|slim`.

Build it yourself from the repository root:

```bash
docker build -f containers/gateway/Containerfile -t agentkubeapp/gateway .
docker build -f containers/gateway/Containerfile.dev --build-arg BASE=agentkubeapp/gateway -t agentkubeapp/gateway:dev .
docker build -f containers/gateway/Containerfile.slim -t agentkubeapp/gateway:slim .
```

### What's inside the gateway

> **Note**
> In the source code the gateway is called the **connector** (the package `@agentkubeapp/connector` in
> `packages/connector`, its wire operations and API ids). That name is internal only; everything you see, from the image
> to the console and the CLI, says gateway. The shared names are in
> [`packages/spec/src/gateway-names.ts`](../../packages/spec/src/gateway-names.ts).

One container runs everything that happens on your side:

| Part | What it does |
|---|---|
| Pairing and the link | Pairs once with a one-time code, keeps its identity in `/data`, and reaches AgentKube.app only by outbound HTTPS. It signs every request with its own key and checks every piece of work against AgentKube.app's key. |
| Tool runner | Runs your organization's tools (`TOOL.md` and their scripts). |
| MCP servers | Starts the MCP servers listed in `.mcp.json`, lists their tools and runs them. |
| Sandbox | Gives each conversation its own sandbox: a separate user, and network only through the gateway's proxy to the hosts a tool lists. With the seccomp profile, its own namespaces and file system too. |
| Files and previews | Keeps the files a conversation uploads or makes in `/data/sessions/`, makes viewable copies of them, and serves previews of sites and apps tools build. |
| Keys and secrets | Scans your agent, tool, MCP, provider and channel files for `${NAME}` references and says which are set or missing on the gateway. It reports names, never values. |
| Web reading | Reads public web pages for agents that list the site under `web:`. Private, loopback and metadata addresses are refused. |
| Tool packages | Installs, lists, holds and removes the packages your tools need. Each package is checked for malware and known advisories first; a serious advisory waits for an Owner's approval in the **Inbox**. |
| Schedules | Keeps the organization's schedules it is sent and starts each due run once. |

### Tags: standard, dev, slim

| Tag | Base | What tools can use | Size, about |
|---|---|---|---|
| `latest` (**Standard**) | Debian 13, Node 24 | Node 24; Python 3 with requests, Pillow, CairoSVG, python-docx, openpyxl, pypdf, reportlab, msal, matplotlib, numpy; Chromium (headless shell); Noto fonts with Arabic and Urdu; Node docx, exceljs, pdf-lib; git, curl, jq; `agentkube-block` | 1.9 GB |
| `dev` (**Standard + app development**) | the standard tag | everything above, plus the .NET 8 SDK, npm and pnpm, build tools, Google Cloud CLI, AWS CLI v2, Azure CLI | 3.5 GB |
| `slim` | Alpine, Node 24 | Node 24 only | 60 MB |

Switch tags with `aka gateway switch standard|dev`, or by starting the other tag with the same `/data` volume. The
gateway keeps its identity there and reconnects as itself. Details and how to extend the image: [`connector/images.md`](../connector/images.md).

### Ports, env and volumes

**Ports:** none. The gateway only connects out. The one exception: with `AGENTKUBEAPP_PREVIEW_LOCAL` set, it serves app
previews on port `8800`.

**Volume:** `/data`, owned by user 1001 and group 0. It holds the gateway's identity and keys, `work/` (the home
folder), `sessions/` (one folder per conversation), `tools/` (installed tool packages) and an optional `.env` with
tool secrets.

**Environment you may set:**

| Variable | Default | Meaning |
|---|---|---|
| `AGENTKUBEAPP_PAIR` | | The one-time pairing code from **Settings** › **Engine and gateway**. Needed only for the first start, or to pair again. |
| `AGENTKUBEAPP_URL` | `https://agentkube.app` | Where to connect. Must be `https`. |
| `AGENTKUBEAPP_SANDBOX` | on | `off` turns the conversation sandbox off. Not recommended. |
| `AGENTKUBEAPP_SANDBOX_SAME_UID` | off | `1` lets tools run as the gateway's own user when it runs under an arbitrary user id. See [OpenShift](#openshift-and-arbitrary-user-ids). |
| `AGENTKUBEAPP_FILES_KEEP_DAYS` | off | Days a conversation folder may stay untouched before it is removed. Off: kept until the conversation is deleted. |
| `AGENTKUBEAPP_NPM_REGISTRY`, `AGENTKUBEAPP_PIP_INDEX`, `AGENTKUBEAPP_NUGET_SOURCE` | the public registries | Mirrors for the packages tools install. |
| `AGENTKUBEAPP_PREVIEW_LOCAL` | off | The address a browser uses for app previews, for example `http://localhost:8800`. Turns on the preview server on port `8800`; publish that port too. |

**Set by the image:** `AGENTKUBEAPP_DATA=/data` and `AGENTKUBEAPP_FLAVOUR` (`standard`, `dev` or `slim`); the standard
and dev tags also set `AGENTKUBEAPP_CHROMIUM` and `HOME=/data/work`.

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
public gateway image and adds AgentKube.app's server, console and widget. It holds no engine code: at start it presents
the licence, fetches the licensed engine, checks its signature and caches it. It listens on port `4000`, keeps the agent
folder (a repository) in `/data` and its own state in `/var/lib/agentkubeapp`, and reads its runtime secrets from your
vault or a mounted secret folder (`AGENTKUBEAPP_SECRETS_DIR`). It is pulled from AgentKube.app's private registry with
enterprise credentials. See [Self-hosted and air-gapped](../guides/self-hosted.md).

## OpenShift and arbitrary user ids

Every image runs unprivileged. The gateway runs as user 1001; the runtime as user 1000. Everything they write belongs
to **group 0** with group write (folders `0770`), so they start under OpenShift's arbitrary user ids in group 0 and
under rootless Podman.

One limit: tools run as a separate user only when the gateway runs as its own user 1001. Under an arbitrary user id
the gateway refuses tool runs and says why, unless you set `AGENTKUBEAPP_SANDBOX_SAME_UID=1`. Tools then run as the
gateway's own user and can read its keys in `/data`. See [OpenShift and Kubernetes](../guides/openshift-kubernetes.md).

## Related

- [Architecture](architecture.md)
- [Connect your gateway](../guides/connect-gateway.md)
- [`connector/images.md`](../connector/images.md), [`connector/sandbox.md`](../connector/sandbox.md)
