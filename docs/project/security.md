# Security

Report security issues privately, never in a public issue. The full policy is [`SECURITY.md`](../../SECURITY.md).

**On this page**

- [Report a vulnerability](#report-a-vulnerability)
- [How AgentKubeApp is built to be safe](#how-agentkubeapp-is-built-to-be-safe)
- [Related](#related)

## Report a vulnerability

- Use GitHub's **Report a vulnerability** (Security › Advisories) on this repository, or
- email **security@agentkube.app**.

Include what you found, how to reproduce it, and the version or commit. Reports are acknowledged within 3 working days.

## How AgentKubeApp is built to be safe

- **Never root.** Every image runs as an unprivileged user and works with arbitrary user ids in group 0.
- **No inbound ports on the gateway.** The gateway only dials out over HTTPS. The one exception is opt-in: the app
  preview router on port 8800, started only when `AGENTKUBEAPP_PREVIEW_LOCAL` is set.
- **A sandbox per conversation.** Tool code runs as a separate user; sealed (with AgentKubeApp's seccomp
  profile), its only network is the gateway's proxy to the tool's listed hosts. See
  [`connector/sandbox.md`](../connector/sandbox.md).
- **Signed policy and licences.** The roles policy and licences are signed by AgentKube.app (Ed25519) and verified on
  load. An enterprise runtime signs its check-ins with its own key.
- **Secrets outside the repository.** Model keys in `.env` or your vault; an enterprise runtime's private key in your vault.
- **Signed CLI requests.** `aka` signs every request with a key pair kept in `~/.agentkubeapp/`, so a copied token alone
  is not enough.
- **Image scans.** Each gateway image tag (`scripts/connector-images.sh`) is scanned with Trivy and given an SBOM; third-party licences are inside the image
  at `/usr/share/doc/agentkubeapp/THIRD-PARTY-NOTICES.md`.

## Related

- [Architecture](../concepts/architecture.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
