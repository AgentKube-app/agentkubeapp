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
- **No inbound ports on the gateway.** The connector only dials out over HTTPS.
- **A sandbox per conversation.** Tool code runs as a separate user, with network only through the gateway's proxy. See
  [`connector/sandbox.md`](../connector/sandbox.md).
- **Signed policy and licences.** The roles policy and licences are signed by AgentKube.app (Ed25519) and verified on
  load. Check-ins are signed by the runtime's own key.
- **Secrets outside the repository.** Model keys in `.env` or your vault; the runtime's private key in your vault.
- **Image scans.** Each connector tag is scanned with Trivy and ships an SBOM; third-party licences are inside the image
  at `/usr/share/doc/agentkubeapp/THIRD-PARTY-NOTICES.md`.

## Related

- [Architecture](../concepts/architecture.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
