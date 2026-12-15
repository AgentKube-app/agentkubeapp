# Deploy

About 5 minutes to read. **Deploy** renders the files and commands to run your agents in an environment. AgentKubeApp
never runs a deploy for you: you run the commands.

**On this page**

- [Environments](#environments)
- [Targets](#targets)
- [Components](#components)
- [Run it locally with Compose](#run-it-locally-with-compose)
- [Production](#production)
- [Related](#related)

> **Note**
> Deploy is for self-hosted runtimes. On hosted plans it is not shown. The runtime image the files name is private and
> not publicly available today; self-hosted runtimes are an Enterprise arrangement. See [Self-hosted and air-gapped](self-hosted.md).

## Environments

Your organization defines its environments, for example `dev`, `qa` and `prod`, each with tags and a target. Each
deployment is stamped with its environment (`AGENTKUBEAPP_ENVIRONMENT`), and each conversation records the environment
it ran in.

## Targets

| Target | Status | What you get |
|---|---|---|
| Docker on this machine | ready | `docker-compose.yml`, then `docker compose up -d` |
| Podman on this machine | ready | the same compose with SELinux labels, then `podman compose up -d` |
| Google Cloud Run | ready | `service.yaml` and `gcloud run deploy` commands |
| Azure App Service | ready | `parameters.json` and `az` commands |
| AWS | coming soon | an App Runner template is a placeholder |

## Components

| Component | What it runs |
|---|---|
| `runtime` | the runtime, reading your agent folder at `/data`, on port 4000 |
| `state` | Postgres for runtime state: sessions, inbox, knowledge index |
| `memory` | Postgres for memory |
| `mcp` | the business MCP server over `tools/` in your agent folder, on port 3999 |
| `demo` | the Northwind demo tools and a demo database |

## Run it locally with Compose

1. Open **Deploy**, pick the components and **Docker on this machine**.
2. Select **Download deploy files**. Put `docker-compose.yml` in a folder with your keys in `.env` and your agent
   folder in `agents-folder/`.
3. Run `docker compose up -d`, then open `http://localhost:4000`.

With the CLI, `aka agent <name> deploy <env>` (one agent) or `aka deploy all <env>` renders the same files and saves
them in `out/deploy-<target>-<env>/`; add `--target` and `--out` to choose. `aka env` lists the environments and
`aka env define <name>` adds one. Nothing is deployed: you run the command it prints.

## Production

- Promote, roll back and deployment history of the runtime are coming soon.
- Production deploys need Owner, Admin, Release manager or Infrastructure. See [Roles and access](../concepts/roles-and-access.md).
- A **gateway** deployed through GitHub is different: **Start deploy** needs Owner, Admin or Release manager on every
  environment (Infrastructure is not enough), and a protected environment limits updates and pairing codes to them too.
  See [Deploy a gateway with GitHub](deploy-gateway-with-github.md) and
  [protected environments](../concepts/roles-and-access.md#release-actions-and-protected-environments).
- **Deploy** › **Environments** › **Protected** (`aka env protect <name>`, `protectEnvironment()`) turns protection on
  for an environment; `prod`, `production`, `prd` and `live` are protected unless set otherwise.
- Kubernetes and OpenShift: see [OpenShift and Kubernetes](openshift-kubernetes.md).

Every placeholder and setting: [`public/reference/deploy.md`](../public/reference/deploy.md).

## Related

- [Self-hosted and air-gapped](self-hosted.md)
- [Container types](../concepts/container-types.md)
