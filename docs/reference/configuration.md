# Configuration

Settings files in the agent folder, and environment variables for the `aka` CLI, the gateway and the enterprise runtime.

**On this page**

- [Settings files](#settings-files)
- [runtime.yaml](#runtimeyaml)
- [CLI environment](#cli-environment)
- [Gateway environment](#gateway-environment)
- [Runtime environment](#runtime-environment)
- [Related](#related)

## Settings files

| File | What it sets | Reference |
|---|---|---|
| `providers.yaml` | Models, providers, embeddings, search and email | [`providers.md`](../public/reference/providers.md) |
| `runtime.yaml` | Organization, access, limits, files, features | below |
| `teams.yaml` | Hand-off teams | [`agent-file.md`](../public/reference/agent-file.md#teamsyaml-and-handoff) |
| `knowledge.yaml` | Knowledge sources | [`agent-file.md`](../public/reference/agent-file.md#knowledge) |
| `.mcp.json` | MCP servers, standard format | |
| `.env` | Keys as `KEY=value`, never committed | [Keys and secrets](../guides/keys-and-secrets.md) |

## runtime.yaml

```yaml
org:
  id: northwind
  name: Northwind Health
access:
  allowed_origins: [https://northwind.health, https://*.northwind.health]
  enforce_origins: true
  keys: []                     # API keys: widget, mcp, api, builder or full scope (full: with expires)
orchestration:
  max_workers_at_once: 4
  max_workers_per_conversation: 20
  worker_step_budget: 12
telemetry:
  share_agent_names: false
files:
  keep_days: 0                 # 0 keeps conversation files until the conversation is deleted
memory:
  keep_daily_days: 90          # days of agents/<name>/memory/daily/ digests kept; facts and docs are always kept
  digest_hour: 23              # optional, 0–23 UTC: write the day's digest at this hour; absent: after the day is over
features:
  deploy.rollback: off         # flags may only be turned off
```

The values shown for `orchestration`, `telemetry`, `files` and `memory.keep_daily_days` are the defaults. Digests are written only for agents with `builder.memoryDaily: true` (see the agent file reference, "Memory").

## CLI environment

| Variable | Meaning |
|---|---|
| `AGENTKUBEAPP_HOME` | The CLI's folder (token, key pair, `config.json`), `~/.agentkubeapp` when unset |
| `AGENTKUBEAPP_BASE` | The API base, `https://agentkube.app/console` when unset; `--base <url>` sets it for one command |
| `NO_COLOR` | No colour; `aka config colour off` does the same |

`aka config` shows the local settings; `aka config project <slug>` sets the current project.

## Gateway environment

See [Container types](../concepts/container-types.md#ports-env-and-volumes): `AGENTKUBEAPP_PAIR`, `AGENTKUBEAPP_URL`,
`AGENTKUBEAPP_SANDBOX`, `AGENTKUBEAPP_FILES_KEEP_DAYS`, `AGENTKUBEAPP_NPM_REGISTRY`, `AGENTKUBEAPP_PIP_INDEX`.

## Runtime environment

For the enterprise runtime when self-hosted (not part of this repository). The gateway ignores these.

| Variable | Meaning |
|---|---|
| `PORT` | HTTP port, `4000` by default |
| `AGENTKUBEAPP_FOLDER` | The agent folder |
| `AGENTKUBEAPP_DATA_DIR` | The runtime's own state |
| `AGENTKUBEAPP_SECRETS_DIR` | A mounted folder holding `runtime-private-key` and `session-secret` |
| `AGENTKUBEAPP_RUNTIME_PRIVATE_KEY`, `AGENTKUBEAPP_SESSION_SECRET` | The same two secrets, from your vault |
| `AGENTKUBEAPP_CONTROL_URL` | The AgentKube.app address for sign-in, activation and check-in |
| `AGENTKUBEAPP_PUBLIC_URL` | This runtime's public address, reported at check-in |
| `AGENTKUBEAPP_ENVIRONMENT` | This deployment's environment tag, `local` when unset |
| `AGENTKUBEAPP_AUTH` | `on` or `off`; console sign-in. On by default when a control URL is set |
| `AGENTKUBEAPP_LICENSE` | An offline licence token, for air-gapped installs |
| `AGENTKUBEAPP_LICENSE_REQUIRED` | `1` requires a licence even without a control URL |
| `AGENTKUBEAPP_DEMO` | `1` copies the Northwind example into an empty folder on first start |
| `DATABASE_URL`, `MEMORY_DATABASE_URL` | Postgres for runtime state and for memory; files when unset |

A `.env` in the agent folder never sets the trust settings above: the control URL, `AGENTKUBEAPP_AUTH`, the data and
secrets folders, the two secrets, and `AGENTKUBEAPP_LICENSE_REQUIRED`. They come only from the container's environment
or your vault.

## Related

- [Feature flags](../concepts/feature-flags.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
