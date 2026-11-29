# Quick start: build and run agents from your terminal

This guide takes you from a fresh download to a working agent, using only the terminal:
1. get the code and install the `aka` command;
2. sign up;
3. build an agent;
4. talk to it.

The `aka` command is a thin client: your agents are built and run by AgentKubeApp's service, and the CLI sends your
requests and shows the answers. Today the CLI works in **Cloud mode**: your agents and conversations are kept in your
AgentKubeApp workspace, where you can also open them in the console at [agentkube.app](https://agentkube.app).

## What you need

- **Node.js 20 or later** and **git**.
- **A web browser**, to sign up and to add your model key. The CLI opens it for you.
- **A model key** from your AI provider (for example Anthropic, OpenAI or Google), so your agents can answer.
  - Building an agent uses AgentKubeApp's builder.
  - Running your own agents uses your key.

## 1. Install `aka`

The quickest way is one line:

```bash
curl -fsSL https://agentkube.app/install.sh | sh
```

![Installing aka: the AgentKube.app header and three steps](../assets/cli/install.png)

`curl -fsSL` downloads the installer quietly and stops on an error page instead of running it; `| sh` runs it. It
checks Node.js, installs the CLI into a folder you own, and adds it to your PATH. It never needs `sudo`, and you can run
it again to update.

Or, from the source code:

```bash
git clone https://github.com/AgentKube-app/agentkubeapp.git
cd agentkubeapp
sh scripts/install-cli.sh
```

The script installs the dependencies, builds the packages and links the `aka` command (also available as
`agentkubeapp`) into a folder you own, `~/.npm-global/bin`. It never needs `sudo`. At the end it prints one line to
add to your shell profile, for example:

```bash
export PATH="$HOME/.npm-global/bin:$PATH"
```

Add it to `~/.profile`, `~/.bashrc` or `~/.zshrc`, open a new terminal, and check:

```bash
aka help
```

`aka help` lists every command. Commands marked "not available yet" are coming in a later version.

Type `aka` on its own to open the app: the AgentKube.app header stays at the top, you type commands without the `aka`
prefix, and the results scroll underneath. `/help` lists the commands and `/exit` leaves.

![The aka app](../assets/cli/app.png)

## 2. Sign up

```bash
aka signup
```

1. Your browser opens on the AgentKubeApp sign-up page.
2. Sign up there as you would on the website.
3. When your account is ready, the page hands you back to the terminal:

```text
Signed in as you@example.com (your-workspace).
```

The CLI waits up to 10 minutes. If your account needs approval first, the CLI says so; once you're approved, run:

```bash
aka login
```

The CLI keeps its sign-in in `~/.agentkubeapp/` on your computer:
- a key pair, whose private key never leaves your computer;
- a token tied to that key.

Every request is signed with the key, so a copied token alone is not enough to act as you.

Check where you are:

```bash
aka status
```

## 3. Add your model key

```bash
aka connect models
```

This opens **Settings › Models and providers** in your browser. Add your provider and paste your key there. Keys are
entered in the browser, never in the terminal.

If you skip this step, running an agent ends with:

```text
No model is set up for your account yet. Add your model key in Settings › Models and providers: run `aka connect models` (opens it in your browser).
```

## 4. Create a project

```bash
aka new project "My first project"
```

The CLI asks for the name of the project's first agent:

```text
First agent name: hours-bot
Created project my-first-project.
```

You can also give the name directly: `aka new project "My first project" --agent hours-bot`.

## 5. Build an agent

Describe what the agent should do:

```bash
aka build hours-bot "Answers questions about our opening hours: Mon-Fri 9-5, closed weekends"
```

If you leave out the name, the CLI asks for it. The builder works the same way as the Build chat in the console:
1. **It plays back what it will build:** the structure, a summary and suggested guardrails. Reply to confirm, or say
   what to change.
2. **It proposes the files** and asks you to apply them:

   ```text
   Proposed: agents/hours-bot/hours.md, agents/hours-bot.md
   Apply all? (y/n) y
   Created agents/hours-bot/hours.md, agents/hours-bot.md
   ```

3. **Keep chatting** to change anything. Press Enter on an empty line, or Ctrl-D, to finish.

Run `aka build` with an existing agent's name to change that agent.

## 6. Talk to your agent

Ask it one question:

```bash
aka hours-bot run "Are you open on Saturday?"
```

Or have a conversation:

```bash
aka hours-bot chat
```

```text
Chatting with hours-bot. Ctrl-C stops a turn; an empty line or Ctrl-D ends.
you> When are you open?
```

![Chatting with an agent in aka](../assets/cli/chat.png)

The bar under the input shows the conversation's settings and its cost so far, as in the console. Type `/` for the chat
commands:

| Command | What it does |
|---|---|
| `/model` | Choose the model for this conversation |
| `/complexity`, `/mode` | Low, standard or high; auto, manual (approve each tool) or plan |
| `/test` | Test mode on or off (test conversations aren't counted) |
| `/files` | Save the files the agent makes to `./out/`: ask, always or never |
| `/attach <file>` | Send a file with your next message |
| `/context` | What the model sees, and what the conversation has cost |
| `/clear`, `/stop`, `/new`, `/exit` | Clear, stop the running turn, start over, leave |

When the agent wants to use a tool that needs your OK, the CLI shows what it will do and asks `Approve? (y/n)`.
`aka <agent> run "…" --json` prints the answer as JSON, for scripts.

`aka agents` lists your agents.

## 7. Other commands

| Command | What it does |
|---|---|
| `aka status`, `aka whoami` | Who you are signed in as, your projects and agents, and what's waiting on you |
| `aka models`, `aka models test <provider>` | Your providers, keys and models; check one answers |
| `aka config` | Local settings: server, current project, colour |
| `aka projects`, `aka project <name>` | List or show projects |
| `aka agents`, `aka <agent> show`, `aka <agent> delete` | List agents, show one's steps, delete one |
| `aka conversations`, `aka conversation <id>` | Past conversations |
| `aka tests` | An agent's test cases and their last results |
| `aka knowledge`, `aka knowledge add <file>`, `aka knowledge test "<question>"` | Knowledge sources, upload, try a question |
| `aka knowledge refresh <source>` | Re-index a knowledge source |
| `aka <agent> memory`, `… accept <id>`, `… dismiss <id>` | What an agent remembers, and its proposals |
| `aka tools`, `aka tools test <tool>`, `aka skills`, `aka mcp` | Tools, skills and MCP servers |
| `aka schedule <agent> pause` / `resume` | Pause or resume an agent's schedules |
| `aka inbox`, `aka pick <id>` | Hand-offs waiting for your team; take one |
| `aka approve <id>`, `aka changes <id> <note>` | Approve an item, or ask for changes |
| `aka gateway install`, `status`, `start`, `stop`, `logs`, `update` | Run your gateway in Docker on your machine, next to your data |
| `aka connect <service>` | Open the console to connect a service; secrets are entered in the browser |
| `aka env` | Your environments |
| `aka members`, `aka keys` | Your team and API keys |
| `aka logout` | Sign out: the token is revoked and removed from this computer |

Listing commands take `--json` for scripts. `aka test`, `aka deploy`, `aka promote`, `aka rollback`, `aka notify`,
`aka audit` and the project requirements and team commands say "not available yet" for now.

**Exit codes, for scripts:**
- `0`: success;
- `1`: an error;
- `2`: a usage mistake, or a command that isn't available yet.

## Where your agents live

In Cloud mode, your agents and conversations are kept in your AgentKubeApp workspace. You can open the same agents in
the console, and you can connect your own GitHub repository to keep the agent files in your repository.

A **Local mode** is planned, where your agents run with your model and your data on your own machine. This
repository's [connector](../guides/connect-gateway.md) already runs your agents' tools next to your data.

## Troubleshooting

| You see | Do this |
|---|---|
| `aka: command not found` | Add the `export PATH=…` line that `install-cli.sh` printed to your shell profile, then open a new terminal |
| The browser doesn't open during sign-up | Open the address the CLI prints after "If it does not open, go to:" |
| "No model is set up for your account yet" | Run `aka connect models` and add your model key |
| `Error 404: agent "…" not found` | Check the name with `aka agents`, or build it with `aka build <name>` |
| You waited for approval and the CLI stopped | Run `aka login` once your account is approved |
