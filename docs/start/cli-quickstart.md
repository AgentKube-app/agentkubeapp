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

### Run `aka` in a container

*Available after the first release.* The image is not published yet.

If you have Docker or Podman and would rather not install Node.js, run `aka` from the `agentkubeapp/cli` image. The
image carries a small `aka` script that starts the container for you; copy it into a folder on your PATH:

```bash
mkdir -p ~/.local/bin
docker run --rm --entrypoint cat agentkubeapp/cli:0.1.0 /usr/local/share/aka/aka > ~/.local/bin/aka
chmod +x ~/.local/bin/aka
aka help
```

Each `aka` command then runs in a fresh container (with `docker`, or `podman` when Docker is not installed). It keeps
your sign-in in a volume named `aka-home` and works on the current folder, mounted at `/work`. The container runs as an
unprivileged user, so rootless Podman works too.

You can also build the image yourself from the source code (from the `agentkubeapp` folder):

```bash
docker build -f containers/cli/Containerfile -t agentkubeapp/cli:0.1.0 .
```

**Signing in from the container.** `aka signup` and `aka login` print a link, because the container can't open your
browser: open it and sign in. The browser then comes back to `http://127.0.0.1:47100/callback`, a port the `aka`
script opens on your own machine only (127.0.0.1), and only while `login` or `signup` waits. If port 47100 is taken,
pick another: `AKA_LOGIN_PORT=47101 aka login`.

`aka help` lists every command, and `aka help <command>` shows one with examples (for example `aka help agent`).
Commands marked "not available yet" are coming in a later version. The full list is the
[CLI reference](../reference/cli.md).

Two ways to run the same commands: type `aka` to open the home and run commands inside it, or run `aka agents`
straight from your shell for a one-off.

- **The home** (`aka` on its own): the AgentKube.app header stays at the top, you type commands without the `aka`
  prefix (`agents`, `agent support show`, `inbox`), and the results scroll underneath. Every command also works with a
  `/` in front (`/agents`, `/inbox`); `/` or `/help` lists the commands and `/exit` leaves. `aka agent <name> chat` opens the home with the chat in it.
- **The shell** (`aka agents`): one command, its result, and you are back at your prompt. Use this for scripts too
  (`--json`, `--plain`, pipes), which always get plain output.

![The aka home: the header, a command run inside it, the input box](../assets/cli/app.png)

## 2. Sign up

```bash
aka signup
```

1. Your browser opens on the AgentKubeApp sign-up page.
2. Sign up there as you would on the website.
3. When your account is ready, the page hands you back to the terminal:

```text
Signed in as you@example.com (your-workspace)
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
No model is set up for your account yet.
  Add your key: aka connect models (opens Settings › Models and providers)
```

## 4. Create a project

```bash
aka project new "My first project"
```

The CLI asks for the name of the project's first agent. Enter takes the suggested name, `-` leaves it out:

```text
First agent name [my-first-project] (- for none): hours-bot
Created project my-first-project
Project: my-first-project for every command (--project overrides it)

Next: build its first agent: aka agent new hours-bot "What it should do"
```

You can also give the name directly, `aka project new "My first project" --agent hours-bot`, or leave it out with
`--no-agent`. The new project becomes the current one.

## 5. Build an agent

Describe what the agent should do:

```bash
aka agent new hours-bot "Answers questions about our opening hours: Mon-Fri 9-5, closed weekends"
```

If you leave out the name, the CLI asks for it. The builder works the same way as the Build chat in the console:
1. **It plays back what it will build:** the structure, a summary and suggested guardrails. Reply to confirm, or say
   what to change.
2. **It proposes the files** and asks you to apply them (`d` shows the changes first):

   ```text
   Builder › Proposed files:
     + agents/hours-bot.md   new

     Apply all? (y/n · d to see the changes) y
     Created agents/hours-bot.md
   ```

3. **Keep chatting** to change anything. Press Enter on an empty line, or Ctrl-D, to finish.

`--yes` applies the proposals without asking. To change an agent that exists, run `aka agent hours-bot edit`.

## 6. Talk to your agent

Ask it one question:

```bash
aka agent hours-bot run "Are you open on Saturday?"
```

Or have a conversation:

```bash
aka agent hours-bot chat
```

```text
● hours-bot  · Members · CLI · new conversation · / for commands · Ctrl-C stops a turn · an empty line or Ctrl-D ends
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
`aka agent <name> run "…" --json` prints the answer as JSON, for scripts.

`aka agents` lists your agents, and `aka agent hours-bot` shows one's steps.

## 7. Other commands

| Command | What it does |
|---|---|
| `aka status`, `aka whoami` | Who you are signed in as, your projects and agents, and what's waiting on you |
| `aka models`, `aka models test <provider>` | Your providers, keys and models; check one answers |
| `aka config` | Local settings: server, current project, colour |
| `aka projects`, `aka project <name>` | List or show projects |
| `aka agents`, `aka agent <name> show`, `aka agent <name> delete` | List agents, show one's steps, delete one |
| `aka agent <name> edit`, `aka agent <name> steps` | Change an agent with the builder; read its steps |
| `aka conversations`, `aka conversation <id>` | Past conversations |
| `aka tests`, `aka agent <name> test` | Test cases and their last results; run an agent's tests |
| `aka knowledge`, `aka knowledge add <file>`, `aka knowledge test "<question>"` | Knowledge sources, upload, try a question |
| `aka knowledge refresh <source>` | Re-index a knowledge source |
| `aka agent <name> memory`, `… memory accept <id>`, `… memory dismiss <id>` | What an agent remembers, and its proposals |
| `aka tools`, `aka tools test <tool>`, `aka skills`, `aka mcp` | Tools, skills and MCP servers |
| `aka agent <name> schedules pause` / `resume` | Pause or resume an agent's schedules |
| `aka inbox`, `aka inbox <id>`, `aka inbox pick <id>` | Hand-offs waiting for your team; open one; take one |
| `aka inbox approve <id>`, `aka inbox changes <id> <note>` | Approve an item, or ask for changes |
| `aka inbox reply <id> <text>`, `aka inbox handback <id>`, `aka inbox close <id>` | Reply as the team, hand back to the agent, close |
| `aka gateway install`, `status`, `start`, `stop`, `logs`, `update`, `switch` | Run your gateway in Docker on your machine, next to your data |
| `aka gateway secrets`, `aka gateway packages`, `aka gateway disconnect` | What your gateway needs and has installed; disconnect it |
| `aka connect <service>` | Open the console to connect a service; secrets are entered in the browser |
| `aka env`, `aka agent <name> deploy <env>` | Your environments; render the deploy files for one (nothing is deployed) |
| `aka members`, `aka keys` | Your team and API keys |
| `aka keys create --label <label> --scope <scope>` | A new API key, shown once (below) |
| `aka gallery`, `aka gallery <template>` | Gallery templates with their badge; one template's files, setup notes and hand-offs |
| `aka gallery create <template>` | Create an agent from a template (`--accept-unverified` for an Unverified one) |
| `aka agent <name> publish` | Publish an agent to Gallery, for your organization or for everyone (`--unverified`, `--readme-file`) |
| `aka gallery unpublish <template>` | Take one of your organization's templates out of Gallery |
| `aka logout` | Sign out: the token is revoked and removed from this computer |
| `aka --version` | The CLI's version |

Listing commands take `--json` for scripts. `aka agent <name> promote`, `aka agent <name> rollback`, `aka notify`,
`aka audit`, `aka project <name> requirements approve` and `aka project <name> team` say "not available yet" for now.
Every command is in the [CLI reference](../reference/cli.md).

**Exit codes, for scripts:**
- `0`: success;
- `1`: an error;
- `2`: a usage mistake, or a command that isn't available yet.

### API keys

`aka keys create` makes a key for an app, a website or a script. Pick one scope per use:

| Scope | For |
|---|---|
| `widget` (the default) | The chat widget on your website. It stays visible, because it sits in your page. |
| `mcp` | Protecting your business MCP server: AgentKubeApp sends it as a bearer token. |
| `api` | Your app or script running agents: conversations, messages, approvals. |
| `builder` | The embedded builder on your site (`<agent-builder key="…">`). It never runs your agents. |
| `all` | `widget`, `mcp`, `api` and `builder` together. You are warned first; one scope per use is safer. |
| `full` | Everything an Owner can do except manage API keys. Owner only, for every agent, and it always expires (`--expires <days>`: 90 unless given, at most 365). You are warned first; treat it like an Owner's password. |

`--agent support,billing` limits a key to those agents. A key other than `widget` is shown once: keep it in a secret
store. More in [Keys and secrets](../guides/keys-and-secrets.md).

### Gallery

Gallery templates carry one badge: **Verified by AgentKubeApp** (reviewed by AgentKubeApp), **Verified by &lt;org&gt;**
(your organization's own, approved by its Owner or Admin) or **Unverified** (for everyone, not reviewed: read its files
before you create it, then `--accept-unverified`). A template's setup notes (its `README.md`) say what to set up, such as
a team for its hand-offs. Until you set one, hand-offs go to your Inbox's unassigned queue.

To publish an agent that hands off, give setup notes: the repository's `agents/<name>/README.md`, `--readme-file <path>`
or `--readme "<text>"` (at most 2,000 characters). Hand-off teams are never sent.

### Shell completion

`aka completion bash|zsh|fish` prints a completion script: Tab completes the commands, their `--flags`, and your agent
and project names (fetched from your account and kept for a minute; signed out or offline, names are simply left out).
The installer offers to turn it on for you (one question, yes by default). To do it by hand, once:

- **bash:** add `source <(aka completion bash)` to `~/.bashrc` (`~/.bash_profile` on macOS)
- **zsh:** add `source <(aka completion zsh)` to `~/.zshrc`, after `compinit` (the installer adds
  `(( $+functions[compdef] )) || { autoload -Uz compinit && compinit; }; source <(aka completion zsh)`)
- **fish:** `aka completion fish > ~/.config/fish/completions/aka.fish`

Open a new shell afterwards.

## Where your agents live

In Cloud mode, your agents and conversations are kept in your AgentKubeApp workspace. You can open the same agents in
the console, and you can connect your own GitHub repository to keep the agent files in your repository.

A **Local mode** is planned, where your agents run with your model and your data on your own machine. The
[gateway](../guides/connect-gateway.md) (`aka gateway install`) already runs your agents' tools next to your data.

## Troubleshooting

| You see | Do this |
|---|---|
| `aka: command not found` | Add the `export PATH=…` line that `install-cli.sh` printed to your shell profile, then open a new terminal |
| The browser doesn't open during sign-up | Open the address the CLI prints after "If it doesn't open:" |
| "No model is set up for your account yet" | Run `aka connect models` and add your model key |
| `No agent called "…"` | Check the name with `aka agents`, or build it with `aka agent new <name>` |
| `That form is gone. Use: …` | An older command form (such as `aka <agent> chat` or `aka build`); type the form it shows |
| You waited for approval and the CLI stopped | Run `aka login` once your account is approved |
