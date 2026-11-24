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
skills/<name>/SKILL.md reusable instructions
tools/<name>/TOOL.md   your tools, served by the business MCP server
knowledge.yaml         knowledge sources; knowledge/ holds folders and uploads
.mcp.json              MCP servers, standard format
providers.yaml         model connections; keys as ${VAR}
teams.yaml             hand-off teams
runtime.yaml           organization id, allowed origins, keys, limits, feature overrides
environments/*.yaml    environments (dev, qa, prod)
.agentkubeapp/         signed runtime identity, licence and policy (below)
```

`examples/northwind/` in this repository is a complete synthetic example.

## The .agentkubeapp folder

Non-secret, verified state that must survive a reinstall:

| File | What it is |
|---|---|
| `runtime.json` | The runtime id and its **public** key |
| `licence` | The licence AgentKube.app signed: organization, owners, recovery contacts, serial |
| `policy/roles.md`, `policy/grants.yaml` | The signed roles policy, and who holds which role in this project |

The files API cannot write there. A hand edit fails verification, or waits as a pending change for an Owner. Runtime
logs and stats are also written under `.agentkubeapp/` but are ignored by git.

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
