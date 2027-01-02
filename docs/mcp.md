# Use AgentKube.app from your AI app (MCP)

AgentKube.app has an MCP server, so an AI app can work in your AgentKube.app account: build agents, check knowledge and decide Inbox items. It works with Claude, Claude Code, Codex, ChatGPT, GitHub Copilot and Microsoft Copilot Studio.

The AI app acts as you, with your role. It never gets more than your role allows, and only what you allowed on the consent screen. Your AI app's own model does the thinking; AgentKube.app stores and runs what you build.

| | |
|---|---|
| Server address | `https://agentkube.app/mcp` |
| Server name | `agentkube.app` (`agentkube` in Codex and GitHub Copilot) |
| Sign-in | Your AgentKube.app account (or your organization's SSO) in the browser. No key to copy. |
| Install page | [agentkube.app/mcp/install](https://agentkube.app/mcp/install) |

## New here? Sign up for AI apps first

To use AgentKube.app only from an AI app, sign up **before** you connect the app:

1. Open [agentkube.app/signup/developer?for=ai-apps](https://agentkube.app/signup/developer?for=ai-apps) and create your account. It is a developer account: there is no approval to wait for, and AI apps are already on.
2. The setup page opens. It has four parts:
   1. **Your organization:** its name. You can change it.
   2. **GitHub:** create a new repository, then **Link it**. At GitHub, choose **Only select repositories** and pick only the new one. Your agents are saved there.
   3. **Your gateway:** your agents' tools run on it, on your computer (Mac or Linux). Open a terminal, run `curl -fsSL https://agentkube.app/setup/install.sh | sh`, and paste the key from the page when it asks. The key is valid for 15 minutes and works once; the page gives you a new one. The gateway needs Docker: if you don't have it, the script asks before it installs it. If the page asks you to verify your email, do that first.
   4. **Your AI app:** connect it with the steps on the page, or with the ones below.
3. Come back to the page at [agentkube.app/setup](https://agentkube.app/setup) at any time.

The console, the `aka` command line and the SDK are off for this account. To have them turned on, write to hello@agentkube.app.

You can also start in your AI app: connect it, and create your account in the sign-in window it opens. You get the same account and the same setup page, and its last step is to allow the app. That works for 30 minutes after you started; later, connect the app again. The page opens at the first step that is not done yet.

You can leave the gateway for later: choose **Do this later** on the setup page. You can still connect your AI app and build agents, but the tools that run on the gateway, like MCP servers and reading web pages, won't work until you set it up at [agentkube.app/setup](https://agentkube.app/setup).

## Before you start: an Owner turns on AI apps

In every other account, AI apps are off until an Owner of the organization turns them on.

- **Console:** Settings › Models and providers › Connected apps, turn on **AI apps allowed**.
- **CLI:** `aka org apps allowed on`

While off, no one can connect an AI app, and the sign-in shows "Your organization hasn’t allowed AI apps". Turning it off later stops every connected app right away and removes the connections.

## Connect Claude Code

```sh
claude mcp add --transport http agentkube.app https://agentkube.app/mcp
```

Add `--scope user` to use it in every folder. To share it with everyone working in a folder, put it in the folder's `.mcp.json` instead:

```json
{ "mcpServers": { "agentkube.app": { "type": "http", "url": "https://agentkube.app/mcp" } } }
```

Then:

1. Start Claude Code and run `/mcp`.
2. Choose **agentkube.app**, then **Authenticate**.
3. Sign in to AgentKube.app in the browser and choose **Allow**.

## Connect Claude (web and desktop)

1. In Claude: Customize › Connectors › **Add custom connector**.
2. Name **AgentKube.app**, URL `https://agentkube.app/mcp`, then **Connect**.
3. Sign in to AgentKube.app in the browser and choose **Allow**.

On Team and Enterprise plans an admin adds the connector once for everyone.

## Connect Codex

```sh
codex mcp add agentkube --url https://agentkube.app/mcp
codex mcp login agentkube
```

1. The second command opens the browser: sign in to AgentKube.app and choose **Allow**.
2. The Codex IDE extension and the ChatGPT desktop app use the same setup. Or add it to `~/.codex/config.toml`:

```toml
[mcp_servers.agentkube]
url = "https://agentkube.app/mcp"
```

If your admin keeps an MCP allow-list in Codex's managed configuration, it must allow the name `agentkube` with the URL `https://agentkube.app/mcp`.

## Connect ChatGPT (Business, Enterprise and Edu)

1. An admin opens `chatgpt.com/plugins` on the web and chooses **+** › **Add custom MCP server**.
2. Name **AgentKube.app**, URL `https://agentkube.app/mcp`, authentication **OAuth**.
3. Accept the warning, choose **Create as a plugin**, then publish it to the workspace.
4. Each member signs in with their AgentKube.app account.

Web only. On Enterprise, **Create plugins with MCPs** is off until an admin turns it on. Other plans: check your plan.

## Connect GitHub Copilot (VS Code, Visual Studio, JetBrains)

[Install in VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522agentkube%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fagentkube.app%252Fmcp%2522%257D)

Or add it to `.vscode/mcp.json` (VS Code), `%USERPROFILE%\.mcp.json` (Visual Studio) or Copilot Chat › Add MCP Tools (JetBrains, Eclipse, Xcode):

```json
{ "servers": { "agentkube": { "type": "http", "url": "https://agentkube.app/mcp" } } }
```

Then start **agentkube** and sign in to AgentKube.app when asked.

On Copilot Business and Enterprise, the **MCP servers in Copilot** policy is off by default: an admin turns it on and allows `https://agentkube.app/mcp`.

## Connect GitHub Copilot CLI

```sh
copilot mcp add --transport http agentkube https://agentkube.app/mcp
```

Follow the sign-in steps the CLI shows. VS Code, the Copilot CLI and the Copilot app share one setup.

## Connect Microsoft Copilot Studio

1. In your agent: Tools › Add a tool › New tool › **Model Context Protocol**.
2. Name **AgentKube.app**, URL `https://agentkube.app/mcp`.
3. Authentication **OAuth 2.0**, then **Dynamic discovery**.
4. Each person signs in with their AgentKube.app account.

Your tenant's Power Platform data policies apply.

## Apps with a tool limit

Some apps take only so many tools at a time (VS Code takes 128). Pick the AgentKube.app tools you need in the app's tool picker.

## Check it works

Ask your AI app: "Which AgentKube.app account am I connected as?"

## What the permissions mean

The consent screen lists what the app asks for. The Owner chooses which of these apps may ask for (Settings › Models and providers › Connected apps › What apps may ask for, or `aka org apps allowed on --scopes <scope>,…`).

| Scope | Label | What it allows | On until an Owner changes the list |
|---|---|---|---|
| `account:read` | Who you are | Name, email, role, projects. Always on: apps need it to sign in. | Yes (always) |
| `agents:read` | See agents | Agents, conversations and knowledge. | Yes |
| `agents:write` | Change agents | Create and change agents, their files and knowledge. | Yes |
| `agents:run` | Run your agents (uses model credits) | Start conversations with your agents and run their tests. Uses model credits. | No |
| `inbox:read` | See Inbox | Items waiting for you and your team, and their files. | Yes |
| `inbox:decide` | Work your Inbox | Approve, request changes, pick up, reply, hand back and close Inbox items. | Yes |
| `monitor:read` | Monitor your workspace | Health, usage, audit log, gateways, environments and webhook deliveries. | Yes |
| `gateways:write` | Manage your gateways | Gateway sandbox, where tools run, gateways.yaml and installed packages. | No |
| `members:write` | Manage members and groups | Invite people, change their roles, and manage groups. Each change waits for approval in the Inbox. | No |
| `org:settings:read` | See organization settings | Providers, members, groups, roles, policy, single sign-on, teams and webhooks. | No |

An organization whose Owner already chose a list keeps it: new scopes stay off there until an Owner ticks them. An app never approves a conversation's step (Run / Skip): that stays with you in AgentKube.app.

Saving files and Inbox decisions ask you first. For the changes the Audit log records, From shows the app's name.

## Tools

Each tool runs the `aka` command shown, as you.

| Tool | `aka` command | Scope |
|---|---|---|
| <a id="whoami"></a>`whoami` | `aka whoami` | `account:read` |
| <a id="list_projects"></a>`list_projects` | `aka projects` | `account:read` |
| <a id="list_agents"></a>`list_agents` | `aka agents` | `agents:read` |
| <a id="show_agent"></a>`show_agent` | `aka agent <name> show` | `agents:read` |
| <a id="agent_type_rules"></a>`agent_type_rules` | `aka agent-types` | `agents:read` |
| <a id="get_agent_file"></a>`get_agent_file` | `aka files show` | `agents:read` |
| <a id="save_agent_file"></a>`save_agent_file` | `aka steps set` | `agents:write` |
| <a id="save_skill"></a>`save_skill` | `aka files save` | `agents:write` |
| <a id="save_tool"></a>`save_tool` | `aka tools save` | `agents:write` |
| <a id="test_tool"></a>`test_tool` | `aka tools test` | `agents:write` |
| <a id="list_knowledge"></a>`list_knowledge` | `aka agent knowledge` | `agents:read` |
| <a id="test_knowledge"></a>`test_knowledge` | `aka agent knowledge test` | `agents:read` |
| <a id="attach_knowledge"></a>`attach_knowledge` | `aka agent knowledge attach` | `agents:write` |
| <a id="list_conversations"></a>`list_conversations` | `aka conversations` (one project's chats; without `project`, the default project's) | `agents:read` |
| <a id="show_conversation"></a>`show_conversation` | `aka conversation` | `agents:read` |
| <a id="golive_snippet"></a>`golive_snippet` | `aka golive` | `agents:read` |
| <a id="list_inbox"></a>`list_inbox` | `aka inbox` | `inbox:read` |
| <a id="show_inbox_item"></a>`show_inbox_item` | `aka inbox item` | `inbox:read` |
| <a id="approve_inbox_item"></a>`approve_inbox_item` | `aka approve` | `inbox:decide` |
| <a id="request_changes"></a>`request_changes` | `aka changes` | `inbox:decide` |
| <a id="agent_steps"></a>`agent_steps` | `aka agent <name> steps` | `agents:read` |
| <a id="check_agent"></a>`check_agent` | `aka agent <name> check` | `agents:read` |
| <a id="agent_packages"></a>`agent_packages` | `aka agent <name> packages` | `agents:read` |
| <a id="list_schedules"></a>`list_schedules` | `aka agent <name> schedules` | `agents:read` |
| <a id="pause_schedule"></a>`pause_schedule` | `aka agent <name> schedules pause` | `agents:write` |
| <a id="resume_schedule"></a>`resume_schedule` | `aka agent <name> schedules resume` | `agents:write` |
| <a id="list_agent_memory"></a>`list_agent_memory` | `aka agent <name> memory` | `agents:read` |
| <a id="decide_agent_memory"></a>`decide_agent_memory` | `aka agent <name> memory accept\|dismiss <id>` | `agents:write` |
| <a id="list_all_memory"></a>`list_all_memory` | `aka memory` | `agents:read` |
| <a id="decide_all_memory"></a>`decide_all_memory` | `aka memory accept\|dismiss --all` | `agents:write` |
| <a id="list_copies"></a>`list_copies` | `aka copies` | `agents:read` |
| <a id="copy_changes"></a>`copy_changes` | `aka copies changes` | `agents:read` |
| <a id="copy_into_project"></a>`copy_into_project` | `aka copies copy` | `agents:write` |
| <a id="take_org_update"></a>`take_org_update` | `aka copies take` | `agents:write` |
| <a id="keep_my_copy"></a>`keep_my_copy` | `aka copies keep` | `agents:write` |
| <a id="show_project"></a>`show_project` | `aka project <name> --json` (does not switch your project) | `account:read` |
| <a id="new_project"></a>`new_project` | `aka project new <name>` (does not switch your project) | `agents:write` |
| <a id="project_repo"></a>`project_repo` | `aka project <name> repo` | `agents:read` |
| <a id="project_requirements"></a>`project_requirements` | `aka project <name> requirements` | `agents:read` |
| <a id="update_requirements"></a>`update_requirements` | `aka project <name> requirements update <text>` | `agents:write` |
| <a id="status"></a>`status` | `aka status --json` | `monitor:read` |
| <a id="run_agent"></a>`run_agent` | `aka agent <name> run "…"` (an approval waits in the Inbox) | `agents:run` |
| <a id="list_tests"></a>`list_tests` | `aka tests` | `agents:read` |
| <a id="show_test"></a>`show_test` | `aka tests <case> [<run>]` | `agents:read` |
| <a id="rerun_test"></a>`rerun_test` | `aka agent <name> test [<case>]` | `agents:run` |
| <a id="list_conversation_files"></a>`list_conversation_files` | `aka conversation <id> files` | `agents:read` |
| <a id="save_conversation_file"></a>`save_conversation_file` | `aka conversation <id> files save <name>` | `agents:write` |
| <a id="list_environments"></a>`list_environments` | `aka env [<name>]` | `agents:read` |
| <a id="list_knowledge_sources"></a>`list_knowledge_sources` | `aka knowledge` | `agents:read` |
| <a id="detach_knowledge"></a>`detach_knowledge` | `aka agent knowledge detach` | `agents:write` |
| <a id="test_org_knowledge"></a>`test_org_knowledge` | `aka knowledge test` | `agents:read` |
| <a id="add_knowledge_source"></a>`add_knowledge_source` | `aka knowledge add-source` (a website) | `agents:write` |
| <a id="refresh_knowledge_source"></a>`refresh_knowledge_source` | `aka knowledge refresh <source>` | `agents:write` |
| <a id="refresh_all_knowledge"></a>`refresh_all_knowledge` | `aka knowledge refresh --all` | `agents:write` |
| <a id="set_knowledge_refresh"></a>`set_knowledge_refresh` | `aka knowledge refresh-schedule` | `agents:write` |
| <a id="check_knowledge"></a>`check_knowledge` | `aka knowledge check` | `agents:write` |
| <a id="list_tools"></a>`list_tools` | `aka tools` | `agents:read` |
| <a id="import_official_tool"></a>`import_official_tool` | `aka tools import` | `agents:write` |
| <a id="list_skills"></a>`list_skills` | `aka skills` | `agents:read` |
| <a id="list_skill_sources"></a>`list_skill_sources` | `aka skills sources` | `agents:read` |
| <a id="browse_skills"></a>`browse_skills` | `aka skills browse` | `agents:read` |
| <a id="add_skill"></a>`add_skill` | `aka skills add` | `agents:write` |
| <a id="list_files"></a>`list_files` | `aka files` | `agents:read` |
| <a id="file_history"></a>`file_history` | `aka files history` | `agents:read` |
| <a id="list_mcp_servers"></a>`list_mcp_servers` | `aka mcp` | `agents:read` |
| <a id="reconnect_mcp"></a>`reconnect_mcp` | `aka mcp reconnect` | `agents:write` |
| <a id="list_models"></a>`list_models` | `aka models` | `org:settings:read` |
| <a id="model_provider_registry"></a>`model_provider_registry` | `aka models registry` | `org:settings:read` |
| <a id="test_model"></a>`test_model` | `aka models test` | `agents:run` |
| <a id="list_gallery"></a>`list_gallery` | `aka gallery` | `agents:read` |
| <a id="preview_gallery_template"></a>`preview_gallery_template` | `aka gallery <template>` | `agents:read` |
| <a id="create_from_gallery"></a>`create_from_gallery` | `aka gallery create` (verified templates only) | `agents:write` |
| <a id="list_gallery_submissions"></a>`list_gallery_submissions` | `aka gallery submissions` | `org:settings:read` |
| <a id="review_gallery_submission"></a>`review_gallery_submission` | `aka gallery review` | `org:settings:read` |
| <a id="list_features"></a>`list_features` | `aka features` | `account:read` |
| <a id="engine_settings"></a>`engine_settings` | `aka engine settings` | `monitor:read` |
| <a id="engine_runtime"></a>`engine_runtime` | `aka engine runtime` | `monitor:read` |
| <a id="list_inbox_files"></a>`list_inbox_files` | `aka inbox files <id>` | `inbox:read` |
| <a id="pick_inbox_item"></a>`pick_inbox_item` | `aka inbox pick <id>` | `inbox:decide` |
| <a id="reply_inbox_item"></a>`reply_inbox_item` | `aka inbox reply <id> <text>` | `inbox:decide` |
| <a id="hand_back_inbox_item"></a>`hand_back_inbox_item` | `aka inbox handback <id> [note] \| --step <n>` | `inbox:decide` |
| <a id="close_inbox_item"></a>`close_inbox_item` | `aka inbox close <id>` | `inbox:decide` |
| <a id="show_org"></a>`show_org` | `aka org` | `org:settings:read` |
| <a id="list_connected_apps"></a>`list_connected_apps` | `aka org apps` | `account:read` |
| <a id="list_all_connected_apps"></a>`list_all_connected_apps` | `aka org apps --all` | `org:settings:read` |
| <a id="show_ai_apps_allowed"></a>`show_ai_apps_allowed` | `aka org apps allowed` | `org:settings:read` |
| <a id="list_members"></a>`list_members` | `aka members` | `org:settings:read` |
| <a id="list_groups"></a>`list_groups` | `aka groups` | `org:settings:read` |
| <a id="roles_table"></a>`roles_table` | `aka roles` | `org:settings:read` |
| <a id="show_project_team"></a>`show_project_team` | `aka project <name> team` | `org:settings:read` |
| <a id="show_policy"></a>`show_policy` | `aka policy` | `org:settings:read` |
| <a id="list_pending_policy_changes"></a>`list_pending_policy_changes` | `aka policy pending` | `org:settings:read` |
| <a id="list_scheduled_policy_changes"></a>`list_scheduled_policy_changes` | `aka policy scheduled` | `org:settings:read` |
| <a id="show_recovery_contacts"></a>`show_recovery_contacts` | `aka policy recovery-contacts` | `org:settings:read` |
| <a id="list_teams"></a>`list_teams` | `aka teams` | `org:settings:read` |
| <a id="list_team_members"></a>`list_team_members` | `aka teams members <id>` | `org:settings:read` |
| <a id="show_teams_bot"></a>`show_teams_bot` | `aka teams bot show` | `org:settings:read` |
| <a id="show_sso"></a>`show_sso` | `aka sso` | `org:settings:read` |
| <a id="list_sso_groups"></a>`list_sso_groups` | `aka sso groups` | `org:settings:read` |
| <a id="search_sso_groups"></a>`search_sso_groups` | `aka sso groups search <name>` | `org:settings:read` |
| <a id="list_sso_trusted_apps"></a>`list_sso_trusted_apps` | `aka sso trusted-apps` | `org:settings:read` |
| <a id="list_api_keys"></a>`list_api_keys` | `aka keys` | `org:settings:read` |
| <a id="list_allowed_origins"></a>`list_allowed_origins` | `aka keys origins` | `org:settings:read` |
| <a id="show_builder_embed"></a>`show_builder_embed` | `aka keys embed` | `org:settings:read` |
| <a id="builder_embed_snippet"></a>`builder_embed_snippet` | `aka keys embed snippet` | `org:settings:read` |
| <a id="list_webhooks"></a>`list_webhooks` | `aka webhooks` | `org:settings:read` |
| <a id="list_cloud_accounts"></a>`list_cloud_accounts` | `aka cloud-accounts` | `org:settings:read` |
| <a id="list_alm_providers"></a>`list_alm_providers` | `aka alm` | `org:settings:read` |
| <a id="github_status"></a>`github_status` | `aka github status` | `account:read` |
| <a id="github_member_status"></a>`github_member_status` | `aka github status --member <email>` | `org:settings:read` |
| <a id="monitor"></a>`monitor` | `aka monitor` | `monitor:read` |
| <a id="monitor_org"></a>`monitor_org` | `aka monitor --org` | `monitor:read` |
| <a id="monitor_environments"></a>`monitor_environments` | `aka monitor --by-environment` | `monitor:read` |
| <a id="monitor_stats"></a>`monitor_stats` | `aka monitor --stats` | `monitor:read` |
| <a id="audit_log"></a>`audit_log` | `aka audit` | `monitor:read` |
| <a id="list_webhook_deliveries"></a>`list_webhook_deliveries` | `aka webhooks deliveries` | `monitor:read` |
| <a id="show_webhook_delivery"></a>`show_webhook_delivery` | `aka webhooks delivery <id>` | `monitor:read` |
| <a id="gateway_status"></a>`gateway_status` | `aka gateway status` (the server's answer only) | `monitor:read` |
| <a id="gateway_secrets"></a>`gateway_secrets` | `aka gateway secrets` (names, set or missing) | `monitor:read` |
| <a id="gateway_packages"></a>`gateway_packages` | `aka gateway packages` | `monitor:read` |
| <a id="gateway_sbom"></a>`gateway_sbom` | `aka gateway packages --sbom` | `monitor:read` |
| <a id="remove_gateway_package"></a>`remove_gateway_package` | `aka gateway packages remove <id>` | `gateways:write` |
| <a id="remove_agent_packages"></a>`remove_agent_packages` | `aka agent <name> packages remove <tool>` | `gateways:write` |
| <a id="gateway_sandbox"></a>`gateway_sandbox` | `aka gateway sandbox` | `monitor:read` |
| <a id="set_gateway_sandbox"></a>`set_gateway_sandbox` | `aka gateway sandbox set <setting>=<value> …` | `gateways:write` |
| <a id="gateway_tags"></a>`gateway_tags` | `aka gateway tag` | `monitor:read` |
| <a id="set_gateway_tags"></a>`set_gateway_tags` | `aka gateway tag <id\|name> key=value … [--remove <key>]` | `gateways:write` |
| <a id="list_gateway_deploys"></a>`list_gateway_deploys` | `aka gateway deploys <gateway>` | `monitor:read` |
| <a id="show_gateway_deploy"></a>`show_gateway_deploy` | `aka gateway deploys <gateway> <deploy>` | `monitor:read` |
| <a id="tool_runs_on"></a>`tool_runs_on` | `aka tools runs-on` | `agents:read` |
| <a id="set_tool_runs_on"></a>`set_tool_runs_on` | `aka tools runs-on <tool> agentkubeapp\|my-server` | `gateways:write` |
| <a id="env_runtimes"></a>`env_runtimes` | `aka env runtimes` | `monitor:read` |
| <a id="env_names"></a>`env_names` | `aka env names` | `monitor:read` |
| <a id="sso_test"></a>`sso_test` | `aka sso test` | `monitor:read` |
| <a id="new_agent"></a>`new_agent` | `aka agent new <name>` | `agents:write` |
| <a id="edit_agent"></a>`edit_agent` | `aka agent <name> edit` | `agents:write` |
| <a id="builder_message"></a>`builder_message` | `aka agent <name> edit` (the next message) | `agents:write` |
| <a id="show_build_proposal"></a>`show_build_proposal` | `aka agent <name> edit` (d: see the changes) | `agents:write` |
| <a id="apply_build_proposal"></a>`apply_build_proposal` | `aka agent <name> edit` (Apply all: y) | `agents:write` |
| <a id="reject_build_proposal"></a>`reject_build_proposal` | `aka agent <name> edit` (Apply all: n) | `agents:write` |
| <a id="stop_build"></a>`stop_build` | `aka agent <name> edit` (Ctrl-C) | `agents:write` |
| <a id="delete_agent"></a>`delete_agent` | `aka agent <name> delete` | `agents:write` |
| <a id="publish_agent"></a>`publish_agent` | `aka agent <name> publish --scope org` (your organization only) | `agents:write` |
| <a id="deploy_agent"></a>`deploy_agent` | `aka agent <name> deploy <env>` (the files in the answer, nothing saved) | `agents:read` |
| <a id="deploy_all"></a>`deploy_all` | `aka deploy all <env>` (the files in the answer, nothing saved) | `agents:read` |
| <a id="set_project"></a>`set_project` | `aka project <name> set` | `agents:write` |
| <a id="connect_project_github"></a>`connect_project_github` | `aka project <name> connect github [owner/repo]` (without a repository: the list and GitHub's links; nothing is connected) | `agents:write` |
| <a id="disconnect_project"></a>`disconnect_project` | `aka project <name> disconnect` | `agents:write` |
| <a id="add_project_member"></a>`add_project_member` | `aka project <name> team add` | `members:write` |
| <a id="remove_project_member"></a>`remove_project_member` | `aka project <name> team remove` | `members:write` |
| <a id="reset_conversation"></a>`reset_conversation` | `aka conversation <id> reset` | `agents:write` |
| <a id="delete_conversation"></a>`delete_conversation` | `aka conversation <id> delete` | `agents:write` |
| <a id="delete_unsaved_conversation_files"></a>`delete_unsaved_conversation_files` | `aka conversation <id> files delete-unsaved` | `agents:write` |
| <a id="send_conversation_file"></a>`send_conversation_file` | `aka conversation <id> files send <file>` (a file from your computer: images, PDF, Word, Excel, text, code, video, sound or a zip, up to 200 MB; answers a command the AI app runs in its own terminal) | `agents:write` |
| <a id="view_conversation_file"></a>`view_conversation_file` | `aka conversation <id> files view <name>` (text as text, other files base64, up to 1 MB; a zip a person sent that holds a website: its files, and the AI app asks you before it opens the site at a link, `open_site`) | `agents:read` |
| <a id="download_conversation_files"></a>`download_conversation_files` | `aka conversation <id> files download` (the contents, up to 1 MB in all) | `agents:read` |
| <a id="view_repository_file"></a>`view_repository_file` | `aka files view <path>` (text as text, other files base64, up to 1 MB) | `agents:read` |
| <a id="export_audit"></a>`export_audit` | `aka audit export` (the rows as CSV text, up to 10,000) | `monitor:read` |
| <a id="invite_member"></a>`invite_member` | `aka members invite <email> --role <role>` | `members:write` |
| <a id="set_member_roles"></a>`set_member_roles` | `aka members role` | `members:write` |
| <a id="remove_member"></a>`remove_member` | `aka members remove` | `members:write` |
| <a id="create_group"></a>`create_group` | `aka groups create` | `members:write` |
| <a id="delete_group"></a>`delete_group` | `aka groups delete` | `members:write` |
| <a id="add_group_member"></a>`add_group_member` | `aka groups add` | `members:write` |
| <a id="remove_group_member"></a>`remove_group_member` | `aka groups remove` | `members:write` |
| <a id="set_group_roles"></a>`set_group_roles` | `aka groups role` | `members:write` |
| <a id="check_approvals"></a>`check_approvals` | `aka inbox` | `account:read` |
| <a id="start_agent_chat"></a>`start_agent_chat` | `aka agent <name> chat-setup [--parent <id>] [--new]` (a new conversation and the agent's setup, or the chat you already have open with it; with `parent`, a chat linked to that conversation for one of its team; with `task`, what that worker has to do, shown in the team's report, 500 characters at most) | `agents:read` |
| <a id="reload_agent_chat"></a>`reload_agent_chat` | `aka conversation <id> setup` (the setup, the conversation so far and its position, and what each worker of its team is doing; continues a conversation in another app) | `agents:read` |
| <a id="save_chat_turn"></a>`save_chat_turn` | `aka conversation <id> turn --role user\|assistant "…" [--message "…"] [--position <position>] [--step <n>] [--from <id> [--failed] [--decision approved\|changes --by-agent <name> --note "…"]]` | `agents:read` |
| <a id="run_agent_tool"></a>`run_agent_tool` | `aka conversation <id> tool <tool> --args <json> [--max-file-mb <n>] [--message "…"] [--position <position>] [--step <n>]` (only that agent's tools; an approval waits in the Inbox) | `agents:write` |
| <a id="search_agent_knowledge"></a>`search_agent_knowledge` | `aka conversation <id> knowledge "…" [--top <n>]` | `agents:read` |

The builder tools never apply a change by themselves: the app shows what was proposed and applies it only with `apply_build_proposal`. These wait for approval in the Inbox: deleting an agent, a conversation or its unsaved files, resetting a conversation, publishing an agent, connecting or disconnecting a project's repository, turning a project's approval off, and changing members, groups or a project's team.

A change that needs an approval in the Inbox is not run when an app asks for it: it waits in the Inbox on AgentKube.app. After **Approve**, the next tool call (or `check_approvals`) runs it, as you, and says what happened; after **Request changes**, it says your note.

## Build agents in your chat

`new_agent` and `edit_agent` build in your chat: your AI app's own model builds the agent, on your AI app plan. Your organization needs no model for it.

Your AI app is told to build only on AgentKube.app: it writes, runs and tests nothing on your computer. Tools are tested with `test_tool`, on your gateway, after you apply the build.

1. `new_agent` (or `edit_agent`) answers with a session and the **build guide**. The guide has the agent, skill and tool file formats, your organization's agent types and their rules, how to build a team of agents (a manager that runs workers and a reviewer, and a person who approves), and the questions to ask first.
2. Your AI app sends each file with `builder_message` (`files: [{ path, content }]`, or `{ path, diff }` for a file that exists). Each file gets the builder's checks. The answer says what was taken and what was refused, and gives `next`: what is still to build, and why. For example: "build tool read_website: step 1 of marketing (Draft) uses it; then test it with test_tool".
3. When `next` is empty, the answer says Ready. Your AI app shows the proposal (`show_build_proposal`) and applies it with `apply_build_proposal` when you agree. An apply while something is still missing writes nothing and gives the `next` list again.

`save_agent_file` with `new: true` is refused for AI apps: a new agent is built with `new_agent`. Small edits to existing files work as before.

`builder_message` continues only a build started from an AI app. A build started in the console or with `aka agent new` is continued there, with AgentKube.app's builder.

The CLI does the same: `aka agent new <name> --in-chat` prints the guide and the session, and `aka agent <name> edit --session <id> --propose <file…>` sends files and prints the `next` list (`--yes` applies them).

## Chat with an agent in your AI app

You can chat with one of your agents right in your AI app. The steps below say Claude; every connected app has the same tools. The app's own model plays the agent, on your plan for that app, so your organization's model credits are not used. AgentKube.app gives the agent's setup, runs its tools, searches its knowledge and keeps the conversation.

1. Pick the agent. In Claude Code, type `/` and choose **Chat with \<agent\>** from AgentKube.app's prompts (one per agent you can see). In any app you can also just ask: "Chat with my support agent from AgentKube.app". "Run", "ask" and "use" work the same: each starts the real, saved conversation.
2. Claude calls `start_agent_chat`. The answer is the agent's setup (its steps, skills, tools and knowledge), labelled as written by your organization, and a conversation id.
3. Claude answers as the agent. It calls `save_chat_turn` after each of your messages and each answer, so the conversation shows in Conversations on AgentKube.app. Only what Claude saves is kept there.
4. When the agent needs one of its tools, Claude calls `run_agent_tool`; only that agent's tools run. The files a tool makes and each tool run show in the conversation on AgentKube.app. A long result comes in parts; Claude reads the rest with `run_agent_tool` and the tool `read_result`. What a tool needs installed is installed on your gateway, not on your computer. A tool or an install that needs an approval waits in the Inbox on AgentKube.app, and Claude tells you whether you or someone else has to approve it; after **Approve**, AgentKube.app runs it, and its result shows when Claude calls `reload_agent_chat` or you continue the conversation. For its knowledge, Claude calls `search_agent_knowledge`. A tool that takes longer than about 50 seconds goes on running: Claude is told it is still running and not to run it again, and gets its result with `reload_agent_chat`. The same call asked again before that gives the first run's result, not a second run. A tool can run for up to about 3 minutes.
5. If Claude loses the setup in a long chat, it calls `reload_agent_chat` (it also lists the tool results since the last saved turn).

**Packages held for a security advisory.** When a tool needs a package with a high or critical advisory, an Owner has to approve it. Your AI app names the packages, says who has to approve and, when that is you, gives you the link to the approval on AgentKube.app. The AI app can't approve it for you. In an account made for AI apps, which has no console, the Owner says yes or no in the AI app's chat instead. Known malware is always refused.

**What the agent remembers.** The setup includes what the agent remembers from earlier chats, and an answer can propose something new to remember. Nothing is kept until a person confirms it: in Settings › Memory, or by saying yes in the chat when your account has no console. `memory: false` in the agent's file turns this off.

These tools use the conversations' own routes: the chat starts as a conversation whose model is your app's (`settings.model: "caller"`), its setup comes back in the conversation's context, each turn is saved as a message with its role, and the knowledge search is the knowledge test limited to the agent's sources.

### One job, one conversation

A job stays in one conversation: follow-ups, retries, the next task and work after the agent was changed (`reload_agent_chat` reads the new version). When you ask for an agent you already have a chat open with, in any app, `start_agent_chat` starts nothing: it names that chat, its app, when it was last saved and your last message, and Claude continues it with `reload_agent_chat`. When the open chat is with an agent whose team has the one you asked for, it names that chat, and the agent starts there with `parent`. A chat counts as open when you started it, it has not ended and it was saved in the last 24 hours.

For a second chat, say so ("start a new chat"): Claude then sends `new: true`. It is for an unrelated job or work in parallel. A team's workers and reviewers get their own linked chats, as described below.

### Continue a conversation somewhere else

- **In another AI app:** paste "Continue AgentKube.app conversation \<id\>" there. The app loads the setup and the saved conversation with `reload_agent_chat` and goes on from its last saved turn. The app it left is told where the conversation is now.
- **On AgentKube.app:** continue it from Conversations in the console, or with `aka conversation <id> continue`. From then on your organization's model answers, on its model credits.

### A team in your chat

An agent that runs other agents (a step with `run agents [a, b] together|in order`, or `run agent x for each <list> (max N)`) or has a step reviewed by an agent (`- handoff: agent <name> (max N rounds)`, 3 rounds when not set) runs in Claude too, the whole team on your Claude plan. Its setup lists the team. Claude plays each agent in a chat linked to the manager's:

1. At a step that runs agents, Claude calls `start_agent_chat` with that agent's name, `parent` (the manager's conversation) and `task` (what this worker has to do, in one or two sentences), plays the agent with its own setup and saves its turns there. Then it calls `save_chat_turn` on the manager's conversation with `from` (the linked conversation) and the agent's result (`failed: true` if it failed; the step's `on failure` setting says what happens next). Agents that run `together` may run at the same time when the app can (Claude Code: one subagent each); otherwise one after another.
2. At a step an agent reviews, Claude starts a new linked chat for the reviewer each round, gives it the draft, and saves the reviewer's decision on the manager's conversation: `from` and `decision: { decision: "approved" | "changes", note, by: { agent: "<reviewer>" } }`. On `changes` the draft is redone and reviewed again. When the last round still asks for changes, the draft waits in the Inbox for a person; their **Approve** or **Request changes** shows when Claude calls `reload_agent_chat`.
3. Claude goes from step to step without asking you, unless a step asks you something; only an approval in the Inbox stops the work.

Every linked chat is a conversation on AgentKube.app, From: Claude, at 0 model cost. In Conversations it shows with the manager's conversation (its workers), and `reload_agent_chat` on the manager lists them with their results and decisions.

**See what each worker is doing.** Ask "How is the team doing?". `reload_agent_chat` and `show_conversation` on the manager's conversation answer with the team as of that moment:

- a summary ("6 workers: 1 done, 2 working, 1 waiting for approval, 1 with no activity, 1 failed") and where the work was asked from;
- each worker's state (Working, Waiting, No activity for 12 minutes, Ended, Done or Failed), what it did last and its number of tool runs, or a reviewer's decision;
- the hand-overs: who gave what to whom, and when. Text answers give times in UTC; the card in apps that show cards gives them in your own time.

The report does not change by itself: ask again for a new one. The same team shows in Conversations in the console, with `aka conversation <id>` and in the SDK's `conversation`.

A worker without activity for 10 minutes says so. After your organization's idle time for the gateway (15 minutes unless changed) it says Ended; its next saved turn or tool run starts it again, with the same chat and files. A worker that waits for a person never ends.

When Claude saves the manager's answer while workers have not reported back, the answer to `save_chat_turn` names them and says what to do for each: send its result if its work is finished, finish the work first if it is not, or tell you now when it waits for an approval.

`run_agent`, `rerun_test` and `test_model` are different: they run on AgentKube.app with your organization's model, which uses model credits (the `agents:run` scope). Your AI app calls them only when you ask for exactly that.

This works only while you chat in your AI app. The website widget, Slack, schedules and other people's chats still run on AgentKube.app with your organization's model.

## Revoke an app

A revoked app stops working in AgentKube.app right away. To use it again, connect from the app and sign in.

- **Console:** Settings › Models and providers › Connected apps › **Revoke**. Owners and Admins also see All connections in the organization.
- **CLI:** `aka org apps` lists your connections; `aka org apps revoke <app>|<id>` revokes one.
- Or remove the connector in the AI app.

## Coming soon

Microsoft 365 Copilot Chat needs AgentKube.app support to set up. An admin adds it as a custom federated connector in the Microsoft 365 admin center, which needs a sign-in client AgentKube.app does not offer yet.
