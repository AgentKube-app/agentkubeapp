# Configuration

Settings files in the agent folder, the `aka` CLI's local settings, and environment variables for the CLI, its
installer, the SDK, the gateway and the self-hosted runtime.

**On this page**

- [Settings files](#settings-files)
- [runtime.yaml](#runtimeyaml)
- [CLI settings](#cli-settings)
- [CLI environment](#cli-environment)
- [Installer environment](#installer-environment)
- [SDK: fromConfig](#sdk-fromconfig)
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
agent_runtime: agentkubeapp    # or claude (needs an Anthropic key); an agent file's runtime: overrides it
orchestration:
  max_workers_at_once: 4
  max_workers_per_conversation: 20
  worker_step_budget: 12
  # parallel_workers: on       # optional, on or off: whether the builder proposes workers
  # workers_min_jobs: <n>      # optional, at least 1: the fewest independent jobs the builder proposes workers for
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

The values shown for `orchestration`'s three limits, `telemetry`, `files` and `memory.keep_daily_days` are the defaults.
Digests are written only for agents with `builder.memoryDaily: true` (see the agent file reference, "Memory").

`aka engine settings` shows the orchestration settings in force, and `aka engine runtime` the agent runtime;
`aka engine runtime set agentkubeapp|claude` changes `agent_runtime` (Owner or Admin).

## CLI settings

The CLI keeps its settings in one folder, `~/.agentkubeapp/` (or `AGENTKUBEAPP_HOME`), readable only by you: the folder
is mode `0700`, and `config.json` and the private key are `0600`.

| File | What it holds |
|---|---|
| `key` | The CLI's private key, made once on the first `aka signup` or `aka login`. It never leaves your computer; every request is signed with it |
| `config.json` | The server (`base`), the token, the organization and email you are signed in as, the key's path, the current project, the colour setting, and the builder conversation last used per agent |

`aka logout` removes the token, organization and email; the key and the server stay.

| Command | What it does |
|---|---|
| `aka config` | Shows the server, the current project, the colour setting and where they are saved (`--json` for scripts) |
| `aka config project` | Shows the current project |
| `aka config project <slug>` | Sets the project every command acts in; `--project <slug>` overrides it for one command. `aka project <name>` and `aka project new` also switch to that project |
| `aka config colour` | Shows the colour setting |
| `aka config colour auto\|off` | `off`: no colour, as with `NO_COLOR` (`color` is accepted too) |

The server a command uses is, in order: `--base <url>`, then `AGENTKUBEAPP_BASE`, then the one saved at sign-in, then
`https://agentkube.app/console`.

## CLI environment

| Variable | Meaning |
|---|---|
| `AGENTKUBEAPP_HOME` | The CLI's folder (token, key pair, `config.json`), `~/.agentkubeapp` when unset |
| `AGENTKUBEAPP_BASE` | The API base, `https://agentkube.app/console` when unset; `--base <url>` sets it for one command |
| `NO_COLOR` | No colour, no header and no spinner. `aka` on its own then prints `aka help` instead of opening the home |
| `AKA_SSO_CLIENT_SECRET` | The client secret for `aka sso set`, when it is not read from `--client-secret-file` |
| `AGENTKUBEAPP_CALLBACK_PORT` | A fixed port (1024 to 65535) for the sign-in callback of `aka signup` and `aka login`; a random port when unset |
| `AGENTKUBEAPP_CALLBACK_HOST` | Where the sign-in callback listens: `127.0.0.1` (when unset) or `0.0.0.0` (inside a container) |

When `aka` runs from the `agentkubeapp/cli` container image, its `aka` script reads two more: `AKA_IMAGE` picks another
image (`agentkubeapp/cli:0.1.0` unless set), and `AKA_LOGIN_PORT` picks the sign-in port it opens on `127.0.0.1` while
`aka login` or `aka signup` waits (`47100` unless set). `AGENTKUBEAPP_BASE`, when set, is passed into the container.

## Installer environment

For the one-line installer (`curl -fsSL https://agentkube.app/install.sh | sh`):

| Variable | Meaning |
|---|---|
| `AKA_VERSION` | The version or tag to install, such as `0.1.0`; the latest release when unset |
| `NPM_PREFIX` | The folder `aka` is installed into (its `bin` goes on your PATH), `~/.npm-global` when unset; it must be yours and writable |
| `NO_COLOR` | No colour in the installer's output |

npm's own settings apply too, such as `NPM_CONFIG_REGISTRY`. The installer writes npm's output to
`~/.agentkubeapp/install.log`. `scripts/install-cli.sh`, which builds from the source code, reads `NPM_PREFIX` the same
way.

## SDK: fromConfig

On a machine where `aka login` has run, `fromConfig()` from `@agentkubeapp/core` gives an SDK client signed in as the CLI
is. It reads the token, key and organization from the same folder (`~/.agentkubeapp/`, or `AGENTKUBEAPP_HOME`):

```ts
import { fromConfig } from '@agentkubeapp/core';

const aka = fromConfig({ project: 'support-desk' });
```

| Option | Meaning |
|---|---|
| `base` | The API base; else `AGENTKUBEAPP_BASE`, else the one saved at sign-in, else `https://agentkube.app/console` |
| `project` | The project the client acts in. The CLI's current project (`aka config project`) is not read: pass it here |
| `dir` | Another CLI folder, in place of `~/.agentkubeapp/` and `AGENTKUBEAPP_HOME` |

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

- [CLI quickstart](../start/cli-quickstart.md)
- [CLI reference](cli.md)
- [SDK reference](sdk.md)
- [Feature flags](../concepts/feature-flags.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
