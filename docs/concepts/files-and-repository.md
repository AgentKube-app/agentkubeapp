# Files and repository

About 3 minutes to read. Everything an agent is lives as plain files in a repository you own. Other tools can read the
same files: agents are markdown with standard frontmatter, and skills follow the Agent Skills format.

**On this page**

- [The agent folder](#the-agent-folder)
- [The .agentkubeapp folder](#the-agentkubeapp-folder)
- [What never goes in the repository](#what-never-goes-in-the-repository)
- [Editing and history](#editing-and-history)
- [Related](#related)

## The agent folder

```text
AGENTS.md              shared instructions for every agent
agents/<name>.md       one agent
agents/<name>/memory/  its memory, one fact per file
agents/steps/<topic>.md shared steps any agent may use
projects/<slug>/       one project: project.yaml, requirements.md
skills/<name>/SKILL.md reusable instructions
tools/<name>/TOOL.md   your tools, served by the business MCP server
knowledge.yaml         knowledge sources; knowledge/ holds folders and uploads
.mcp.json              MCP servers, standard format; with a gateway, AgentKube.app's MCP address for AI apps
gateways.yaml          your paired gateways: name and tags, by gateway id
providers.yaml         model connections; keys as ${VAR}
teams.yaml             hand-off teams
runtime.yaml           organization id, allowed origins, keys, limits, feature overrides, agent runtime, gateways
environments/*.yaml    environments (dev, qa, prod)
.agentkubeapp/         signed runtime identity, licence and policy (below)
```

`examples/northwind/` in this repository is a complete synthetic example.

### Gateways in the files

AgentKube.app writes a paired gateway into three files: its name in `gateways.yaml`, its machine and version in
`runtime.yaml`, and the MCP address an AI app uses in `.mcp.json` (AgentKube.app itself skips that entry). A project with
its own repository gets the same for the gateways tagged with it, or that its agents used. The files follow when a gateway is
paired, renamed, tagged, updated or disconnected; what you wrote yourself stays, such as a tag you add to a gateway in a
project's repository. There, a name or tag that the organization's `gateways.yaml` also sets follows the organization's. A
gateway's entry goes when it is disconnected or leaves the project. No key or pairing code is ever written.

```yaml
# gateways.yaml
gateways:
  acme.Zk3…:
    name: build-01
    tags: { environment: dev }
# runtime.yaml
gateways:
  acme.Zk3…: { machine: build-01, version: 2.4.0 }
```

### Environment files

`environments/<name>.yaml` describes one environment: its target, region, components, tags and version. On AgentKube.app
(hosted) it is also where an environment is **protected**:

```yaml
# environments/prod.yaml
target: cloudrun
tags: [prod]
protected: true      # gateway updates and pairing codes here: Owner, Admin, Release manager only
```

`protected: true` or `false` sets the environment's Protected switch; left out, an environment named or tagged `prod`,
`production`, `prd` or `live` is protected and any other is not. On hosted, the console shows the switch read-only and
`aka env protect` answers with the file to edit. A self-hosted runtime keeps the switch in its own settings instead
(the console's switch or `aka env protect|unprotect`). See
[Release actions and protected environments](roles-and-access.md#release-actions-and-protected-environments).

## The .agentkubeapp folder

Non-secret, verified state that must survive a reinstall:

| File | What it is |
|---|---|
| `runtime.json` | The runtime id and its **public** key |
| `licence` | The licence AgentKube.app signed: organization, owners, recovery contacts, serial |
| `policy/roles.md`, `policy/grants.yaml` | The signed roles policy, and who holds which role (in the organization repository; in a project repository, its project roles only) |

The files API cannot write there. A hand edit fails verification, or waits as a pending change for an Owner. Runtime
logs and stats are also written under `.agentkubeapp/` but are ignored by git.

## Shared skills, tools and steps in a project's own repository

A project that keeps its own repository gets a **copy** of each organization skill, tool or shared step
(`agents/steps/<topic>.md`) its agents use. The organization's original is never changed from a project.

- **When a copy is made.** When the project connects its own repository (the move copies the organization items its agents
  share with other agents; items only its agents use move, as before), when one of its agents starts using an organization
  item (the agent file is saved from the builder or the API), when someone in the project edits an organization item
  (copy-on-write: the copy and the edit are one commit), or with **Copy into project**. A project kept in the organization
  repository uses the organization's items themselves, as before.
- **Provenance.** Each copy has one small file beside it, written only by AgentKube.app:

  | Copy | Provenance file |
  |---|---|
  | `skills/<s>/` | `skills/<s>/.agentkubeapp/origin.yaml` |
  | `tools/<t>/` | `tools/<t>/.agentkubeapp/origin.yaml` |
  | `agents/steps/<topic>.md` | `agents/steps/.agentkubeapp/<topic>.origin.yaml` |

  ```yaml
  kind: tool                          # skill | tool | step
  from: github:acme-co/org-agents@main  # the organization repository ("organization folder" without Git)
  path: tools/claim-lookup            # the same path in both repositories
  commit: 5e7fa37c…                   # the organization commit the copy started from (null without Git)
  hash: sha256:…                      # the organization's files of the item at that commit
  copied: 2026-11-26T09:28:00.000Z
  ```

  The content hash covers the item's files and never the provenance file. A copy whose files hash to `hash` is **up to
  date**; otherwise it was **edited in this project**. When the organization's current files hash to something else,
  the lists show **Update available**.
- **See changes** compares three ways: the organization's files at the recorded commit (the base), the organization's
  current files and the project's copy. It shows the organization's changes, the project's changes (kept) and the
  conflicts. **Take org update** applies the merge as one commit and moves the provenance to the organization's current
  commit; with conflicts nothing is applied until each one is resolved (the project's lines or the organization's).
  **Keep mine** keeps the project's files and records the organization's current version as seen.
- **Never rewrite the organization repository's history.** The recorded commit is the merge base. If it is missing, See
  changes says so and compares two ways (a side per file). A self-hosted organization folder without Git keeps the copied
  version in the runtime's local state (`.agentkubeapp/shared-bases/`) for the same purpose.
- **Runs keep their version.** A conversation turn pins the agent's tools, skills and shared steps when it starts; an edit
  made meanwhile is used from the next turn.

## What never goes in the repository

- `.env`: model keys and tool secrets. Ignored by git.
- The runtime's private key and session secret: in your key vault or a mounted secret folder, outside the repository
  and outside the data volume. See [Keys and secrets](../guides/keys-and-secrets.md).
- Sessions, caches and indexes: in the data volume. They can be rebuilt.

## Editing and history

- **Repository** (organization) and **Project repository** show the tree, a rendered view and the history.
- Connect GitHub and every change in the console is a commit in your repository.
- You can edit the files anywhere else too, in your editor or through a pull request.

## Related

- [Architecture](architecture.md)
- [Agent file format](../reference/agent-file-format.md)
- [Configuration](../reference/configuration.md)
