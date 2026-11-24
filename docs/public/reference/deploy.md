# Deploy targets

One image, `agentkubeapp/runtime`, runs everywhere. In the console, Deploy has two tabs: **Environments**, one card per environment the organization defined (name, where it runs, key:value tags, runtime version, connected or not, with a detail of containers, what is running, service URLs, tags and the bundle), plus **+ New environment** (name, tags, where it runs, what to deploy → the bundle and commands; Waiting until its runtime connects); and **Deployments**, what each environment's runtime is running from its check-ins. Rollouts by share of conversations, test cases and automatic rollback belong to the one-click executor (Phase 4) and are not shown until they exist. The runtime renders a deploy config for the folder it serves and the UI's Deploy tab of Settings (`#/settings/deploy`; `#/deploy` still works) offers it as downloads, a copyable command, and three steps. Nothing is sent to our cloud; the customer runs the commands in their own account. Pairing to a hosted relay is Phase 3 (plan) and the templates reserve no slot for it yet.

## Targets

| id | Name | Status | Template folder | Files | Command |
| --- | --- | --- | --- | --- | --- |
| `docker` | Docker on this machine | ready | assembled in code (`composeFor`) | `docker-compose.yml` | `docker compose up -d` |
| `podman` | Podman on this machine | ready | the same compose with `host.containers.internal`, `:Z` bind-mount labels for SELinux, `podman compose` | `docker-compose.yml` | `podman compose up -d` |
| `cloudrun` | Google Cloud Run | ready | `deploy/cloudrun/` | `service.yaml` | `gcloud run deploy agentkube --image … --port … --set-env-vars …` |
| `appservice` | Azure App Service for Containers | ready | `deploy/appservice/` | `parameters.json` | `az group create`, `az appservice plan create --is-linux`, `az webapp create --deployment-container-image-name …`, `az webapp config appsettings set …` |
| `aws` | AWS, service to be decided | placeholder | `deploy/apprunner/` | `apprunner.yaml` | `aws ecr create-repository`, `docker push`, `aws apprunner create-service --cli-input-yaml file://apprunner.yaml` |

The AWS entry is a placeholder per plan App Runner is the closest equivalent to Cloud Run; ECS Fargate stays the alternative if more control is wanted. `apprunner` is accepted as an alias of `aws` on the route.

Templates live in `packages/gateway/deploy/<folder>/` and ship inside the image (the Dockerfile copies the folder beside `dist/`). Each folder holds:

- the config file(s) offered as downloads (everything that is not `commands.txt` or `steps.json`),
- `commands.txt`: one shell command per line; blank lines and `#` comments are dropped,
- `steps.json`: a JSON array of exactly three plain-language steps.

`deploy/latest.json` holds `{ version }`, the newest published runtime version; Settings compares it with `/api/version`.

## Components

A deploy is a set of components, each its own container:

| id | Container(s) | Env |
| --- | --- | --- |
| `runtime` | the runtime reading the agent folder at /data | `AGENTKUBEAPP_FOLDER`, provider keys and `AGENTKUBEAPP_LICENSE` (the licence token; see "Licence and network"), `AGENTKUBEAPP_DEMO=1` when `demo` is selected (copies the example into an empty folder) |
| `state` | Postgres for runtime state (sessions, inbox, knowledge index, stats); implies `runtime` | `DATABASE_URL` |
| `memory` | Postgres database `agentkube_memory` for memory; implies `runtime` | `MEMORY_DATABASE_URL` |
| `mcp` | the business MCP server over `tools/` in the agent folder (`AGENTKUBEAPP_ROLE=mcp`) | provider/tool secrets |
| `demo` | the demo MCP (`AGENTKUBEAPP_ROLE=mcp`, `AGENTKUBEAPP_MCP=demo`) and a demo Postgres seeded with Northwind | `DEMO_DATABASE_URL` |

`GET /api/deploy/{target}?components=runtime,state,memory,mcp,demo&image=&port=&mcpPort=&demoMcpPort=&databaseUrl=&memoryDatabaseUrl=&demoDatabaseUrl=&environment=` (`environment`: the tag stamped as `AGENTKUBEAPP_ENVIRONMENT`; docker defaults to `local`, cloud targets to `prod`; the Deploy page offers the organization's tags and adds new ones); `GET /api/deploy/components` lists them with names and notes. The response carries `components`.

Docker assembles one compose in code (`composeFor` in `deploy.ts`): the selected services, one Postgres server with the state and memory databases (`deploy-init/create-databases.sh` creates the second), a separate demo Postgres. Cloud targets take per-component template files: `<component>.commands.txt`, `<component>.steps.json` and config files `<component>.<name>` (runtime files publish without the prefix, others as `<component>-<name>`), concatenated in component order. A line starting with `{{if:<component>}} ` is kept only when that component is selected.

The app does not execute deploys; it renders the bundle and the customer runs the commands.

## Placeholders

| Placeholder | Renders as | Source |
| --- | --- | --- |
| `{{image}}` | image tag | `?image=` on the route, default `agentkubeapp/runtime:dev` |
| `{{port}}` | container port | `?port=` on the route, default `4000` |
| `{{databaseUrl}}` | Postgres connection string | `?databaseUrl=`, default `postgres://agentkube:agentkube@db:5432/agentkube` (the compose sidecar) |
| `{{demo}}` | `1` or `0` | `1` when the `demo` component is selected |
| `{{mcpPort}}` / `{{demoMcpPort}}` | ports of the business and demo MCP services | `?mcpPort=` (3999), `?demoMcpPort=` (3998) |
| `{{memoryDatabaseUrl}}` / `{{demoDatabaseUrl}}` | the memory and demo connection strings | `?memoryDatabaseUrl=`, `?demoDatabaseUrl=`, compose defaults |
| `{{if:<component>}} …` | the rest of the line, or nothing | kept only when that component is selected |
| `{{envKeys}}` | `KEY1,KEY2` | every `${VAR}` referenced in the folder's `providers.yaml`, first-seen order |
| `{{envKeys:assign}}` | `KEY1=$KEY1,KEY2=$KEY2` | for `--set-env-vars` lists; the shell fills the values from the customer's environment |
| `{{envKeys:assign-space}}` | `KEY1="$KEY1" KEY2="$KEY2"` | for `az webapp config appsettings set --settings` |
| `{{envKeys:yaml}}` | `- name: KEY\n  value: ""` per key | Knative `env:` list; takes the indentation of its own line |
| `{{envKeys:json}}` | `{ "name": "KEY", "value": "" }` per key, comma-joined | ARM parameters `appSettings` |
| `{{envKeys:map}}` | `KEY: ""` per key | App Runner `RuntimeEnvironmentVariables` |

A block placeholder (`yaml`, `json`, `map`) alone on its line is removed when the folder references no keys, and a trailing comma left before a closing `]` is cleaned, so the JSON stays valid. Rendering is `render(target, { image, port, envKeys, databaseUrl })` in `packages/gateway/src/deploy.ts`; the test suite asserts that no `{{` survives in any target.

## Licence and network

Without a valid licence, creating agents is refused with 402; agents already in the folder keep running. The normal path needs no token handling: the owner opens Settings › Runtime and clicks **Connect to AgentKubeApp**, signs in on our control plane, and the runtime receives its licence and renews it daily. `AGENTKUBEAPP_LICENSE` is the bootstrap for air-gapped installs; AgentKubeApp issues development licences for local testing. The runtime verifies offline against the production public key baked into the image (`AGENTKUBEAPP_PUBLIC_KEY` overrides it; `AGENTKUBEAPP_PUBLIC_KEY=dev`, which the local compose sets, accepts development tokens).

**Console sign-in is on whenever the runtime is connected to the control plane** (docs/public/reference/runtime-api.md "Console sign-in"): the console and the file API need a session (a member of your organization, signed in through AgentKubeApp) or an api-scope key; the widget and hosted page stay public and are protected by the API keys and domain restrictions under Settings. A runtime without a control plane (a bare checkout) has an open console, so keep that on a private network or behind your own auth. The runtime needs outbound HTTPS to the control plane and to your model provider; nothing else leaves it.

## Prerequisites per target

- **Docker**: Docker Desktop or Engine with Compose v2. The compose file mounts `./agents-folder` as `/data` and starts `postgres:16-alpine` beside the runtime. Keys go in `.env` next to the file (`.env.example` lists the ones `examples/northwind/providers.yaml` references). Runs on one machine; the widget needs a public address before Go live.
- **Cloud Run**: a project with the Cloud Run and Artifact Registry APIs enabled, `gcloud` logged in, the image pushed to Artifact Registry, and a Cloud SQL for PostgreSQL instance (or any reachable Postgres) in `DATABASE_URL`. Cloud Run has no durable disk, so sessions and memory must live in Postgres; the command pins one warm instance so the folder watcher and MCP servers stay up. Mount a Cloud Storage bucket at `/data` to persist edits to the agent folder.
- **App Service**: `az` logged in, a Linux App Service plan (B1 or better), the image in Azure Container Registry or a public registry, and an Azure Database for PostgreSQL Flexible Server in `DATABASE_URL`. `/home` is persistent on App Service, so `AGENTKUBEAPP_FOLDER=/home/data` survives restarts. `WEBSITES_PORT` must match the container port.
- **AWS App Runner (placeholder)**: `aws` CLI with an ECR access role for App Runner, the image pushed to ECR, and an RDS for PostgreSQL instance in `DATABASE_URL`. Fill the account id and provider key values in `apprunner.yaml` before `create-service`.

## Version and update check

`GET /api/version` returns `{ version, build, node, mode, folder }`: the runtime package version, the image build time (`AGENTKUBEAPP_BUILD`, set by the Dockerfile `ARG`/`ENV` pair and passed from `docker-compose.yml`; a `dist/build-stamp` written at image build is the fallback; `null` in a dev checkout), the Node version, `postgres` or `files` depending on `DATABASE_URL`, and the folder basename. Settings shows these on the Runtime card with the last check-in time, and "Update available · x.y.z" when `/api/deploy/latest` is newer. `GET /api/health` carries `workspace`, the first H1 of `AGENTS.md` (else the folder basename), which the sidebar and the Deploy page's "Connected · Northwind Health v0.1.0 · just now" line use instead of the mount point name.
