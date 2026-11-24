# Keys and secrets

About 3 minutes to read. Three kinds of secrets, and where each one stays.

**On this page**

- [Model keys](#model-keys)
- [Tool secrets](#tool-secrets)
- [Runtime secrets (self-hosted)](#runtime-secrets-self-hosted)
- [API keys for the widget and MCP](#api-keys-for-the-widget-and-mcp)
- [Rules](#rules)
- [Related](#related)

## Model keys

You bring your own model keys.

1. Open **Settings** › **Models and providers**.
2. On a provider's card, select **Add key** (or **Replace key**) and paste the key.

On a runtime with an agent folder, the key is written to `.env` beside your files and `providers.yaml` refers to it as
`${VAR}`:

```yaml
# providers.yaml
default: gemini/gemini-3.8-flash
providers:
  gemini:
    protocol: gemini
    base_url: https://generativelanguage.googleapis.com/v1beta
    api_key: ${GEMINI_API_KEY}
```

See [`public/reference/providers.md`](../public/reference/providers.md) for every provider.

## Tool secrets

Tool files name the secrets they need as `${VAR}`. Put the values in `.env` (never committed) or in your key vault.
The gateway reads them at run time. Tool code runs as a separate user and cannot read the connector's own keys or
`/data/.env`.

## Runtime secrets (self-hosted)

A self-hosted runtime has two secrets of its own:

| Secret | Environment variable | File in `AGENTKUBEAPP_SECRETS_DIR` |
|---|---|---|
| The runtime's private key | `AGENTKUBEAPP_RUNTIME_PRIVATE_KEY` | `runtime-private-key` |
| The console session secret | `AGENTKUBEAPP_SESSION_SECRET` | `session-secret` |

The runtime reads them from the container's environment (set by you or your vault's secret driver), then from a mounted
folder named by `AGENTKUBEAPP_SECRETS_DIR`. The folder must be outside the agent folder and outside the data volume:
the runtime refuses to start otherwise. On a first local install, a writable folder there receives a new key.

A `.env` in the agent folder never sets these. Keep them in Azure Key Vault, AWS Secrets Manager, Google Secret Manager
or your own secret store.

## API keys for the widget and MCP

**Settings** › **API keys** creates keys with a scope:

- `widget`: the snippet carries it with `data-key`. It is public by design; **Domain restrictions** is what stops other
  sites.
- `mcp`: protects your business MCP server (`Authorization: Bearer <key>`).
- `api`: for scripts calling the gateway API.

## Rules

- Never commit `.env`, `*.key` or `*.pem`. This repository's `.gitignore` already ignores them.
- The private key and the session secret never live in the repository or the data volume.
- AgentKubeApp shows costs from your keys and never displays a stored key again.

## Related

- [Self-hosted and air-gapped](self-hosted.md)
- [Files and repository](../concepts/files-and-repository.md)
