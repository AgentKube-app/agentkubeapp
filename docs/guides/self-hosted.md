# Self-hosted and air-gapped

About 5 minutes to read. How a self-hosted runtime is activated, licensed and kept the same across reinstalls.

> **Note**
> The runtime image is private and not publicly available today. AgentKube.app provides it to Enterprise customers by
> agreement. The gateway (`agentkubeapp/gateway`) is public: see [Connect your gateway](connect-gateway.md).

**On this page**

- [What you need](#what-you-need)
- [Start the runtime](#start-the-runtime)
- [Activate it](#activate-it)
- [Licence and check-in](#licence-and-check-in)
- [Reinstall and recovery](#reinstall-and-recovery)
- [Air-gapped](#air-gapped)
- [If activation does not work](#if-activation-does-not-work)
- [Related](#related)

## What you need

- An Enterprise agreement with AgentKube.app, which provides the runtime image.
- Docker, Podman, Kubernetes or OpenShift.
- A repository for your agent folder, and a key vault or a mounted secret folder.
- Outbound HTTPS to `agentkube.app` and to your model providers (not needed when air-gapped).

## Start the runtime

The runtime image listens on port `4000` and uses two volumes: `/data`, your agent folder, and
`/var/lib/agentkubeapp`, its own state. Its two secrets come from your vault or `AGENTKUBEAPP_SECRETS_DIR`. See
[Keys and secrets](keys-and-secrets.md). **Deploy** in the console renders the compose file and cloud commands for
you. See [Deploy](deploy.md).

## Activate it

A new runtime is **locked** (everyone read-only) until an Owner activates it.

1. Open the runtime's console and sign in as an Owner of your organization.
2. With no licence yet, the runtime registers a one-time activation code with AgentKube.app and sends you there.
3. Check the **organization**, the **runtime id** and the **key fingerprint**, then confirm.
4. You return to the console. The runtime has its licence and unlocks.

Activation codes expire, and the first runtime to register a code owns it. Activation is rate-limited.

## Licence and check-in

- The licence is bound to your organization and this runtime id. It lists the owners, recovery contacts and a serial.
- It is stored in `.agentkubeapp/licence` in your repository. It is not a secret; it is signed.
- The runtime checks in with requests signed by its private key. AgentKube.app answers with signed replies that carry
  the current licence serial. An older licence is refused.
- A lapsed licence never stops a live agent: conversations, the widget and the Inbox keep working. Creating new agents
  is refused until the licence is valid again.

## Reinstall and recovery

The runtime's identity is the public key in `.agentkubeapp/runtime.json` plus the private key in your vault. Reinstall
with the same repository and the same vault, and it comes back as the **same** runtime, with no new activation. A
wiped data volume only loses caches, sessions and indexes.

## Air-gapped

For isolated networks, AgentKube.app issues an **offline licence** bound to your runtime id. Give it to the runtime in
`AGENTKUBEAPP_LICENSE`. The runtime verifies it offline against AgentKube.app's public key. A connected runtime can also
use an offline licence as a fallback.

## If activation does not work

| What you see | What to do |
|---|---|
| `activation needed: AgentKubeApp has not registered this runtime (<id>)` | An Owner activates it as above. |
| `no control plane configured (AGENTKUBEAPP_CONTROL_URL)` | The runtime has no AgentKube.app address. Use the compose file from **Deploy**, or use an offline licence. |
| `no writable secret store for the new runtime key` | Set `AGENTKUBEAPP_RUNTIME_PRIVATE_KEY` from your vault, or mount a writable folder at `AGENTKUBEAPP_SECRETS_DIR`. |
| `AGENTKUBEAPP_SECRETS_DIR ... is inside the agent folder` | Mount the secrets somewhere else. |
| `license.state` is `expired` or `bad signature` in `/api/health` | The runtime fetches the current licence from AgentKube.app on its own; check outbound HTTPS, sign in again as an Owner, or ask for a new offline licence. |

## Related

- [OpenShift and Kubernetes](openshift-kubernetes.md)
- [Architecture](../concepts/architecture.md)
- [Container types](../concepts/container-types.md)
