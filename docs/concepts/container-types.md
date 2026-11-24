# Container types

About 4 minutes to read. Every image AgentKubeApp uses, what it is for, who runs it, and its ports, env and volumes.

**On this page**

- [At a glance](#at-a-glance)
- [The connector: agentkubeapp/connector](#the-connector-agentkubeappconnector)
  - [Tags: standard, dev, slim](#tags-standard-dev-slim)
  - [Ports, env and volumes](#ports-env-and-volumes)
- [The console and the widget](#the-console-and-the-widget)
- [The enterprise runtime image](#the-enterprise-runtime-image)
- [OpenShift and arbitrary user ids](#openshift-and-arbitrary-user-ids)
- [Related](#related)

## At a glance

| Image | Open source | Who runs it | Listens on | Volume |
|---|---|---|---|---|
| `agentkubeapp/connector` (standard) | yes, `containers/gateway/Containerfile` | you, for Business and Enterprise | nothing | `/data` |
| `agentkubeapp/connector:dev` | yes, `Containerfile.dev` | you, when tools build apps or use cloud CLIs | nothing | `/data` |
| `agentkubeapp/connector:slim` | yes, `Containerfile.slim` | you, for Node-only tools | nothing | `/data` |
| Enterprise runtime | no, licensed | you, self-hosted | `4000` | `/data`, `/var/lib/agentkubeapp` |

## The connector: agentkubeapp/connector

Your gateway. It pairs once with a one-time code, then long-polls AgentKube.app for work over HTTPS and runs your
tools, each conversation in a sandbox of its own. It never runs as root, listens on no port and writes only to `/data`.

```bash
docker run -d --name agentkubeapp-connector --restart unless-stopped \
  -e AGENTKUBEAPP_PAIR=<code> \
  -v agentkubeapp-connector:/data agentkubeapp/connector
```

Build it yourself from the repository root:

```bash
docker build -f containers/gateway/Containerfile -t agentkubeapp/connector .
```

### Tags: standard, dev, slim

| Tag | Base | What tools can use | Size, about |
|---|---|---|---|
| `latest` (**Standard**) | Debian 13, Node 24 | Node 24; Python 3 with requests, Pillow, CairoSVG, python-docx, openpyxl, pypdf, reportlab, msal, matplotlib, numpy; Chromium; Noto fonts with Arabic and Urdu; Node docx, exceljs, pdf-lib; git, curl, jq; `agentkube-block` | 1.9 GB |
| `dev` (**Standard + app development**) | the standard tag | everything above, plus the .NET 8 SDK, pnpm, build tools, Google Cloud CLI, AWS CLI v2, Azure CLI | 3.5 GB |
| `slim` | Alpine, Node 24 | Node 24 only | 60 MB |

Switch tags by starting the other tag with the same `/data` volume. The connector keeps its identity there and
reconnects as itself. Details and how to extend the image: [`connector/images.md`](../connector/images.md).

### Ports, env and volumes

**Ports:** none. The connector only connects out.

**Volume:** `/data`, owned by user 1001 and group 0. It holds the connector's identity and keys, `work/` (the home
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
docker run --rm --entrypoint cat agentkubeapp/connector /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
docker run -d --name agentkubeapp-connector --restart unless-stopped \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-connector:/data agentkubeapp/connector
```

Without it the gateway falls back to a weaker mode. See [`connector/sandbox.md`](../connector/sandbox.md).

## The console and the widget

- **Console** (`apps/harness`): the web app you build, try and run agents in. AgentKube.app serves it on hosted plans,
  and the runtime image serves it at `/` when self-hosted. Run it from source with `npm run dev -w @agentkubeapp/harness`
  (port 5183). `apps/console` is the previous version.
- **Widget** (`apps/widget`): `w.js`, one dependency-free script for your site, and the hosted chat page at
  `/chat/<agent>`. See [Go live](../guides/go-live.md).

## The enterprise runtime image

For self-hosted Enterprise installs, AgentKube.app provides a private, licensed runtime image. It is built on the
public connector image and adds the open gateway server, the console and the widget, plus the licensed engine, which it
fetches and verifies at start. It listens on port `4000`, keeps the agent folder (a repository) in `/data` and its own
state in `/var/lib/agentkubeapp`, and reads its runtime secrets from your vault or a mounted secret folder. It is pulled
from AgentKube.app's private registry with enterprise credentials. See [Self-hosted and air-gapped](../guides/self-hosted.md).

## OpenShift and arbitrary user ids

Every image runs unprivileged. The connector runs as user 1001; the runtime as an unprivileged user. Everything they
write belongs to **group 0** with group write (folders `0770`), so OpenShift's arbitrary user ids in group 0 work
without changes, and so does rootless Podman. See [OpenShift and Kubernetes](../guides/openshift-kubernetes.md).

## Related

- [Architecture](architecture.md)
- [Connect your gateway](../guides/connect-gateway.md)
- [`connector/images.md`](../connector/images.md), [`connector/sandbox.md`](../connector/sandbox.md)
