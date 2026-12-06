# Projects and agents

About 3 minutes to read. How an organization, its projects and its agents fit together.

**On this page**

- [Organization](#organization)
- [Projects](#projects)
- [Agents](#agents)
- [Steps, skills, tools and knowledge](#steps-skills-tools-and-knowledge)
- [Conversations and the Inbox](#conversations-and-the-inbox)
- [Related](#related)

## Organization

Your workspace. It holds members and their roles, the **Inbox**, the **Gallery**, the organization **Repository** and
**Settings**.

## Projects

A project groups the agents for one piece of work, for example "Open enrollment 2027". Each project has
**Requirements**, **Conversations**, **Agents**, **Tests**, **Deploy**, **Go live**, **Monitor**, a **Project
repository** and a **Project team**.

An organization can have several projects. Each one is a folder, `projects/<slug>/`, with `project.yaml` (name, type,
agents, environments) and `requirements.md`. The default project is named after the organization and holds every agent
no other project lists. An agent belongs to one project at most.

Start a project with **Gallery** › **New project**, or `aka project new <name>`. A project's type is `requirements`,
`steps`, `workflow`, `prompt` or `task`.

## Agents

An agent is one markdown file, `agents/<name>.md`, with these views in the console:

- **Build**: describe a change in plain words and AgentKubeApp edits the file. Every change is committed.
- **Steps**: the steps, settings, tools, skills, knowledge, channels and schedules, edited directly.
- **Knowledge**: the sources the agent answers from, its memory, and a test question.
- **Try**: a conversation with the agent in Test mode.

From the CLI: `aka agent new <name>` builds one, `aka agent <name> edit` changes it, `aka agent <name> chat` talks to
it, and `aka agent <name> show` shows it.

![Steps](../assets/hosted/agent-steps.png)

## Steps, skills, tools and knowledge

| Piece | What it is | Where it lives |
|---|---|---|
| **Step** | One stage of the conversation: `scripted`, `guided` or `autonomous`, with `capture`, `do`, `if ... -> step N` and `handoff` rows | `# Step N: Name` in the agent file |
| **Guardrail** | A rule for every reply. `Must say:` lines are enforced in code | `# Guardrails` in the agent file |
| **Skill** | Reusable instructions, Agent Skills format | `skills/<name>/SKILL.md` |
| **Tool** | An action the agent can take, served over MCP | `tools/<name>/TOOL.md`, or an MCP server in `.mcp.json` |
| **Knowledge** | Websites, folders and uploads the agent answers from | `knowledge.yaml`, `knowledge/` |
| **Memory** | Durable facts, one per file, proposed and accepted | `agents/<name>/memory/` |

The full format: [Agent file format](../reference/agent-file-format.md).

## Conversations and the Inbox

**Conversations** lists every conversation from every source: members, the public widget, schedules, Try and the test
suite. A `handoff` row pauses the conversation and puts it in the hand-off team's **Inbox**. A person replies as
themselves, then hands back to the agent at a chosen step. Teams are defined in `teams.yaml`. From the CLI:
`aka inbox`, `aka inbox reply <id> <text>`, `aka inbox handback <id> --step <n>`.

The Inbox also holds approvals, for example a workflow step that changes a system, or a tool package held for a security
advisory. Approve one with **Approve** or `aka inbox approve <id>`.

## Related

- [Files and repository](files-and-repository.md)
- [Roles and access](roles-and-access.md)
- [Getting started](../start/getting-started.md)
