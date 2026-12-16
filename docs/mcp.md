# Use AgentKube.app from your AI app (MCP)

AgentKube.app has an MCP server, so an AI app can work in your AgentKube.app account: build agents, check knowledge and decide Inbox items. Claude and Claude Code work today. ChatGPT, Codex and GitHub Copilot are coming soon.

The AI app acts as you, with your role. It never gets more than your role allows, and only what you allowed on the consent screen. Your AI app's own model does the thinking; AgentKube.app stores and runs what you build.

| | |
|---|---|
| Server address | `https://agentkube.app/mcp` |
| Server name | `agentkube` |
| Sign-in | Your AgentKube.app account (or your organization's SSO) in the browser. No key to copy. |
| Install page | [agentkube.app/mcp/install](https://agentkube.app/mcp/install) |

## Before you start: an Owner turns on AI apps

AI apps are off until an Owner of your organization turns them on.

- **Console:** Settings › Models and providers › Connected apps, turn on **AI apps allowed**.
- **CLI:** `aka org apps allowed on`

While off, no one can connect an AI app, and the sign-in shows "Your organization hasn’t allowed AI apps". Turning it off later stops every connected app right away and removes the connections.

## Connect Claude Code

```sh
claude mcp add --transport http agentkube https://agentkube.app/mcp
```

Add `--scope user` to use it in every folder. Then:

1. Start Claude Code and run `/mcp`.
2. Choose **agentkube**, then **Authenticate**.
3. Sign in to AgentKube.app in the browser and choose **Allow**.

## Connect Claude (web and desktop)

1. In Claude: Settings › Connectors › **Add custom connector**.
2. Name **AgentKube.app**, URL `https://agentkube.app/mcp`, then **Connect**.
3. Sign in to AgentKube.app in the browser and choose **Allow**.

On Team and Enterprise plans an admin adds the connector once for everyone.

## Check it works

Ask your AI app: "Which AgentKube.app account am I connected as?"

## What the permissions mean

The consent screen lists what the app asks for. The Owner chooses which of these apps may ask for (Settings › Models and providers › Connected apps › What apps may ask for, or `aka org apps allowed on --scopes <scope>,…`).

| Scope | Label | What it allows |
|---|---|---|
| `account:read` | Who you are | Name, email, role, projects. Always on: apps need it to sign in. |
| `agents:read` | See agents | Agents, conversations and knowledge. |
| `agents:write` | Change agents | Create and change agents, their files and knowledge. |
| `inbox:read` | See Inbox | Items waiting for you and your team, and their files. |
| `inbox:decide` | Inbox decisions | Approve or request changes in the Inbox. |

Saving files and Inbox decisions ask you first. Everything an app does shows in the Audit log, with From set to the app's name.

## Tools

Each tool runs the `aka` command shown, as you.

| Tool | `aka` command | Scope |
|---|---|---|
| `whoami` | `aka whoami` | `account:read` |
| `list_projects` | `aka projects` | `account:read` |
| `list_agents` | `aka agents` | `agents:read` |
| `show_agent` | `aka agent <name> show` | `agents:read` |
| `agent_type_rules` | `aka agent-types` | `agents:read` |
| `get_agent_file` | `aka files show` | `agents:read` |
| `save_agent_file` | `aka steps set` | `agents:write` |
| `save_skill` | `aka files save` | `agents:write` |
| `save_tool` | `aka tools save` | `agents:write` |
| `test_tool` | `aka tools test` | `agents:write` |
| `list_knowledge` | `aka agent knowledge` | `agents:read` |
| `test_knowledge` | `aka agent knowledge test` | `agents:read` |
| `attach_knowledge` | `aka agent knowledge attach` | `agents:write` |
| `list_conversations` | `aka conversations` | `agents:read` |
| `show_conversation` | `aka conversation` | `agents:read` |
| `golive_snippet` | `aka golive` | `agents:read` |
| `list_inbox` | `aka inbox` | `inbox:read` |
| `show_inbox_item` | `aka inbox item` | `inbox:read` |
| `approve_inbox_item` | `aka approve` | `inbox:decide` |
| `request_changes` | `aka changes` | `inbox:decide` |

## Revoke an app

A revoked app stops working in AgentKube.app right away. To use it again, connect from the app and sign in.

- **Console:** Settings › Models and providers › Connected apps › **Revoke**. Owners and Admins also see All connections in the organization.
- **CLI:** `aka org apps` lists your connections; `aka org apps revoke <app>|<id>` revokes one.
- Or remove the connector in the AI app.

## Coming soon

ChatGPT, Codex and GitHub Copilot (VS Code, the Copilot CLI and Microsoft 365 Copilot) are not available yet. The install page shows how they will connect.
