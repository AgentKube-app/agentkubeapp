# Connect your gateway

About 5 minutes to run the gateway on your machine, so your tools run next to your data.

**On this page**

- [What you need](#what-you-need)
- [Steps](#steps)
- [Run it sealed](#run-it-sealed)
- [Compose and Podman](#compose-and-podman)
- [Update and switch tags](#update-and-switch-tags)
- [If it does not connect](#if-it-does-not-connect)
- [Related](#related)

## What you need

- Docker or Podman, on Linux, macOS or Windows.
- Outbound HTTPS to `agentkube.app`. Nothing reaches the gateway from outside. (The command binds one local port,
  `127.0.0.1:8800`, for app previews on this machine only.)
- Write access on **Deploy** to pair a gateway (for example Owner, Admin, Developer or Infrastructure). Read access on
  Deploy shows the gateway settings.

## Steps

1. In the console, open **Settings** › **Engine and gateway** and select **Pair a gateway**.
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
5. **Settings** › **Engine and gateway** › **Connection** now shows the gateway as connected.

The pairing code is used once. The gateway keeps its identity in the `/data` volume and reconnects as itself after a
restart. You can leave `AGENTKUBEAPP_PAIR` in the command; a code it already used is ignored.

With the CLI, `aka gateway install` does the same with Docker on this machine: it asks for a code with your sign-in, saves the
profile and runs the command. `aka gateway status` and `aka gateway logs` then show it.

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
pairing is needed. **Settings** › **Engine and gateway** shows the commands for **Update** and **Switch image**. With the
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
