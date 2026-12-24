# Connect your gateway

About 5 minutes to run the gateway on your machine, so your tools run next to your data.

**On this page**

- [What you need](#what-you-need)
- [Steps](#steps)
- [Add a gateway without Docker on this machine](#add-a-gateway-without-docker-on-this-machine)
- [Add a gateway in Azure Container Instances or Google Cloud Run](#add-a-gateway-in-azure-container-instances-or-google-cloud-run)
  - [Deploy with GitHub](#deploy-with-github)
- [Choose the port](#choose-the-port)
- [Manage it without Docker on this machine](#manage-it-without-docker-on-this-machine)
- [Run it sealed](#run-it-sealed)
- [Compose and Podman](#compose-and-podman)
- [Update and switch tags](#update-and-switch-tags)
- [If it does not connect](#if-it-does-not-connect)
- [Related](#related)

## What you need

- Docker or Podman, on Linux, macOS or Windows.
- Outbound HTTPS to `agentkube.app`. Nothing reaches the gateway from outside. (The command binds one local port,
  `127.0.0.1:8800` unless you [choose another](#choose-the-port), for app previews on this machine only.)
- Write access on **Deploy** to pair a gateway (for example Owner, Admin, Developer or Infrastructure). Read access on
  Deploy shows the gateway settings.

## Steps

1. In the console, open **Settings** › **Execution & Gateway** and select **Pair a gateway** (**+ Add a gateway** for
   another one; under **Where will it run**, pick **Docker** or **Podman**).
2. Pick the **Image**: **Standard**, **Standard + app development** (the default) or **Slim**. For Standard + app
   development, keep **Seccomp sandbox** ticked. Then select **Get pairing code**.
3. Copy the **Docker command** (or **Podman command**). It holds a one-time code. For a sealed image it first saves the
   seccomp profile, then starts the gateway:

   ```bash
   docker run --rm --entrypoint cat agentkubeapp/gateway:dev /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
   docker run -d --name agentkubeapp-gateway --restart unless-stopped --hostname "$(hostname)" \
     --security-opt seccomp=agentkube-seccomp.json \
     -e AGENTKUBEAPP_URL=https://agentkube.app -e AGENTKUBEAPP_PAIR=<code> \
     -p 127.0.0.1:8800:8800 -e AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:8800 \
     -v agentkubeapp-gateway:/data agentkubeapp/gateway:dev
   ```

4. Run it, then check the log:

   ```bash
   docker logs -f agentkubeapp-gateway
   ```

   You should see `paired: gateway <id>`.
5. **Settings** › **Execution & Gateway** › **Connection** now shows the gateway as connected.

The pairing code is used once. The gateway keeps its identity in the `/data` volume and reconnects as itself after a
restart. You can leave `AGENTKUBEAPP_PAIR` in the command; a code it already used is ignored.

With the CLI, `aka gateway install` does the same with Docker on this machine: it asks for a code with your sign-in, saves the
profile and runs the command. `aka gateway status` and `aka gateway logs` then show it.

## Add a gateway without Docker on this machine

The gateway can run on another machine than the one you use the CLI on, for example when the CLI runs in a container, or
the gateway goes on a server. `aka gateway add` asks for the one-time code with your sign-in and prints the command to run
on the gateway's machine. It doesn't need or call Docker here.

```bash
aka gateway add --image standard
```

```text
[1/2] Image
  ✓ Standard · seccomp sandbox
[2/2] Pair
  ✓ One-time pairing code issued

  Run this on the gateway's machine. The pairing code works once, for a short time.

    docker run --rm --entrypoint cat agentkubeapp/gateway:latest /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
    docker run -d --name agentkubeapp-gateway --restart unless-stopped --hostname "$(hostname)" ...
```

It takes `--image dev|standard|slim`, `--sandbox` or `--no-sandbox` (for dev), `--port <n>`, `--name`, `--volume` and
`--json` (the server's answer and the command, for scripts). It asks the same server route as the console's **Pair a
gateway**, so the command is the console's. `aka gateway install` is the same request followed by `docker run` on this
machine.

When your organization already has a gateway, the command for the next one gets its own container and volume name
(`agentkubeapp-gateway-2`, then `-3`) and its own port (8801, then 8802), so both can run on one machine. `--name`,
`--volume` and `--port` still win. If a gateway of another organization already uses the name there, change it after
`--name` and before `:/data` to one new name. Never share the volume: it holds the gateway's identity.

To replace a code you have not used, pass it: `aka gateway add --replace-code <code>` (the console's **Get a new code**). The
old code stops working and the new command keeps the same names. Without it, each `aka gateway add` is for a further gateway.

From the SDK, `addGateway()` does the same; see [the SDK reference](../reference/sdk.md#add-a-gateway).

## Add a gateway in Azure Container Instances or Google Cloud Run

`--target` picks where the gateway runs: `docker` (the default, the command above), `aci` (Azure Container Instances) or
`cloudrun` (a Google Cloud Run worker pool). For a cloud target, the server builds the commands for that place with the
one-time code: you run them with `az` or `gcloud`, signed in to your own subscription or project. AgentKube.app never
deploys for you.

| Console | CLI | SDK |
|---|---|---|
| **Settings** › **Execution & Gateway** › **+ Add a gateway** › **Where will it run**: **Azure Container Instances** or **Google Cloud Run**, then **How** › **Run the commands** | `aka gateway add --target aci\|cloudrun [--out <dir>]` | `addGateway(aka, { target: 'aci' \| 'cloudrun' })` |

The console's step 3 shows the pairing code, the commands and the two scripts (`gateway-<target>.sh` and
`gateway-<target>-update.sh`) with **Copy** and **Download**.

```bash
aka gateway add --target aci
aka gateway add --target cloudrun --image standard --out ./gateway
```

Each target gets 1 vCPU and 2 GB, always running, no public IP or port (the gateway only connects out), the image tag
pinned to the gateway version, the code kept secret (an ACI secure variable, or a Secret Manager secret on Cloud Run),
and `/data` on storage that outlives the container (an Azure Files share, or a Cloud Storage bucket). The output also
has the update command (the same name and storage, a new image) and these notes:

- **Sandbox:** the gateway doesn't run sealed there today. ACI can't take its seccomp profile (weaker isolation); Cloud
  Run turns off privilege escalation, so the gateway can't switch to its tools user. See
  [the gateway sandbox](../connector/sandbox.md).
- **`/data` must persist:** it holds the gateway's identity. If it is lost, the gateway asks to pair again and the used
  code is refused; get a new code.
- **Azure Files (ACI):** Microsoft documents that an Azure Files mount needs the container to run as root. The gateway
  runs as user 1001 and never as root; if it stops with `cannot use the data folder /data`, see the guide.

The pairing code is printed once, above the commands, and is never written into them. Run the saved script (`--out`),
which asks for the code without showing it, or set `AGENTKUBEAPP_PAIR` to the code first and then paste the rest
(pasting everything at once can't answer a prompt). Without a code the commands stop before anything is deleted or
deployed. They can be run again with a new code (re-pair): the storage, the secret and Cloud Run's service account are
created only when missing, ACI's container group is replaced, and Cloud Run's secret gets a new version that the worker
pool is pinned to, so it starts again with the new code. On ACI they also register the `Microsoft.ContainerInstance`
and `Microsoft.Storage` resource providers; on Cloud Run they create the gateway's own service account.

`--out <dir>` also writes the commands to `gateway-aci.sh` / `gateway-cloudrun.sh` and the update to
`…-update.sh`, readable by you only. `--port`, `--sandbox` and `--no-sandbox` are for Docker only, and `aka gateway
install` (Docker on this machine) takes no `--target` or `--out`. From the SDK:
`addGateway(aka, { image: 'standard', target: 'aci' })`.

Step by step, from an empty account: [Azure Container Instances](azure-container-instances.md) ·
[Google Cloud Run](google-cloud-run.md).

### Deploy with GitHub

Instead of running the commands yourself, a workflow in your GitHub repository can deploy the gateway: with GitHub
connected in **Settings** › **Deployment & Pipelines**, **+ Add a gateway** › **How** offers **Deploy with GitHub**
(CLI: `aka gateway add --via github --repo <owner/repo> --env <env>,…`; SDK: `addGateway(aka, { target, via: 'github',
alm })`). Release managers then start each environment's deploy. See
[Deploy a gateway with GitHub](deploy-gateway-with-github.md).

## Choose the port

App previews use one port on the gateway's machine, `8800` by default. If it's taken, choose another from 1024 to 65535:

```bash
aka gateway add --port 18003
aka gateway install --port 18003
```

The gateway still listens on 8800 inside its container. Only the machine's side changes: the command publishes
`-p 127.0.0.1:18003:8800` and sets `AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:18003`, so preview links open on that port.
`aka gateway update` and `aka gateway switch` keep the port you chose. The SDK takes it as `port` in `addGateway()`.

## Manage it without Docker on this machine

`aka gateway status`, `secrets` and `disconnect` go through AgentKubeApp and work from anywhere. `aka gateway logs`,
`start`, `stop`, `update` and `switch` need Docker. Without Docker here, each prints the exact commands to run on the
gateway's machine instead, and exits with 1:

```text
$ aka gateway logs --tail 20
✗ Docker isn't installed or isn't running here. Run these on the gateway's machine:
    docker logs --tail 20 agentkubeapp-gateway
```

For `update` and `switch`, the commands pull the image, remove the container and start it again under the same name and
volume, so it keeps its pairing. When `aka` didn't install the gateway, `update` can't know your `docker run` command:
it prints the pull and the removal, then asks you to start it again with your own command, without `AGENTKUBEAPP_PAIR`.
`switch` for a gateway `aka` didn't install prints the console's **Switch image** commands, as it always has. The SDK
returns the same commands with `gatewayDockerCommands()`.

## Run it sealed

The console's command runs the gateway sealed: the **Standard** image always, **Standard + app development** when
**Seccomp sandbox** is ticked. **Slim** has no sandbox. The log then says `sandbox: sealed (bubblewrap, tools user)`.

To seal a gateway you started without the profile, save the profile from the image and start the container again with
it:

```bash
docker run --rm --entrypoint cat agentkubeapp/gateway /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
docker rm -f agentkubeapp-gateway
docker run -d --name agentkubeapp-gateway --restart unless-stopped \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-gateway:/data agentkubeapp/gateway
```

Without the profile the gateway runs in **weak** mode: each conversation still gets a user of its own, but no network
or file-system namespace. Details: [`connector/sandbox.md`](../connector/sandbox.md).

## Compose and Podman

<details>
<summary>Docker Compose</summary>

```yaml
services:
  gateway:
    image: agentkubeapp/gateway
    restart: unless-stopped
    environment:
      AGENTKUBEAPP_PAIR: ${AGENTKUBEAPP_PAIR:-}
    security_opt:
      - seccomp=./agentkube-seccomp.json
    volumes:
      - agentkubeapp-gateway:/data
volumes:
  agentkubeapp-gateway:
```

</details>

<details>
<summary>Rootless Podman with automatic updates</summary>

```bash
podman run -d --name agentkubeapp-gateway --label io.containers.autoupdate=registry \
  -e AGENTKUBEAPP_PAIR=<code> -v agentkubeapp-gateway:/data docker.io/agentkubeapp/gateway:latest
podman generate systemd --new --name agentkubeapp-gateway --files && mkdir -p ~/.config/systemd/user \
  && mv container-agentkubeapp-gateway.service ~/.config/systemd/user/
systemctl --user enable --now container-agentkubeapp-gateway.service podman-auto-update.timer
```

</details>

## Update and switch tags

Stop the container and start the new version or another tag (`:dev`, `:slim`) with the same `/data` volume. No new
pairing is needed. **Settings** › **Execution & Gateway** shows the commands for **Update** and **Switch image**. With the
CLI: `aka gateway update` pulls the image again and restarts the gateway; `aka gateway switch standard|dev` changes the
image. See [Container types](../concepts/container-types.md).

> **Note**
> AgentKubeApp never updates or restarts your container on its own. You decide when to update.

## If it does not connect

| Log line | What to do |
|---|---|
| `not paired yet` | Start it with `AGENTKUBEAPP_PAIR` set to a code from **Pair a gateway**. |
| `pairing refused (...): the code may be used or expired` | Make a new code and start the container with it. |
| `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app`. It retries on its own. |
| `tools cannot run: this gateway runs as user id ...` | The container runs as another user id. Run the image's own user; see [`connector/sandbox.md`](../connector/sandbox.md). |
| `refusing to run as root` | Remove `--user 0` (or `--user root`). The image runs as user 1001. |
| `cannot use the data folder /data` | The volume is not writable by user 1001 or group 0. |

## Related

- [Architecture](../concepts/architecture.md)
- [Keys and secrets](keys-and-secrets.md)
- [OpenShift and Kubernetes](openshift-kubernetes.md)
