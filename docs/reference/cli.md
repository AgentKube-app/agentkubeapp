# CLI reference

<!-- Generated from the command list (packages/cli/src/commands.ts, commands/registry.ts, commands/gateway.ts).
     Do not edit by hand: change a command there, then run AKA_WRITE_REFERENCE=1 npx vitest run test/reference.test.ts
     in packages/cli. A test fails when this file is out of date. -->

`aka` (also `agentkubeapp`) is AgentKubeApp's command line. Install it with `npm install -g agentkubeapp`, sign in with
`aka login`, and see [CLI quickstart](../start/cli-quickstart.md) for a first agent.

- Two ways to run the same commands: type `aka` to open the home and run commands inside it, or run `aka agents`
  straight from your shell for a one-off.
- One grammar: the thing, which one, then the verb: `aka agent support chat`, `aka project new support`,
  `aka inbox approve 42`.
- `aka help` lists the commands; `aka help <command>` (for example `aka help agent`) prints usage and examples.
- `--json` prints the server's answer for scripts, `--plain` drops colour and the header, `--yes` answers the
  confirmations, `--project <slug>` acts in another project.
- Tab completion: `aka completion bash|zsh|fish` prints the script for your shell (agent and project names complete
  live).

244 commands. Those marked *not available yet* are listed so scripts can rely on the names; they do nothing yet.

**On this page**

- [Start](#start)
- [Settings](#settings)
- [Projects](#projects)
- [Repository](#repository)
- [Agents](#agents)
- [Work](#work)
- [Gallery](#gallery)
- [Agent parts](#agent-parts)
- [Quality](#quality)
- [Gateway](#gateway)
- [Release](#release)
- [Team](#team)
- [Policy](#policy)
- [More](#more)

## Start

### signup

```bash
aka signup
```

Sign up in the browser; this device gets a token.

### login

```bash
aka login [--sso <org>]
```

Sign in in the browser; this device gets a token (--sso: with the organization's single sign-on, e.g. Microsoft Entra ID).

```bash
aka login
aka login --sso acme
```

### logout

```bash
aka logout
```

Revoke this device's token and forget it.

### whoami

```bash
aka whoami [--json]
```

Who and where you are: email, workspace, role, server.

```bash
aka whoami
aka whoami --json
```

### status

```bash
aka status [--json]
```

The connection (as the console's sidebar line), version and licence; projects, agents, environments, what is waiting on me (--json: the health view).

```bash
aka status
aka status --json
```

## Settings

### models

```bash
aka models [--json]
```

Models and providers: the defaults (the builder's as the console shows it), each provider's live check and key, also available.

```bash
aka models
aka models --json
```

### models test <provider>[/<model>]

```bash
aka models test <provider>[/<model>] [--json]
```

Test connection: one tiny call (a provider: the server picks its model, as the console card).

```bash
aka models test openai
aka models test openai/gpt-4o-mini
aka models test anthropic --json
```

### models set-role default|builder|embedding <provider>/<model>|none

```bash
aka models set-role default|builder|embedding <provider>/<model>|none [--json]
```

The Default, Builder or Embedding model picker (none clears it where the console offers "not set").

```bash
aka models set-role default openai/gpt-4o-mini
aka models set-role builder anthropic/claude-sonnet-4-5
aka models set-role embedding none
```

### models remove <provider>

```bash
aka models remove <provider> [--yes] [--json]
```

Remove provider (asks first; the key stays where it is).

```bash
aka models remove anthropic
aka models remove anthropic --yes
```

### models registry

```bash
aka models registry [--json]
```

The providers Add a provider offers, with where each key goes.

```bash
aka models registry
aka models registry --json
```

### models add <provider>

```bash
aka models add <provider>
```

Add a provider: what it needs (from its settings schema); keys are entered in the browser, never in the terminal.

```bash
aka models add openai
aka models add anthropic
```

### connect models

```bash
aka connect models
```

Open Settings › Models and providers in the browser to add your model key.

### connect github

```bash
aka connect github
```

Open the console's Repository page to link GitHub for the organization (Owner); change its repository later with aka project default connect github.

### connect <vendor>

```bash
aka connect <vendor>
```

Open Channels in the browser (secrets are never typed in the terminal); a vendor Channels does not offer is refused with the list it offers.

```bash
aka connect slack
```

### config

```bash
aka config [project <slug> | colour auto|off] [--json]
```

Local settings: the server, the project commands act in, colour.

```bash
aka config
aka config project support
aka config colour off
```

### engine settings

```bash
aka engine settings [--json]
```

Settings › Engine › Orchestration: the worker limits, parallel workers and when the builder uses workers (read-only; set them in runtime.yaml).

```bash
aka engine settings
aka engine settings --json
```

### engine runtime

```bash
aka engine runtime [--json]
```

Settings › Execution & Gateway › Agent runtime: the runtime agents run on (AgentKubeApp or Claude), whether Claude is available and why not.

```bash
aka engine runtime
aka engine runtime --json
```

### engine runtime set agentkubeapp|claude

```bash
aka engine runtime set agentkubeapp|claude [--json]
```

Agent runtime › Change › Save: the organization's runtime (runtime.yaml agent_runtime; Owner or Admin; Claude needs an Anthropic key).

```bash
aka engine runtime set agentkubeapp
aka engine runtime set claude
```

### features

```bash
aka features [--json]
```

The feature flags in force (on, off or preview), as the console reads them.

```bash
aka features
aka features --json
```

### webhooks

```bash
aka webhooks [--json]
```

The organization's webhook endpoints (address, events, enabled; never their secrets) and the events they may ask for.

```bash
aka webhooks
aka webhooks --json
```

### webhooks add <url>

```bash
aka webhooks add <url> [--events <event>,…|*] [--description <text>] [--json]
```

Add an endpoint (every event unless --events names some); its signing secret is printed once.

```bash
aka webhooks add https://portal.example.com/hooks/agentkube
aka webhooks add https://portal.example.com/hooks --events session.waiting_human,inbox.decided --description "Events desk"
```

### webhooks deliveries

```bash
aka webhooks deliveries [--endpoint <id>] [--state pending|delivered|failed] [--event <event>] [--limit <n>] [--json]
```

The delivery log, newest first: each event, its endpoint, state, last answer and attempts.

```bash
aka webhooks deliveries
aka webhooks deliveries --state failed --endpoint whe_123
aka webhooks deliveries --event inbox.decided --limit 20 --json
```

### webhooks update <id>

```bash
aka webhooks update <id> [--url <url>] [--events <event>,…|*] [--description <text>] [--json]
```

Change an endpoint's address, events or description (only what the flags name).

```bash
aka webhooks update whe_123 --events "*"
aka webhooks update whe_123 --url https://portal.example.com/hooks/v2
```

### webhooks enable|disable <id>

```bash
aka webhooks enable|disable <id> [--json]
```

Turn an endpoint on or off (off: it gets no events; its log stays).

```bash
aka webhooks disable whe_123
aka webhooks enable whe_123
```

### webhooks remove <id>

```bash
aka webhooks remove <id> [--yes] [--json]
```

Remove an endpoint; its waiting deliveries end (asks first).

```bash
aka webhooks remove whe_123
aka webhooks remove whe_123 --yes
```

### webhooks rotate <id>

```bash
aka webhooks rotate <id> [--now] [--yes] [--json]
```

A new signing secret, printed once; the old one also signs for 24 hours (both signatures are sent) unless --now (asks first).

```bash
aka webhooks rotate whe_123
aka webhooks rotate whe_123 --now --yes
```

### webhooks test <id>

```bash
aka webhooks test <id> [--json]
```

Send a signed ping to an endpoint and show how it went.

```bash
aka webhooks test whe_123
```

### webhooks delivery <id>

```bash
aka webhooks delivery <id> [--json]
```

One delivery: its event (ids and summary) and every attempt.

```bash
aka webhooks delivery dlv_123
```

### webhooks redeliver <delivery-id>

```bash
aka webhooks redeliver <delivery-id> [--json]
```

Send a delivery's event again (the same event id, so the receiver still dedupes).

```bash
aka webhooks redeliver dlv_123
```

### org

```bash
aka org [--json]
```

Settings › Organization: the organization's name and id (fixed once API keys exist), how long conversation files are kept (Files keep-days) and how long a person's access to an agent is remembered (Re-check agent access every).

```bash
aka org
aka org --json
```

### org set

```bash
aka org set --name <name> [--id <id>] [--json]
```

Settings › Organization › Save: rename the organization; with no organization yet, its id too (the id is fixed once API keys exist).

```bash
aka org set --name "Northwind Health"
aka org set --name "Northwind Health" --id northwind
```

### org keep-days

```bash
aka org keep-days [<days>] [--json]
```

Files keep-days: what agents make and people share in a conversation is kept on your gateway until the conversation is deleted (0), or removed after that many days without activity (7, 30, 90, 365 or any number).

```bash
aka org keep-days
aka org keep-days 30
aka org keep-days 0
```

### org access-check

```bash
aka org access-check [every-call|5|15|60] [--json]
```

Re-check agent access every: how long AgentKube.app remembers that a person may use an agent (console chats, widget, SDK, CLI, AI apps) before it checks again; every call, or 5, 15 (default) or 60 minutes. Removing a member, changing a role, making an agent private or changing project access takes effect at once. An Owner or Admin changes it.

```bash
aka org access-check
aka org access-check 5
aka org access-check every-call
```

### org apps

```bash
aka org apps [--all] [--json]
```

Connected apps: your AI apps (Claude, Claude Code, ChatGPT, Codex) with what each can do; --all: everyone's in the organization (Owner or Admin).

```bash
aka org apps
aka org apps --all
aka org apps --json
```

### org apps revoke <app>|<id>

```bash
aka org apps revoke <app>|<id> [--yes] [--json]
```

Revoke: the app stops working right away (asks first); your own by its name or id, an Owner or Admin anyone's by its id.

```bash
aka org apps revoke Claude
aka org apps revoke oac_7k2m9q --yes --json
```

### org apps allowed

```bash
aka org apps allowed [on|off] [--scopes <scope>,…] [--yes] [--json]
```

AI apps allowed: the organization switch and the scopes apps may ask for (agents:read, agents:write, agents:run, inbox:read, inbox:decide, monitor:read, gateways:write, members:write, org:settings:read; account:read always on; until an Owner changes the list: all but agents:run, gateways:write, members:write and org:settings:read); an Owner changes it; off removes every connection (asks first).

```bash
aka org apps allowed
aka org apps allowed on
aka org apps allowed on --scopes agents:read,account:read --yes
aka org apps allowed off
```

## Projects

### project new <name>

```bash
aka project new <name> [--type steps] [--agent <name> | --no-agent] [--require-approval] [--example]
```

Create a project (the console's New project) and make it the current project; its first agent (optional) is then built with aka agent <name> edit.

```bash
aka project new support
aka project new onboarding --type steps
aka project new sandbox --no-agent
```

### projects

```bash
aka projects [--json]
```

List projects.

```bash
aka projects
aka projects --json
```

### project <name>

```bash
aka project <name> [--json]
```

Open a project, as the console's project picker: switch to it and show its type, approval, agents, environments, channels, files.

```bash
aka project support
aka project support --json
```

### project <name> repo

```bash
aka project <name> repo [--json]
```

Where a project's files are kept, in the console's words (Project › Project repository).

```bash
aka project support repo
```

### project <name> connect github

```bash
aka project <name> connect github [owner/repo] [--branch <branch>] [--yes]
```

Connect GitHub for this project: pick a repository; the files move there (asks first). Without one: the repositories to choose from, GitHub's page to add another, and the link to use another GitHub organization (Owner).

```bash
aka project support connect github
aka project support connect github acme/support-agents --branch main
aka project default connect github acme/agents
```

### project <name> connect repository

```bash
aka project <name> connect repository [<folder>] [--yes]
```

Connect a repository for this project where there is no GitHub (the service's folder; self-hosted: a folder); the files move there (asks first).

```bash
aka project support connect repository
aka project support connect repository ./support-repo --yes
```

### project <name> disconnect

```bash
aka project <name> disconnect [github | repository] [--yes]
```

Disconnect: the files move back into the organization repository (asks first).

```bash
aka project support disconnect
aka project support disconnect github --yes
```

### project <name> requirements

```bash
aka project <name> requirements [--json]
```

A project's requirements document, as the console's Requirements shows it (the file and its last change).

```bash
aka project support requirements
```

### project <name> requirements update <text>

```bash
aka project <name> requirements update <text> | --file <path> [--yes]
```

Replace the requirements (the console's Edit › Save; asks first).

```bash
aka project support requirements update "Answer order questions within 2 minutes"
aka project support requirements update --file requirements.md --yes
```

### project <name> set

```bash
aka project <name> set [--name <name>] [--type <type>] [--approval on|off] [--environments <env>,…|none] [--agents <agent>,…|none] [--json]
```

Change a project's settings: its name, type, human approval, environments and agents (only what the flags name changes; Team write on the project).

```bash
aka project support set --name "Customer support"
aka project support set --approval on
aka project support set --environments dev,production --agents support,triage
```

### project <name> requirements approve

```bash
aka project <name> requirements approve
```

Approve the requirements. *(not available yet)*

```bash
aka project support requirements approve
```

### project <name> team

```bash
aka project <name> team [--json]
```

Who holds roles on a project: people and organization groups (a group linked to a directory group passes its roles to the directory group's members).

```bash
aka project support team
aka project support team --json
```

### project <name> team add <email|group:<id>|entra:<id>> <role>[,<role>…]

```bash
aka project <name> team add <email|group:<id>|entra:<id>> <role>[,<role>…] [--env <env>,…|all] [--json]
```

Give a person or a group roles on one project (Team write on the project); entra:<id> names the group linked to that Owner-allowed directory group, made (named from the directory) when there is none; --env: the environments the roles apply in (all, or left out: every environment).

```bash
aka project support team add ana@acme.com reviewer
aka project support team add group:release-managers release-manager --env prod
aka project support team add entra:4f1c2b7e-0000-4000-8000-000000000001 approver
```

### project <name> team remove <email|group:<id>|entra:<id>>

```bash
aka project <name> team remove <email|group:<id>|entra:<id>> [--yes] [--json]
```

Take a person's or a group's roles on one project away (asks first).

```bash
aka project support team remove ana@acme.com
aka project support team remove entra:4f1c2b7e-0000-4000-8000-000000000001 --yes
```

## Repository

### files

```bash
aka files [path] [--json]
```

The repository's files grouped as the console's Repository shows them (only those under path).

```bash
aka files
aka files agents/support
aka files --json
```

### files show <path>

```bash
aka files show <path> [--json]
```

A file as the Repository's Rendered tab shows it: its date, where it is kept, its language line, the form that owns it.

```bash
aka files show agents/support/agent.md
aka files show agents/support/agent.md --json
```

### files view <path>

```bash
aka files view <path> [--path <file in a zip>] [--open] [--json]
```

The Repository's Viewer, as `aka conversation <id> files view`: the server's answer (kind, type, size, note); text, pages and tables printed, a site's preview link, an archive's files, anything else saved to ./out/ (--open opens it).

```bash
aka files view reports/summary.pdf
aka files view exports/data.zip --path data/orders.csv
aka files view site/index.html --open
```

### files history <path>

```bash
aka files history <path> [--json]
```

What the Repository's History shows for a file (its last change where the repository keeps one).

```bash
aka files history agents/support/agent.md
aka files history agents/support/agent.md --json
```

### files save <path>

```bash
aka files save <path> --file <local> [--new] [--yes] [--json]
```

The editor's Save with a whole file: shows the change and the message "Edited in file view", then asks; --new creates a file that is not there yet (an agent, skill, tool or script file) through the same Save, where the Repository editor is on.

```bash
aka files save agents/support/agent.md --file ./agent.md
aka files save agents/support/agent.md --file ./agent.md --yes
aka files save agents/triage/agent.md --file ./triage.md --new
```

### files delete <path>

```bash
aka files delete <path> [--yes]
```

Delete a file where the console offers Delete (the Repository offers none: it says where to go instead).

```bash
aka files delete reports/old.pdf
aka files delete reports/old.pdf --yes
```

## Agents

### agents

```bash
aka agents
```

List agents, with ACCESS from the agent file's access: field: public (anyone), signed-in (a widget token, a sign-in or a verified channel), members (the organization's members; private is the same) or teams: <ids> (people in those teams).

### agent-types

```bash
aka agent-types [<type>] [--json]
```

The agent types the builder chooses from (the organization's agent-types/ over the shipped ones): what each must have; with a type, what it is, its default steps and what the builder asks.

```bash
aka agent-types
aka agent-types support
aka agent-types --json
```

### agent new <name>

```bash
aka agent new <name> [description] [--yes] [--in-chat]
```

The builder chat for a new agent; approve proposals like Apply all. --in-chat: build it in your AI app or script with your own model (prints the build guide and the session; no model of the organization is used).

```bash
aka agent new support "Answers customer questions about orders"
aka agent new triage
aka agent new marketing --in-chat
```

### agent <name> show

```bash
aka agent <name> show [--json]
```

An agent's steps, guardrails, tools, knowledge, memory and last change.

```bash
aka agent support show
aka agent support show --json
```

### agent <name> edit

```bash
aka agent <name> edit [description] [--yes] [--session <id> --propose <file…>]
```

The builder chat on an agent that exists; approve proposals like Apply all. Built in your chat: --session sends files to the conversation --in-chat started and prints what is still to build; --yes applies them.

```bash
aka agent support edit
aka agent support edit "also answer refund questions"
aka agent support edit --session s_abc --propose agents/support.md tools/lookup/TOOL.md
```

### agent <name> edit

```bash
aka agent <name> edit --new [description] [--yes]
```

Build › New conversation: the builder chat this device keeps for the agent is archived on the runtime (.agentkubeapp/chats/<id>.json), then a new one starts (/new in the chat does the same).

```bash
aka agent support edit --new
aka agent support edit --new "start over: answer refund questions only"
```

### agent <name> chat

```bash
aka agent <name> chat [--file agents/<agent>.md]
```

A conversation: streamed, y/n approvals (an Owner is also asked about packages held for a security advisory), Ctrl-C stops the turn.

```bash
aka agent support chat
```

### agent <name> run "message"

```bash
aka agent <name> run "message" [--yes]
```

One message, one answer and its files.

```bash
aka agent support run "Where is my order 1042?"
aka agent support run "Summarize this week's tickets" --yes
```

### agent <name> delete

```bash
aka agent <name> delete [--yes] [--keep-memory | --remove-memory]
```

Delete an agent and its files; keeps its memory unless --remove-memory (asks, default keep), then the name to confirm.

```bash
aka agent support delete
aka agent support delete --yes --keep-memory
aka agent support delete --yes --remove-memory
```

### agent <name> check

```bash
aka agent <name> check [--json]
```

What an agent's steps use but does not exist: skills, tools and knowledge sources its agent file names, and MCP servers it uses that are missing or not connected.

```bash
aka agent support check
aka agent support check --json
```

### agent <name> packages

```bash
aka agent <name> packages [--json]
```

The packages an agent's tools installed on your gateway.

```bash
aka agent support packages
aka agent support packages --json
```

### agent <name> packages remove <tool>

```bash
aka agent <name> packages remove <tool>
```

Remove a tool's installed packages for an agent; the next run installs them again.

```bash
aka agent support packages remove lookup-order
```

### agent <name> steps

```bash
aka agent <name> steps [--json]
```

An agent's steps as the console's Steps page shows them: each card, its hand-off and routing lines, Guardrails.

```bash
aka agent support steps
aka agent support steps --json
```

### agent <name> steps set

```bash
aka agent <name> steps set --file <agent.md|steps.json> [--yes]
```

Steps › Save with a whole edited file (an agent file, or the file of `steps --json`); asks first.

```bash
aka agent support steps set --file agent.md
aka agent support steps set --file steps.json --yes
```

### agent <name> knowledge

```bash
aka agent <name> knowledge [--json]
```

The sources an agent reads (where it lists them) and those it could attach, as the console's Knowledge page.

```bash
aka agent support knowledge
aka agent support knowledge --json
```

### agent <name> knowledge attach <source>

```bash
aka agent <name> knowledge attach <source>
```

Knowledge › Attach: the agent reads this source on every step.

```bash
aka agent support knowledge attach help-center
```

### agent <name> knowledge test "<question>"

```bash
aka agent <name> knowledge test "<question>" [--json]
```

Agent › Knowledge › Test a question: the passages a question finds in the sources this agent reads.

```bash
aka agent support knowledge test "How do I reset my password?"
aka agent support knowledge test "What is the refund policy?" --json
```

### agent <name> a2a on|off|card

```bash
aka agent <name> a2a on|off|card [--json]
```

A2A (Agent2Agent): turn the agent's A2A endpoint on or off (a2a: in its file, as Steps › Save saves it), or show its Agent Card and endpoint.

```bash
aka agent support a2a on
aka agent support a2a card
aka agent support a2a off
```

### agent <name> knowledge detach <source>

```bash
aka agent <name> knowledge detach <source>
```

Knowledge › Detach: the agent no longer lists this source.

```bash
aka agent support knowledge detach help-center
```

### agent <name> chat-setup

```bash
aka agent <name> chat-setup [--parent <id>] [--new] [--json]
```

Run in your chat: start a conversation your own model plays (no model call on AgentKube.app) and print the agent's setup and the conversation id; with --parent, a chat linked to that conversation for one of its agent's workers or reviewers. When you have a chat with the agent open, in any app, it names that chat, starts nothing and exits 1; --new starts another.

```bash
aka agent support chat-setup
aka agent support chat-setup --new
aka agent support chat-setup --json
aka agent linkedin-writer chat-setup --parent 42
```

## Work

### inbox

```bash
aka inbox [--filter all|forme|team|done] [--search <text>] [--json]
```

The items of my teams, as the console's Inbox lists them (All, For me, Team, Done with their counts; the search box).

```bash
aka inbox
aka inbox --filter forme
aka inbox --search refund --json
```

### inbox <id>

```bash
aka inbox <id> [--json]
```

One Inbox item: its team, its conversation as a thread, and its files; marks it read, as opening it in the console does.

```bash
aka inbox 42
```

### inbox reply <id> <text>

```bash
aka inbox reply <id> <text>
```

Reply to the customer as the team (picks the item up first, as the console does).

```bash
aka inbox reply 42 "Your refund is on its way."
```

### inbox handback <id>

```bash
aka inbox handback <id> [note]
aka inbox handback <id> --step <n>
```

Hand back to the agent: with a private note for it (the Inbox page) or at a step (the Conversation page), one or the other as in the console.

```bash
aka inbox handback 42 "Customer confirmed the address"
aka inbox handback 42 --step 2
```

### inbox close <id>

```bash
aka inbox close <id>
```

Close an Inbox item.

```bash
aka inbox close 42
```

### inbox pick <id>

```bash
aka inbox pick <id>
```

Take an Inbox item.

```bash
aka inbox pick 42
```

### inbox approve <id>

```bash
aka inbox approve <id> [note] [--json]
```

Approve an Inbox item (--json: the server's answer, the item as decided).

```bash
aka inbox approve 42
aka inbox approve 42 "Looks good"
aka inbox approve 42 --json
```

### inbox changes <id>

```bash
aka inbox changes <id> [note] [--json]
```

Request changes on an Inbox item (--json: the server's answer, the item as decided).

```bash
aka inbox changes 42 "Use the customer's first name"
aka inbox changes 42 --json
```

### inbox files <id>

```bash
aka inbox files <id> [--json]
```

An Inbox item's files as the console's Inbox lists them: the conversation's (else the hand-off's), newest first.

```bash
aka inbox files 42
aka inbox files 42 --json
```

### conversations

```bash
aka conversations [--source <tab>] [--agent <name>] [--channel <from>] [--environment <name>] [--status <status>] [--date 30d|7d|today|all] [--search <words>] [--json]
```

The Conversations list, with the console's filters.

```bash
aka conversations
aka conversations --agent support --environment production --date 7d
aka conversations --status open --search "refund"
```

### conversation <id> reset

```bash
aka conversation <id> reset [--step <n>] [--yes] [--json]
```

Reset: the conversation starts again at step 1 (or --step); its messages, what it captured and its files are cleared (asks first).

```bash
aka conversation 42 reset
aka conversation 42 reset --step 2 --yes
```

### conversation <id>

```bash
aka conversation <id> [--json]
```

One conversation: the transcript, team decisions and files.

```bash
aka conversation 42
aka conversation 42 --json
```

### conversation <id> setup

```bash
aka conversation <id> setup [--json]
```

Run in your chat: the agent's setup again, the saved conversation and the position to continue it with (after your app compacts its context, or to continue in another app).

```bash
aka conversation 42 setup
```

### conversation <id> turn

```bash
aka conversation <id> turn --role user|assistant "<text>" [--message "<the person's message>"] [--position <position>] [--step <n>] [--from <linked id> [--failed] [--decision approved|changes --by-agent <reviewer> [--note "<note>"]]] [--json]
```

Run in your chat: save one turn in the conversation (no model is called); with --message, the person's message an answer is to, saved with it; with --position, the one the setup gave; with --step, the number of the agent's step you are on, so it can continue elsewhere from there; with --from, the result of a linked chat, or with --decision its reviewer's decision.

```bash
aka conversation 42 turn --role user "Where is my order?"
aka conversation 42 turn --role user --from 43 "The draft post: …"
aka conversation 42 turn --role user --from 44 --decision changes --by-agent qa-reviewer --note "Shorter opening" "Review: changes"
```

### conversation <id> tool <tool>

```bash
aka conversation <id> tool <tool> [--args '<json>'] [--max-file-mb <n>] [--message "<the person's message>"] [--position <position>] [--step <n>] [--json]
```

Run in your chat: run one of the agent's own tools (its rules apply; one that needs approval waits in the Inbox); with --max-file-mb, the largest file it may make, when over 10 MB (at most 200).

```bash
aka conversation 42 tool lookup-order --args '{"order":"A-1001"}'
```

### conversation <id> knowledge "<query>"

```bash
aka conversation <id> knowledge "<query>" [--top <n>] [--json]
```

Run in your chat: search the agent's knowledge.

```bash
aka conversation 42 knowledge "refund policy"
```

### conversation <id> continue

```bash
aka conversation <id> continue [--yes] [--json]
```

Continue a conversation that started in an AI app: in that app (or any AI app you connected), or here with your organization's model (asks first), then chat in it.

```bash
aka conversation 42 continue
aka conversation 42 continue --yes
```

### conversation <id> delete

```bash
aka conversation <id> delete [--yes]
```

Context › Details › Delete conversation: its messages and unsaved files go (asks first).

```bash
aka conversation 42 delete
aka conversation 42 delete --yes
```

### conversation <id> files

```bash
aka conversation <id> files [--json] · files save <name> [--path <p>] · files send <file> · files delete-unsaved [--yes] · files view <name> [--path <file in a zip>] [--open] [--yes] · files download [<name> | --all [--zip]] [--out <folder>]
```

A conversation's files (the Files panel); save one to the repository; send one from this computer (video, sound and zip too) for the agent's tools; delete the unsaved ones; view one as the Viewer shows it (text in the terminal, a site's preview link, anything else saved to ./out/; a website in a zip a person sent opens at a link only after y/N, or --yes); download them (--zip: all in one zip, folders kept).

```bash
aka conversation 42 files
aka conversation 42 files save report.pdf
aka conversation 42 files download --all --zip --out ./files
```

### notify <target> <text>

```bash
aka notify <target> <text>
```

Post to a channel, team or person. *(not available yet)*

```bash
aka notify support-team "New release is live"
```

## Gallery

### gallery

```bash
aka gallery [--kind all|agents|tools] [--category support|hr|sales|content|operations] [--json]
```

Gallery › Templates: everyone's templates and your organization's, each with the server's signature check and its badge (Verified by AgentKubeApp: for everyone, reviewed by AgentKubeApp; Verified by <org>: your organization's own, approved by its Owner or Admin; Unverified: for everyone, not reviewed, use at your own risk).

```bash
aka gallery
aka gallery --kind agents --category support
aka gallery --kind tools --json
```

### gallery <template>

```bash
aka gallery <template> [--json]
```

A template's Preview: who published it, the signature check, the unverified warning when AgentKubeApp did not review it, the sample, built-in tools, the hand-offs to set up and the publisher's setup notes (README.md), the secrets it needs (set or missing), its files (each tool's and skill's whole folder).

```bash
aka gallery support-desk
aka gallery support-desk --json
```

### gallery create <template>

```bash
aka gallery create <template> [--agent <name>] [--tool <from>=<to>,…] [--skill <from>=<to>,…] [--accept-unverified] [--yes] [--json]
```

Create this agent: copies the agent, its setup notes (agents/<name>/README.md) and its tools' and skills' whole folders as new files into this project, all or nothing (the server's check first, then asks); then prints the setup notes and the hand-offs to set up (they go to the Inbox's unassigned queue until you set your own team). An unverified template shows its warning and asks you to accept the risk; --yes never accepts it, --accept-unverified does.

```bash
aka gallery create support-desk
aka gallery create support-desk --agent support
aka gallery create support-desk --agent support --tool lookup-order=find-order --yes
aka gallery create community-desk --accept-unverified --yes
```

### gallery download <template>

```bash
aka gallery download <template> [--out <file.zip>] [--json]
```

Download package: saves the template as a zip (template.json, the signed template, and its files readable under files/), as the template page's Download package; an existing file is never replaced. Import it in another workspace with aka gallery import.

```bash
aka gallery download support-desk
aka gallery download support-desk --out support-desk.zip
```

### gallery import <file.zip>

```bash
aka gallery import <file.zip> [--agent <name>] [--tool <from>=<to>,…] [--skill <from>=<to>,…] [--accept-unverified] [--yes] [--json]
```

Import package: creates an agent from a downloaded Gallery package exactly as Create this agent (the server refuses an unsigned or changed package and checks its signature, then the same check, names and y/N, with who published it). Nothing is sent to the Gallery: publish it later with aka agent <name> publish.

```bash
aka gallery import support-desk.zip
aka gallery import support-desk.zip --agent support --yes
aka gallery import community-desk.zip --accept-unverified --yes
```

### gallery unpublish <template>

```bash
aka gallery unpublish <template> [--yes] [--json]
```

Unpublish: takes one of your organization's templates (or its unverified templates for everyone) out of Gallery › Templates (its Owner or Admin; asks first). Agents already made from it keep their files.

```bash
aka gallery unpublish support-desk
aka gallery unpublish support-desk --yes
```

### gallery hide <template>

```bash
aka gallery hide <template> [--yes] [--json]
```

Hide from our Gallery: hides a template that is not your organization's own (another organization's for everyone, or one verified by AgentKubeApp) from your organization's Gallery (its Owner or Admin; asks first). Other members no longer see it; the Owner and Admin see it marked Hidden. Your own templates leave with aka gallery unpublish.

```bash
aka gallery hide community-desk
aka gallery hide community-desk --yes
```

### gallery show <template>

```bash
aka gallery show <template> [--yes] [--json]
```

Show in our Gallery: shows a template your organization hid in its Gallery again, for every member (its Owner or Admin; asks first).

```bash
aka gallery show community-desk
aka gallery show community-desk --yes
```

### agent <name> publish

```bash
aka agent <name> publish [--scope org|global] [--unverified] [--title <title>] [--description <text>] [--category <category>] [--sample <text>] [--readme-file <path>] [--readme <text>] [--yes] [--json]
```

Publish to Gallery: shows what is sent (the agent with no hand-off team, its setup notes and its tools' and skills' whole folders) and the published template it replaces, then asks, naming who it reaches (your organization: its Owner or Admin approves, an Owner's or Admin's own is published at once; everyone: AgentKubeApp reviews it, Verified; everyone with --unverified: AgentKubeApp staff approve it, listed for everyone as Unverified with your organization as the publisher). Hand-off teams are never sent: an agent that hands off needs setup notes, the repository's agents/<name>/README.md or --readme-file / --readme (at most 2,000 characters typed).

```bash
aka agent support publish
aka agent support publish --scope org --title "Support Desk" --category support
aka agent support publish --scope global --description "Answers customer questions" --sample "Where is my order?" --yes
aka agent support publish --scope global --unverified --title "Community Desk"
aka agent support publish --readme-file notes/support-setup.md
aka agent support publish --readme "Refunds over $200 go to a person: create a Finance team and set it as the hand-off"
```

### gallery submissions

```bash
aka gallery submissions [--json]
```

Gallery submissions: Waiting for your approval (the organization's Owner or Admin) and Your submissions with what was decided.

```bash
aka gallery submissions
aka gallery submissions --json
```

### gallery review <submission>

```bash
aka gallery review <submission> [--json]
```

A submission's Review: what it holds, the published template it replaces and each file's change.

```bash
aka gallery review sub_1
aka gallery review sub_1 --json
```

### gallery approve <submission>

```bash
aka gallery approve <submission> [--note "<text>"] [--yes] [--json]
```

Approve and publish a submission waiting for your organization's approval (its Owner or Admin; asks first).

```bash
aka gallery approve sub_1
aka gallery approve sub_1 --note "Thanks" --yes
```

### gallery reject <submission>

```bash
aka gallery reject <submission> --note "<text>" [--yes] [--json]
```

Reject a submission waiting for your organization's approval, with a note to the submitter (needed; its Owner or Admin; asks first).

```bash
aka gallery reject sub_1 --note "Remove the test tool first"
```

## Agent parts

### knowledge

```bash
aka knowledge [--project <slug>] [--json]
```

Knowledge sources, as Settings › Knowledge lists them (every project, labelled; --project narrows it).

```bash
aka knowledge
aka knowledge --project support
aka knowledge --project support --json
```

### knowledge add <file>…

```bash
aka knowledge add <file>… [--json]
```

Upload documents: upload files to knowledge and wait for the index.

```bash
aka knowledge add faq.md
aka knowledge add faq.md refund-policy.pdf
```

### knowledge add-source <url|folder>

```bash
aka knowledge add-source <url|folder> [--id <id>] [--include <path>] [--refresh manual|daily|weekly] [--json]
```

Add source: a website or a folder, indexed at once (refresh weekly unless given).

```bash
aka knowledge add-source https://help.acme.com
aka knowledge add-source https://help.acme.com --id help-center --refresh weekly
aka knowledge add-source ./docs --include guides
```

### knowledge remove <source>

```bash
aka knowledge remove <source> [--yes]
```

Remove a source from knowledge.yaml (asks first).

```bash
aka knowledge remove help-center
aka knowledge remove help-center --yes
```

### knowledge refresh <source>

```bash
aka knowledge refresh <source> | --all
```

Refresh: re-index one source; --all: Index now, every source not indexing.

```bash
aka knowledge refresh help-center
aka knowledge refresh --all
```

### knowledge refresh-schedule <source> manual|daily|weekly

```bash
aka knowledge refresh-schedule <source> manual|daily|weekly
```

How often a source is indexed again (a source's Refresh choice).

```bash
aka knowledge refresh-schedule help-center daily
aka knowledge refresh-schedule help-center manual
```

### knowledge test "<question>"

```bash
aka knowledge test "<question>" [--json]
```

The passages a question finds.

```bash
aka knowledge test "How do I reset my password?"
aka knowledge test "What is the refund policy?" --json
```

### knowledge check

```bash
aka knowledge check [--json]
```

Check the setup: embeddings, the index, a test passage written and found, memory written and deleted.

```bash
aka knowledge check
aka knowledge check --json
```

### agent <name> memory

```bash
aka agent <name> memory [accept|dismiss <id> | accept|dismiss --all] [--json]
```

What an agent remembers, and the facts it proposes.

```bash
aka agent support memory
aka agent support memory accept m7
aka agent support memory dismiss --all
```

### tools

```bash
aka tools [--json]
```

Your tool files: kind, needs, used by, what each does, the project it belongs to.

```bash
aka tools
aka tools --json
```

### tools runs-on

```bash
aka tools runs-on [<tool> agentkubeapp|my-server] [--json]
```

Settings › MCP › a gateway tool's Runs on: where each tool your gateway serves runs, or switch one (AgentKubeApp or My server).

```bash
aka tools runs-on
aka tools runs-on lookup-order my-server
aka tools runs-on lookup-order agentkubeapp
```

### skills

```bash
aka skills [--json]
```

Skills: what each is for, the agents using it, when it changed, the project it belongs to; an imported one is tagged with where it came from (Imported · owner/repo @ commit, or Official · @ commit).

```bash
aka skills
aka skills --json
```

### mcp

```bash
aka mcp [--json]
```

MCP servers and their actions.

```bash
aka mcp
aka mcp --json
```

### mcp reconnect

```bash
aka mcp reconnect [server] [--json]
```

Reconnect all: reconnect every MCP server (a name only picks the one to report).

```bash
aka mcp reconnect
aka mcp reconnect github
```

### mcp add <name> (--url <url>

```bash
aka mcp add <name> (--url <url> [--header "<Name>" | --header "<Name: value>" --not-secret] | --command "<command line>")
aka mcp add --demo [--json]
```

+ Add server › Add and connect (streamable-http with --url, stdio with --command), or Add the demo MCP: one more server in .mcp.json, then reconnect. A header is a secret unless you add --not-secret: give its name only, then save its value with aka gateway secrets set.

```bash
aka mcp add --demo
aka mcp add github --url https://mcp.acme.com/mcp --header "Authorization: Bearer"
aka mcp add files --command "npx -y @modelcontextprotocol/server-filesystem ./data"
```

### mcp sign-in <server>

```bash
aka mcp sign-in <server> [--json]
```

Sign in to an MCP server's company, for a server that offers it: opens the company's own page in your browser and waits. The sign-in is kept on your gateway, for every agent in your organization. Owners and Admins. --json gives the link and does not wait.

```bash
aka mcp sign-in producthunt
```

### mcp sign-out <server>

```bash
aka mcp sign-out <server> [--yes] [--json]
```

Sign out of an MCP server's company (asks first): the gateway deletes the sign-in and ends it at the company. Owners and Admins.

```bash
aka mcp sign-out producthunt
aka mcp sign-out producthunt --yes
```

### agent <name> schedules

```bash
aka agent <name> schedules [--json]
```

An agent's schedules as the Schedules card shows them: id, when it runs, active or paused, what it says, next and last run.

```bash
aka agent support schedules
aka agent support schedules --json
```

### agent <name> schedules pause|resume

```bash
aka agent <name> schedules pause|resume [<id>] [--json]
```

A schedule row's Pause or Resume: one schedule (without an id, the agent's only one; with several, the list and the usage).

```bash
aka agent support schedules pause
aka agent support schedules resume 3
```

### skills sources

```bash
aka skills sources [--json]
```

The known skill sources: Official (AgentKubeApp's own repository: skills and tools) first, then Vendors and Third party; with no official repository, a note says so; any other public GitHub link works too.

```bash
aka skills sources
aka skills sources --json
```

### skills browse <url>

```bash
aka skills browse <url> [--search <text>] [--json]
```

A public GitHub repository or folder: the skills found (each folder with a SKILL.md, its name and what it is for) and the versions (the default branch's latest commit and the tags). --search keeps the skills whose name or description has the text (case ignored), the console's search box.

```bash
aka skills browse https://github.com/anthropics/skills
aka skills browse https://github.com/anthropics/skills --search pdf
aka skills browse anthropics/skills --json
```

### skills import <url>

```bash
aka skills import <url> [--skill <name>] [--version <tag or commit>] [--name <name>] [--accept-responsibility] [--json]
```

Import a skill from a public GitHub folder into the organization's skills/<name>/, pinned to a commit: the server's check first (the version, files, licence and security check, nothing written). A third-party skill is imported only with --accept-responsibility (you reviewed the licence and the check and take responsibility; --yes never counts); an Official one needs no flag. The same source again replaces it; another skill of that name needs --name.

```bash
aka skills import https://github.com/anthropics/skills/tree/main/skills/pdf
aka skills import https://github.com/anthropics/skills/tree/main/skills/pdf --version a1b2c3d --accept-responsibility
aka skills import https://github.com/acme/agent-skills --skill pdf --name acme-pdf --accept-responsibility
```

### skills add <name>

```bash
aka skills add <name> --description <text> [--json]
```

+ New skill › Create skill: skills/<name>/SKILL.md with a starter body (a name and a one-line description; an existing skill is not replaced).

```bash
aka skills add explain-charge --description "When a customer asks what a charge on their bill is"
```

### tools import <url>

```bash
aka tools import <url> [--tool <name>] [--version <tag or commit>] [--name <name>] [--json]
```

Import a tool from AgentKubeApp's official repository into tools/<name>/, pinned to a commit: the server's check first, then the import (only the official repository offers tools); your MCP serves it within a few seconds.

```bash
aka tools import https://github.com/agentkubeapp/skills/tree/main/tools/lookup-order
aka tools import https://github.com/agentkubeapp/skills --tool lookup-order --version v1.2.0
```

### tools test <tool>

```bash
aka tools test <tool> [--args '{"name":"value"}'] [--json]
```

Test this tool: run it once.

```bash
aka tools test lookup-order
aka tools test lookup-order --args '{"orderId":"A1001"}'
aka tools test lookup-order --args '{"orderId":"A1001"}' --json
```

### tools save <name>

```bash
aka tools save <name> --description <text> [--kind http|sql|command] [--method <m>] [--url <url>] [--headers "<Name: value>"] [--body <text>] [--pick <path>] [--sql <query>] [--connection <ENV>] [--command <line>] [--inputs '[{"name":"x","type":"string","description":"…","required":true}]'] [--notes <text>] [--json]
```

+ New tool › Save tool: writes tools/<name>/TOOL.md (a tool of that name is replaced); your MCP serves it within a few seconds.

```bash
aka tools save lookup-order --description "Look up an order by id" --kind http --method GET --url https://api.acme.com/orders
aka tools save count-tickets --description "Count open tickets" --kind sql --sql "select count(*) from tickets" --connection DATABASE_URL
aka tools save disk-usage --description "Show disk usage" --kind command --command "df -h"
```

## Quality

### tests

```bash
aka tests [--agent <name>] [--json]
```

Test cases and their last run (passed or failed by the Tests page's rule).

```bash
aka tests
aka tests --agent support
aka tests --agent support --json
```

### tests <case>

```bash
aka tests <case> [<run>] [--json]
```

A test case: its file, agents and history; with a run id, that run's status and checks.

```bash
aka tests refund-request
aka tests refund-request 3
aka tests refund-request --json
```

### agent <name> test

```bash
aka agent <name> test [<case>] [--yes] [--json]
```

Re-run: run a test case on the agent for real; shows the estimated cost and asks y/N first (--yes), then the verdict.

```bash
aka agent support test
aka agent support test refund-request
aka agent support test --yes --json
```

### monitor

```bash
aka monitor [<agent>] [--by-model] [--window 7d|30d|90d|all] [--json]
```

Monitor (this project) over one window (30 days unless --window): all model calls, saved by caching and cache hit; conversations, model cost (the builder included), hand-offs, failed checks, per day, by activity and source, per agent (the builder too), by model and per environment; with an agent, its row; --by-model, the By model table.

```bash
aka monitor
aka monitor support --window 7d
aka monitor support --by-model --window 30d
```

### monitor

```bash
aka monitor --org [--by-project | --by-model] [--window 7d|30d|90d|all] [--json]
```

The organization's view (Owner or Admin): cost by project and the whole organization's By model with each model's share, the most used first.

```bash
aka monitor --org
aka monitor --org --by-project --window 30d
aka monitor --org --by-model --window all
```

### monitor

```bash
aka monitor [<agent>] --by-environment [--json]
```

Conversations, model calls and estimated cost per environment, all time (Go live's numbers per environment); with an agent, that agent's.

```bash
aka monitor --by-environment
aka monitor support --by-environment --json
```

### monitor

```bash
aka monitor --stats [--json]
```

The counted conversations per agent: how many, the last one and by source.

```bash
aka monitor --stats
aka monitor --stats --json
```

## Gateway

### gateway install

```bash
aka gateway install [--image dev|standard|slim] [--sandbox|--no-sandbox] [--port <n>] [--image-tag <local image>] [--name <container>] [--volume <name>] [--network <docker network>]
```

Run your gateway in Docker on this machine, paired with your account, with the server's install command (aka gateway add, then docker run here; dev is the default; the seccomp sandbox for dev when selected; --port is this machine's port for app previews, default 8800).

```bash
aka gateway install
aka gateway install --image standard --sandbox
aka gateway install --port 18003
```

### gateway status

```bash
aka gateway status [--json]
```

Online or offline, version, wire, image, sandbox, tools, and the local container.

```bash
aka gateway status
aka gateway status --json
```

### gateway secrets

```bash
aka gateway secrets [set <NAME> [--confirm-address]] [--name <gateway>] [--json]
```

The keys your agents, tools and channels need, set or missing on your gateway (Settings › Secrets & Credentials); set <NAME> saves a value: typed hidden or piped on stdin, never an argument, and locked on your machine so only your gateway can open it (--name picks the gateway when you have several); --confirm-address: an MCP server has a new address, see it and say yes before its key is sent there.

```bash
aka gateway secrets
aka gateway secrets set STRIPE_API_KEY
aka gateway secrets set MY_CRM_KEY --confirm-address
```

### gateway disconnect

```bash
aka gateway disconnect [<id>] [--yes]
```

Disconnect a paired gateway from your account (its container keeps running until you stop it).

```bash
aka gateway disconnect
aka gateway disconnect gw-7f3a --yes
```

### gateway sandbox

```bash
aka gateway sandbox [set <setting>=<value> …] [--json]
```

Conversation sandbox: its isolation and settings on your online gateway (budget-pct, idle-minutes, call-memory-mb, call-seconds), each within its limits; set saves the ones named.

```bash
aka gateway sandbox
aka gateway sandbox set budget-pct=60 idle-minutes=30
aka gateway sandbox --json
```

### gateway deploy <gateway>

```bash
aka gateway deploy <gateway> --env <env> [--via <provider>] [--to <version>] [--override --reason "<text>"] [--json]
```

Start deploy: the gateway's pipeline for an environment through its provider, which waits for its approvers (Owner, Admin or Release manager; whoever wrote the change can't start prod; an Owner or Admin may override with a reason, audited). A refusal prints its words and exits 1.

```bash
aka gateway deploy acme-prod --env prod
aka gateway deploy acme-prod --env prod --override --reason "Hotfix OPS-311; the only builder on call"
```

### gateway deploys <gateway>

```bash
aka gateway deploys <gateway> [<deploy>] [--watch] [--json]
```

The gateway's deploys, newest first: environment, state, who started it, the override and the provider's run; or one deploy; --watch follows it (the newest without an id) until it is online, failed or refused (exit 1 unless online).

```bash
aka gateway deploys acme-prod
aka gateway deploys acme-prod --json
aka gateway deploys acme-prod dep_121 --watch
```

### gateway update <gateway>

```bash
aka gateway update <gateway> --via <provider> [--to <version>] [--env <env>] [--json]
```

Update the way it was deployed: opens the provider's change (a pull request) that moves the gateway to a version (the latest unless --to); without --via it is the Docker update above.

```bash
aka gateway update acme-prod --via github
aka gateway update acme-prod --via github --to 0.2.2
```

### gateway rollback <gateway>

```bash
aka gateway rollback <gateway> [--via <provider>] [--env <env>] [--json]
```

Roll back: the change (or the commands) that puts the gateway back on the version before its last update.

```bash
aka gateway rollback acme-prod
```

### gateway add

```bash
aka gateway add [--target docker|aci|cloudrun] [--image dev|standard|slim] [--sandbox|--no-sandbox] [--port <n>] [--name <container>] [--volume <name>] [--replace-code <code>] [--out <dir>] [--json]
```

Settings › Execution & Gateway › Add a gateway: a one-time pairing code and the docker run command to run on the gateway's machine (Docker isn't needed here). --port is the port on that machine for app previews (default 8800). --replace-code is an unused code to replace with a new one (the console's Get a new code): the old one stops working and the command keeps its names. --target aci or cloudrun: the az or gcloud commands for Azure Container Instances or a Google Cloud Run worker pool instead, with the update command and the sandbox and storage notes; --out <dir> also saves them as scripts.

```bash
aka gateway add
aka gateway add --image standard --port 18003
aka gateway add --image dev --sandbox --json
aka gateway add --target aci --image standard
aka gateway add --target cloudrun --out ./gateway
```

### gateway add

```bash
aka gateway add --via <provider> --repo <owner/repo> --env <env>,…|all [--branch <branch>] [--folder <dir>] [--target docker|aci|cloudrun] [--image dev|standard|slim] [--name <gateway>] [--no-change] [--json]
```

Add a gateway through a provider (Deployment & Pipelines): the server opens a change (a pull request) with the pipeline files in the repository for each environment (--no-change: the files only), and prints the files, the one-time cloud setup and what to set on the provider; for an Owner or Admin, why a protected environment's setup line is theirs to run. The same route and body as the console's Add a gateway.

```bash
aka gateway add --via github --repo acme/infra --branch main --env dev,prod
aka gateway add --via github --repo acme/infra --env all --target aci
aka gateway add --via github --repo acme/infra --env prod --no-change --json
```

### gateway start

```bash
aka gateway start
```

Start the gateway container.

### gateway stop

```bash
aka gateway stop
```

Stop the gateway container.

### gateway logs

```bash
aka gateway logs [--tail <lines>] [--follow]
```

The gateway container's log.

```bash
aka gateway logs
aka gateway logs --tail 100 --follow
```

### gateway update

```bash
aka gateway update
```

Pull the image again and restart the gateway.

### gateway switch standard|dev

```bash
aka gateway switch standard|dev [--yes]
```

Settings › Execution & Gateway › Switch image: run your gateway on the other image, keeping its pairing and data (sealed as installed); for a gateway aka didn't install, the console's commands to run.

```bash
aka gateway switch standard
aka gateway switch dev --yes
```

### gateway packages

```bash
aka gateway packages [--json | --sbom] | packages remove <id> [--yes] | packages dependencies [auto|approve|off]
```

What is installed on your gateway (tool packages, project dependencies, image built-ins), why, checks and size; remove, the project dependencies setting, and a CycloneDX SBOM (Settings › Execution & Gateway › Installed); a set waiting for approval is decided in the Inbox (aka inbox, aka approve).

```bash
aka gateway packages
aka gateway packages --sbom
aka gateway packages remove pkg-12 --yes
aka gateway packages dependencies approve
```

### gateway tag

```bash
aka gateway tag [--json] | tag <id|name> key=value … [--remove <key>[,<key>]]
```

Your gateways with their tags, or set and remove one gateway's tags (environment, project, any key=value; name= sets the name shown in place of its hostname): the repository's gateways.yaml, as Settings › Execution & Gateway › Edit tags saves it. Pushing tags to the gateway and routing by tag are coming soon.

```bash
aka gateway tag
aka gateway tag cli-dev-gw environment=dev project=cli-a team=payments
aka gateway tag cli-dev-gw --remove team
```

## Release

### env

```bash
aka env [name] [--json]
```

Deploy › 4 · Environments: each environment, where it runs, its runtime's version and connection; or one.

```bash
aka env
aka env staging --json
```

### env define <name>

```bash
aka env define <name> [--target <target>] [--json]
```

+ Define environment on a target (docker unless named); a production one needs the production role.

```bash
aka env define staging
aka env define production --target docker
```

### env delete <name>

```bash
aka env delete <name> [--yes] [--json]
```

Deploy › Environments › Delete: the definition goes, its runtime keeps running (asks first); an environment only reported by its runtime has none to delete.

```bash
aka env delete staging
aka env delete qa2 --yes
```

### env names

```bash
aka env names [--json]
```

Settings › Organization › Environments: the organization's environment names, which are declared and how many runtimes carry each.

```bash
aka env names
aka env names --json
```

### env runtimes

```bash
aka env runtimes [--json]
```

The runtimes that checked in, as Settings › Engine lists them: each one's environment, version, heartbeat and host (the definitions' runtimes first, else every runtime, else the paired gateways).

```bash
aka env runtimes
aka env runtimes --json
```

### cloud-accounts

```bash
aka cloud-accounts [--json]
```

The cloud-account records Deploy reads: provider, account, region, status as given, who added it (records only: nothing connects to a cloud).

```bash
aka cloud-accounts
aka cloud-accounts --json
```

### agent <name> deploy <env>

```bash
aka agent <name> deploy <env>
aka deploy all <env> [--target <target>] [--out <folder>] [--json]
```

Start locally / Deploy to: render the deploy files for a target and environment, save them (out/deploy-<target>-<env>/) and print the command to run; nothing is deployed.

```bash
aka agent support deploy staging
aka deploy all production --target docker --out ./deploy
```

### golive

```bash
aka golive
aka agent <name> golive [--env <name>] [--json]
```

Go live, as the console's rows: one line per environment the gateways are tagged with (its gateway, published or not), the selected environment's embed snippet and hosted chat page, and the Coming soon items; with no gateway tagged with an environment, today's single widget and hosted page.

```bash
aka agent support golive --env production
```

### golive publish <env>

```bash
aka golive publish <env> [--agent <name>] [--hosted-page on|off] [--json]
```

Go live › an environment's Publish / Update: the widget on in the project's golive/<env>.yaml, with the agent (else as the file had it; none: every agent of the project) and the hosted chat page on or off; the environment's runtime enforces it. An environment whose gateway is tagged approval: yes is not published (Request approval is coming soon).

```bash
aka golive publish dev --agent support
aka golive publish prod --hosted-page off
```

### golive unpublish <env>

```bash
aka golive unpublish <env> [--json]
```

Go live › an environment's Unpublish: the widget and the hosted chat page off in the project's golive/<env>.yaml (the file and its agents stay).

```bash
aka golive unpublish dev
```

### agent <name> promote <env>

```bash
aka agent <name> promote <env>
```

Promote with diff and approvals. *(not available yet)*

```bash
aka agent support promote production
```

### agent <name> rollback <env>

```bash
aka agent <name> rollback <env>
```

Roll back. *(not available yet)*

```bash
aka agent support rollback production
```

### cloud-accounts add azure|aws|gcp <account>

```bash
aka cloud-accounts add azure|aws|gcp <account> [--region <region>] [--status <status>] [--secret-ref <reference>] [--json]
```

Add a cloud-account record Deploy reads (records only: no credential, a secret is named by its reference such as ${AZURE_CLIENT_SECRET}; Deploy write).

```bash
aka cloud-accounts add azure Contoso-Prod --region westeurope
aka cloud-accounts add aws 123456789012 --region us-east-1 --status pending
```

### cloud-accounts remove <id>

```bash
aka cloud-accounts remove <id> [--yes] [--json]
```

Remove a cloud-account record (Deploy delete; asks first).

```bash
aka cloud-accounts remove ca_1
aka cloud-accounts remove ca_1 --yes
```

### env protect <name>

```bash
aka env protect <name> [--json]
```

Turn on Protected for an environment: updates and pairing codes there need Owner, Admin or Release manager (Start deploy needs them on every environment). Owner or Admin turns it on; on by default for prod, production, prd and live; audited.

```bash
aka env protect staging
```

### env unprotect <name>

```bash
aka env unprotect <name> [--yes] [--json]
```

Turn off Protected for an environment (the Owner only; asks first; audited).

```bash
aka env unprotect staging
aka env unprotect staging --yes
```

### alm

```bash
aka alm [--json]
```

Settings › Deployment & Pipelines: the organization's ALM providers (deploy with GitHub, …), each connected or not, the account it reaches, its permissions and what it deploys to.

```bash
aka alm
aka alm --json
```

### alm connect <provider>

```bash
aka alm connect <provider> [--json]
```

Connect a provider: opens its page in the browser (install AgentKube or accept its new permissions) and waits until it shows connected.

```bash
aka alm connect github
```

### alm disconnect <provider>

```bash
aka alm disconnect <provider> [--yes] [--json]
```

Disconnect a provider from the organization: it stops deploys through it only (Owner, Admin; asks first; audited).

```bash
aka alm disconnect github
aka alm disconnect github --yes
```

### github link

```bash
aka github link [--json]
```

Link your GitHub account once: opens GitHub's sign-in in the browser (signed in to AgentKube.app as you) and waits until it shows linked. The sign-in only reads your GitHub user id and username, then the token is discarded; audited.

```bash
aka github link
```

### github status

```bash
aka github status [--member <email>] [--json]
```

Profile › Link GitHub: the GitHub account linked to yours (identity only), or how to link it. Starting a deploy to a protected environment needs it. With --member, an Owner or Admin sees a member's (Settings › Users & Groups).

```bash
aka github status
aka github status --member sam@acme.com --json
```

### github unlink

```bash
aka github unlink [--member <email>] [--yes] [--json]
```

Unlink your GitHub account (deploys to protected environments then need it again); with --member, an Owner or Admin removes a member's link. Asks first; audited.

```bash
aka github unlink
aka github unlink --member sam@acme.com --yes
```

### audit export

```bash
aka audit export --out <file.xlsx> [--from <time>] [--to <time>] [--actor <email>] [--action <action>] [--gateway <gateway>] [--project <project>]
```

Export to Excel (the main form): the audit records the filters select, saved as an .xlsx file (Owner, Admin); aka audit --export xlsx --out <file> is the same.

```bash
aka audit export --out audit.xlsx
aka audit export --out deploys.xlsx --action gateway.deploy.started
```

## Team

### members

```bash
aka members [--json]
```

Members and invitations.

```bash
aka members
aka members --json
```

### members invite <email>

```bash
aka members invite <email> --role <role>
aka members invite --file <list.csv> [--role <default>]
```

Invite someone to the workspace, or a list (one per line: email, role; a CSV or cells pasted from Excel).

```bash
aka members invite ana@acme.com --role builder
aka members invite ana@acme.com --role admin
aka members invite --file people.csv --role developer
```

### members remove <email>

```bash
aka members remove <email> [--yes] [--json]
```

Remove a member, or withdraw an invitation (asks first).

```bash
aka members remove ana@acme.com
aka members remove ana@acme.com --yes
```

### members role <email> <role>[,<role>…]

```bash
aka members role <email> <role>[,<role>…] [--env <env>,…|all] [--json]
```

Set a member's (or an invitation's) organization roles; --env limits them to those environments (all: every environment).

```bash
aka members role ana@acme.com builder
aka members role ana@acme.com builder,reviewer
aka members role priya@acme.com release-manager --env prod
```

### groups

```bash
aka groups [--json]
```

The organization's groups: members and default roles.

```bash
aka groups
aka groups --json
```

### groups create <name>

```bash
aka groups create <name> --role <role>[,<role>…] [--members <email>,… | --members-from entra:<id>] [--env <env>,…|all] [--json]
```

A new group with default roles for every project (--env: in those environments only; all: every environment). With --members-from, linked to a directory group an Owner allowed (aka sso groups): its members come from there, synced every 15 minutes and at each sign-in, and are read only here; --role is then optional (without it the group gives roles only on the projects it is added to).

```bash
aka groups create support-team --role reviewer
aka groups create support-team --role builder,reviewer --members ana@acme.com,bo@acme.com
aka groups create Approvers --members-from entra:4f1c2b7e-0000-4000-8000-000000000001
```

### groups delete <id>

```bash
aka groups delete <id> [--yes] [--json]
```

Delete a group; its members lose the roles it gives (asks first).

```bash
aka groups delete g1
aka groups delete g1 --yes
```

### groups add <id> <email>

```bash
aka groups add <id> <email> [--json]
```

Add a person to a group.

```bash
aka groups add g1 ana@acme.com
```

### groups remove <id> <email>

```bash
aka groups remove <id> <email> [--json]
```

Take a person out of a group.

```bash
aka groups remove g1 ana@acme.com
```

### groups link <id> entra:<id>|off

```bash
aka groups link <id> entra:<id>|off [--json]
```

Link a group to an Owner-allowed directory group (its members are then synced and read only), or unlink it with off (the members stay, typed from now on); audited.

```bash
aka groups link approvers entra:4f1c2b7e-0000-4000-8000-000000000001
aka groups link approvers off
```

### groups sync

```bash
aka groups sync [<id>] [--json]
```

The linked groups (or one) take their directory group's members now, people added and removed (it also runs every 15 minutes and at each sign-in); each change is audited.

```bash
aka groups sync
aka groups sync approvers --json
```

### groups role <id> <role>[,<role>…]

```bash
aka groups role <id> <role>[,<role>…] [--env <env>,…|all] [--json]
```

Set a group's default roles; --env limits them to those environments (all: every environment).

```bash
aka groups role g1 release-manager --env prod
aka groups role g1 builder --env all
```

### roles

```bash
aka roles [<email>] [--json]
```

What every role can do; with an email, that person's roles and where they come from.

```bash
aka roles
aka roles ana@acme.com
aka roles --json
```

### teams

```bash
aka teams [--json]
```

The hand-off teams: name, pick, hours, members, where they receive hand-offs, the agents handing off to each.

```bash
aka teams
aka teams --json
```

### teams add <id>

```bash
aka teams add <id> [--name <name>] [--members <email>,…] [--channels chat,email,teams] [--email <address>] [--hours "<hours>"] [--pick queue|round-robin] [--members-from <directory>:<group id>|off] [--json]
```

The Hand-off teams form's Save: a new team, or the team with this id edited (the flags change only what they name). --members-from links the team to a directory group an Owner allowed (aka sso groups): its members then come from the group at each sync, not typed; off removes the link and keeps the members it has as typed ones.

```bash
aka teams add tier1
aka teams add tier1 --name "Tier 1 Support" --members ana@acme.com --channels chat,email
aka teams add tier1 --email support@acme.com --hours "Mon-Fri 9-17" --pick round-robin
aka teams add approvers --members-from entra:99999999-8888-7777-6666-555555555555
```

### teams notify <id>

```bash
aka teams notify <id> [teams [<webhook url> | off]] [--json]
```

A team's channel settings, write-only (Microsoft Teams: the Workflows webhook each new Inbox item is posted to as a card); setting one adds the channel to the team, off removes both; without a url it is asked.

```bash
aka teams notify tier1
aka teams notify tier1 teams
aka teams notify tier1 teams off
```

### teams members <id>

```bash
aka teams members <id> [set|add|remove <email>,… | from <directory>:<group id>|off] [--json]
```

A team's members; set replaces them, add and remove change them (a team with members_from takes its members from its directory group instead). from links the team to a directory group an Owner allowed (its members come from the group at each sync); from off removes the link and keeps the members it has as typed ones.

```bash
aka teams members tier1
aka teams members tier1 set ana@acme.com,bo@acme.com
aka teams members tier1 add cy@acme.com
aka teams members tier1 remove bo@acme.com --json
aka teams members approvers from entra:99999999-8888-7777-6666-555555555555
aka teams members approvers from off
```

### teams sync

```bash
aka teams sync [--json]
```

The teams with members_from: <provider>:<group> take their members from the directory now (it also runs every 15 minutes); each change is audited.

```bash
aka teams sync
aka teams sync --json
```

### teams remove <id>

```bash
aka teams remove <id> [--yes] [--json]
```

The form's Remove: agents that hand off to it land in the unassigned queue (asks first).

```bash
aka teams remove tier1
aka teams remove tier1 --yes
```

### teams bot

```bash
aka teams bot [show | set --app-id <Microsoft App ID> [--tenant <tenant id>] | remove [--yes]] [--json]
```

The Microsoft Teams bot that posts Inbox items with Approve / Request changes to a Teams conversation linked with "link <team id>" (its app password is asked, never shown again).

```bash
aka teams bot
aka teams bot set --app-id 00000000-0000-0000-0000-000000000000 --tenant 11111111-1111-1111-1111-111111111111
aka teams bot remove --yes
```

### sso

```bash
aka sso [--json]
```

The organization's single sign-on settings (the client secret is never shown).

```bash
aka sso
aka sso --json
```

### sso set

```bash
aka sso set [--provider entra|oidc] [--tenant <id>] [--issuer <url>] [--client-id <id>] [--client-secret-file <path>] [--domains <domain>,…] [--require on|off] [--join on|off] [--default-role <role>|none] [--groups-claim <claim>] [--json]
```

Set up or change single sign-on, an Owner only (only what the flags name changes); the client secret is read from a file or $AKA_SSO_CLIENT_SECRET, never typed; --require on: members sign in only this way (Owners keep their other sign-in); --default-role none: people who join this way get no organization role, only their groups' project roles.

```bash
aka sso set --provider entra --tenant 72f988bf-86f1-41af-91ab-2d7cd011db47 --client-id 0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b --client-secret-file ./entra-secret.txt --domains acme.com
aka sso set --provider oidc --issuer https://login.acme.com --client-id agentkube --domains acme.com
aka sso set --require on
aka sso set --join off --default-role viewer
aka sso set --join on --default-role none
```

### sso groups

```bash
aka sso groups [add|remove <group id>] [--json]
```

The directory groups whose members may fill teams (a team's --members-from, teams.yaml members_from): an Owner adds or removes them; the sync refuses any other group. A group added by its id gets its name from the directory (as the console's search shows it).

```bash
aka sso groups
aka sso groups add 99999999-8888-7777-6666-555555555555
aka sso groups remove entra:99999999-8888-7777-6666-555555555555
```

### sso trusted-apps

```bash
aka sso trusted-apps [--json]
```

The apps whose sign-in tokens the embedded builder takes (single sign-on pass-through): a token from the organization's identity provider, issued for one of these apps (its audience), is swapped for a 15-minute builder token.

```bash
aka sso trusted-apps
```

### sso test

```bash
aka sso test [--json]
```

Check single sign-on with the provider (an Owner; at most 5 a minute): discovery, signing keys, the client secret, and the directory (group members).

```bash
aka sso test
```

### sso steps

```bash
aka sso steps [--provider <id>] [--json]
```

How to set up single sign-on with a provider (default entra; today only Microsoft Entra ID has steps), step by step, with this deployment's redirect URI (as the console's Set up panel); the values to copy (the redirect URI, the permission's name) are in blue, and --json lists them in each step's copy.

```bash
aka sso steps
aka sso steps --json
```

### sso remove

```bash
aka sso remove [--yes] [--json]
```

Turn single sign-on off, an Owner only: its settings, client secret and members' links to it are removed (asks first).

```bash
aka sso remove
aka sso remove --yes
```

### sso groups search <name>

```bash
aka sso groups search <name> [--json]
```

Find the directory's security groups by name (an Owner), to add one: their names, ids and whether they are listed.

```bash
aka sso groups search approvers
```

### sso trusted-apps add <app>

```bash
aka sso trusted-apps add <app> [--json]
```

Trust an app (its application/client id): an Owner only.

```bash
aka sso trusted-apps add 6f1c2a9e-1111-4222-8333-944455556666
```

### sso trusted-apps remove <app>

```bash
aka sso trusted-apps remove <app> [--yes] [--json]
```

Stop trusting an app (asks first): an Owner only.

```bash
aka sso trusted-apps remove 6f1c2a9e-1111-4222-8333-944455556666 --yes
```

### copies

```bash
aka copies [--agent <agent>] [--json]
```

The project's copies of organization items: "Copied from org · commit …", edited or up to date, Update available.

```bash
aka copies
aka copies --agent support
```

### copies copy <skill|tool|step> <name>

```bash
aka copies copy <skill|tool|step> <name> [--json]
```

Copy into project: the organization's item copied into the current project, with the commit it came from.

```bash
aka copies copy skill refunds
aka copies copy tool lookup-order
```

### copies changes <skill|tool|step> <name>

```bash
aka copies changes <skill|tool|step> <name> [--json]
```

See changes: the organization's changes and this project's, conflicts numbered.

```bash
aka copies changes skill refunds
aka copies changes tool lookup-order --json
```

### copies take <skill|tool|step> <name>

```bash
aka copies take <skill|tool|step> <name> [--resolve <file>#<n>=org|project,…] [--json]
```

Take org update (the conflicts picked first: Keep this project's or Use the org's).

```bash
aka copies take skill refunds
aka copies take skill refunds --resolve SKILL.md#1=org
```

### copies keep <skill|tool|step> <name>

```bash
aka copies keep <skill|tool|step> <name> [--json]
```

Keep mine: the project's files stay; the update is no longer offered.

```bash
aka copies keep skill refunds
aka copies keep step greet
```

### keys

```bash
aka keys [--json]
```

API keys (their secrets are never shown).

```bash
aka keys
aka keys --json
```

### keys create

```bash
aka keys create [--label <label>] [--scope widget,mcp,api,builder|all|full] [--expires <days>] [--agent <agent>,…] [--team <team>,…] [--yes] [--json]
```

Create key: the new key is printed once, as the console shows it once (widget unless scopes are named; no agents = all). --team (an api key): the hand-off teams whose members the key may read and change (GET|PUT|PATCH /api/teams/:id/members), only those. A builder key is for the embedded builder (its key attribute): the builder chat and what it reads, nothing else; an api key never reaches the builder. --scope all is widget, mcp, api and builder, after a warning (y/N). --scope full is full access, everything an Owner can do except manage API keys: an Owner only, for every agent, expiring after --expires days (90 unless given, at most 365), after a warning (y/N).

```bash
aka keys create
aka keys create --label website --scope widget
aka keys create --label backend --scope api,mcp --agent support
aka keys create --label approver-sync --scope api --team tier1,billing
aka keys create --label embedded-builder --scope builder
aka keys create --label everything --scope all --yes
aka keys create --label ops --scope full --expires 30
```

### keys origins

```bash
aka keys origins [--json]
```

Domain restrictions: the origins that may embed the widget, and whether the check is on.

```bash
aka keys origins
aka keys origins --json
```

### keys embed

```bash
aka keys embed [on [--yes] | off] [--json]
```

Embed the builder (<agent-builder>) on other sites: whether it is on, its public key (pk_…, safe in a page), the allowed origins it answers (aka keys origins) and its runtime address; on makes the public key and lets those origins show the builder to people who sign in (asks first), off stops it; on and off are an Owner's.

```bash
aka keys embed
aka keys embed on --yes
aka keys embed off
```

### keys revoke <label>|<id>

```bash
aka keys revoke <label>|<id> [--yes] [--json]
```

Revoke a key: sites using it stop working (asks first).

```bash
aka keys revoke website
aka keys revoke website --yes
```

### keys builder-signin <label>|<id> on|off

```bash
aka keys builder-signin <label>|<id> on|off [--json]
```

Whether an api or full key may sign people in to the embedded builder (mint builder tokens: aka keys token <email> --audience builder, POST /api/widget/tokens). Off by default; an Owner only. The person then acts with their own role, never as an Owner or Admin (a key cannot sign those in), only within the key's agents, and what they change is recorded as "<email> via API key <key id>". Turning it off ends the key's builder tokens at once.

```bash
aka keys builder-signin backend on
aka keys builder-signin k_0123456789ab off
```

### keys token <email>

```bash
aka keys token <email> [--agent <agent>,…] [--ttl <minutes>] [--audience widget|builder] [--json]
```

A widget token for one signed-in user of your site: short-lived (5 to 15 minutes, 10 unless --ttl), signed by the runtime, printed once. The page passes it to the widget (data-token, or AgentKube.identify(token) to refresh); the conversation then carries that user, and the widget's Inbox acts as them. Signed in as a person (Go live write), you mint one for your own email only (to try the widget as yourself); a token for any other user needs an api key, which your server uses (POST /api/widget/tokens, SDK widgetToken()). Every use checks again: the minting key not revoked, and you (or a member a key minted it for) still a member. --audience builder: a token for the embedded builder instead (token="…" on <agent-builder>; it opens the builder only, as that person with their own role); a widget token is refused by the builder and a builder token by the widget.

```bash
aka keys token you@acme.com
aka keys token you@acme.com --agent events-desk --ttl 15
aka keys token you@acme.com --audience builder
aka keys token you@acme.com --json
```

### keys origins add <origin>

```bash
aka keys origins add <origin> [--json]
```

Add origin (an Owner only; https:// is added when there is no scheme; one already allowed is refused). The embedded builder takes exact origins only (https://host[:port], or http://localhost for local development); a https://*.x pattern is for the widget.

```bash
aka keys origins add https://www.acme.com
```

### keys origins remove <origin>

```bash
aka keys origins remove <origin> [--json]
```

Remove origin (an Owner only).

```bash
aka keys origins remove https://www.acme.com
```

### keys embed rotate

```bash
aka keys embed rotate [--yes] [--json]
```

A new public key for the embedded builder (an Owner only, asks first): pages with the old key stop showing the builder and every builder token made with it stops at once.

```bash
aka keys embed rotate
aka keys embed rotate --yes
```

### keys embed snippet

```bash
aka keys embed snippet [--agent <agent>] [--json]
```

The <agent-builder> snippet for your site: builder.js from this runtime (hosted: /builder/<org>) and your public key (pk="pk_…", never an API key). Each person signs in (the builder's Sign in button, your app's single sign-on token in token="…", or a builder token your server mints: aka keys token <email> --audience builder) and acts with their own role.

```bash
aka keys embed snippet
aka keys embed snippet --agent intake-desk
```

### keys origins enforce on|off

```bash
aka keys origins enforce on|off [--yes] [--json]
```

The Disable domain restrictions switch (an Owner only): off lets any site with a key embed your agents (asks first).

```bash
aka keys origins enforce on
aka keys origins enforce off --yes
```

### audit

```bash
aka audit [n] [--from <time>] [--to <time>] [--actor <email>] [--action <action>] [--gateway <gateway>] [--project <project>] [--cursor <cursor>] [--export xlsx --out <file>] [--json]
```

Audit log (Owner, Admin): the last n audit records, newest first: who, the action, from which surface (console, CLI, SDK, GitHub), where and the reason; filtered as the console's Audit log; --export xlsx --out is the same as aka audit export, the main form.

```bash
aka audit
aka audit 50
aka audit --action gateway.deploy.override --from 2026-12-01
aka audit --gateway acme-prod --export xlsx --out audit.xlsx
```

## Policy

### policy

```bash
aka policy [--json]
```

The signed roles policy: version, signed, status, source, alert, and its matrix.

```bash
aka policy
aka policy --json
```

### policy sync

```bash
aka policy sync [--json]
```

Sync now: the latest signed policy from AgentKubeApp (Owner, Admin).

```bash
aka policy sync
aka policy sync --json
```

### policy import <file>

```bash
aka policy import <file> [--json]
```

Import signed policy: a signed roles.md, as it is (Owner).

```bash
aka policy import policy.yaml
aka policy import policy.yaml --json
```

### policy pending

```bash
aka policy pending [--json]
```

Grant changes made outside AgentKubeApp, waiting for an Owner (Owner, Admin).

```bash
aka policy pending
aka policy pending --json
```

### policy approve <id>

```bash
aka policy approve <id> [--json]
```

Approve a pending grant change (Owner).

```bash
aka policy approve 42
```

### policy scheduled

```bash
aka policy scheduled [--json]
```

Owner changes made during a recovery, waiting 24 hours (Owner, Admin).

```bash
aka policy scheduled
aka policy scheduled --json
```

### policy cancel <id>

```bash
aka policy cancel <id> [--yes] [--json]
```

Cancel a scheduled Owner change (Owner; asks first).

```bash
aka policy cancel 42
aka policy cancel 42 --yes
```

### policy recover

```bash
aka policy recover [--file <token file>] [--json]
```

Break-glass recovery: a recovery contact's AgentKubeApp-signed recovery token makes you a temporary Owner for team and owner management until it expires (once per token); the token is read from a file or asked, never taken as an argument.

```bash
aka policy recover
aka policy recover --file recovery-token.txt
```

### policy recovery-contacts

```bash
aka policy recovery-contacts [set <email>[,<email>] | clear] [--yes] [--json]
```

The organization's 1–2 recovery contacts, carried in its licences (hosted, an Owner only); set replaces them, clear removes them (asks first).

```bash
aka policy recovery-contacts
aka policy recovery-contacts set ana@acme.com,bo@acme.com
aka policy recovery-contacts clear --yes
```

### policy reject <id>

```bash
aka policy reject <id> [--json]
```

Reject a pending grant change: the last applied file is written back (Owner).

```bash
aka policy reject 42
```

### policy recover end

```bash
aka policy recover end [--yes] [--json]
```

End the recovery early (the temporary Owner, or an Owner; asks first).

```bash
aka policy recover end
aka policy recover end --yes
```

## More

### completion bash|zsh|fish

```bash
aka completion bash|zsh|fish
```

Print a shell completion script (Tab completes commands, agent and project names, flags).

```bash
aka completion zsh >> ~/.zshrc
aka completion bash >> ~/.bashrc
aka completion fish > ~/.config/fish/completions/aka.fish
```

### memory

```bash
aka memory [accept|dismiss --all] [--json]
```

Settings › Memory: every agent's pending proposals and facts; Accept all / Dismiss all.

```bash
aka memory
aka memory accept --all
aka memory dismiss --all
```

## Related

- [CLI quickstart](../start/cli-quickstart.md)
- [Agent file format](agent-file-format.md)
- [Troubleshooting](troubleshooting.md)
