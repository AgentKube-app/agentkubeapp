# Connect your gateway

About 5 minutes to run the connector on your machine, so your tools run next to your data.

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
- Outbound HTTPS to `agentkube.app`. No inbound port.
- The Owner role in your organization. Gateway settings are visible to the Owner only.

## Steps

1. In the console, open **Settings** › **Engine and gateway** and select **Pair a gateway**.
2. Copy the **Docker command** (or **Podman command**). It holds a one-time code:

   ```bash
   docker run -d --name agentkubeapp-connector --restart unless-stopped \
     -e AGENTKUBEAPP_PAIR=<code> \
     -v agentkubeapp-connector:/data agentkubeapp/connector
   ```

3. Run it, then check the log:

   ```bash
   docker logs -f agentkubeapp-connector
   ```

   You should see `paired: connector <id>`.
4. **Settings** › **Engine and gateway** › **Connection** now shows the gateway.

The pairing code is used once. The connector keeps its identity in the `/data` volume and reconnects as itself after a
restart. You can leave `AGENTKUBEAPP_PAIR` in the command; a code it already used is ignored.

## Run it sealed

For the strongest sandbox, start the container with AgentKubeApp's seccomp profile. It is inside the image:

```bash
docker run --rm --entrypoint cat agentkubeapp/connector /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
docker rm -f agentkubeapp-connector
docker run -d --name agentkubeapp-connector --restart unless-stopped \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-connector:/data agentkubeapp/connector
```

The log then says `sandbox: sealed`. Without the profile the gateway runs in **weak** mode: each conversation still gets
a user of its own, but no network or file-system namespace. Details: [`connector/sandbox.md`](../connector/sandbox.md).

## Compose and Podman

<details>
<summary>Docker Compose</summary>

```yaml
services:
  connector:
    image: agentkubeapp/connector
    restart: unless-stopped
    environment:
      AGENTKUBEAPP_PAIR: ${AGENTKUBEAPP_PAIR:-}
    security_opt:
      - seccomp=./agentkube-seccomp.json
    volumes:
      - agentkubeapp-connector:/data
volumes:
  agentkubeapp-connector:
```

</details>

<details>
<summary>Rootless Podman with automatic updates</summary>

```bash
podman run -d --name agentkubeapp-connector --label io.containers.autoupdate=registry \
  -e AGENTKUBEAPP_PAIR=<code> -v agentkubeapp-connector:/data docker.io/agentkubeapp/connector:latest
podman generate systemd --new --name agentkubeapp-connector --files && mkdir -p ~/.config/systemd/user \
  && mv container-agentkubeapp-connector.service ~/.config/systemd/user/
systemctl --user enable --now container-agentkubeapp-connector.service podman-auto-update.timer
```

</details>

## Update and switch tags

Stop the container and start the new version or another tag (`:dev`, `:slim`) with the same `/data` volume. No new
pairing is needed. See [Container types](../concepts/container-types.md).

> **Note**
> AgentKubeApp never installs anything on your machine and never restarts your container. You decide when to update.

## If it does not connect

| Log line | What to do |
|---|---|
| `not paired yet` | Start it with `AGENTKUBEAPP_PAIR` set to a code from **Pair a gateway**. |
| `pairing refused (...): the code may be used or expired` | Make a new code and start the container with it. |
| `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app`. It retries on its own. |
| `refusing to run as root` | Remove `--user 0`. The image runs as user 1001. |
| `cannot use the data folder /data` | The volume is not writable by user 1001 or group 0. |

## Related

- [Architecture](../concepts/architecture.md)
- [Keys and secrets](keys-and-secrets.md)
- [OpenShift and Kubernetes](openshift-kubernetes.md)
