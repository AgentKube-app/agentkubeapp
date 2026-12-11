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

`curl -fsSL` downloads the installer quietly and stops on an error page instead of running it; `| sh` runs it. It takes
three steps:

1. **Node.js:** checks for Node.js 20 or later (it never installs Node.js).
2. **AgentKubeApp CLI:** installs the `agentkubeapp` npm package (the `aka` command) into a folder you own,
   `~/.npm-global` (or `$NPM_PREFIX`). Your global npm settings are not changed. npm's output goes to
   `~/.agentkubeapp/install.log`.
3. **Ready:** adds the `export PATH=…` line to your shell profile once (`~/.zshrc` for zsh; `~/.bash_profile` for bash
   on macOS, `~/.bashrc` elsewhere; otherwise `~/.profile`). For fish it writes `fish_add_path …` to
   `~/.config/fish/conf.d/aka.fish` instead. It also offers to turn on [Tab completion](#shell-completion).

It never needs `sudo`. Run it again to update to the latest release, or install one version or tag with
`curl -fsSL https://agentkube.app/install.sh | AKA_VERSION=0.1.0 sh`. Open a new terminal afterwards, then type `aka`.
The installer's settings are in [Configuration](../reference/configuration.md#installer-environment).

Or, from the source code:

```bash
git clone https://github.com/AgentKube-app/agentkubeapp.git
cd agentkubeapp
sh scripts/install-cli.sh
```

The script checks Node.js 20 or later, installs the dependencies, builds the packages and links the `aka` command (also
available as `agentkubeapp`) into a folder you own, `~/.npm-global/bin` (or `$NPM_PREFIX/bin`). It never needs `sudo`.
Unlike the one-line installer, it does not change your shell profile: at the end it prints one line to add to it, for
example:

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

- **The home** (`aka` on its own): `aka` opens its own screen. The AgentKube.app header stays at the top, you type
  commands without the `aka` prefix (`agents`, `agent support show`, `inbox`), and the results scroll underneath. When
  you leave, your terminal comes back exactly as it was. `aka agent <name> chat` opens the home with the chat in it, and
  closes it when the chat ends.
- **The shell** (`aka agents`): one command, its result, and you are back at your prompt. Use this for scripts too
  (`--json`, `--plain`, pipes), which always get plain output.

![The aka home: the header, a command run inside it, the input box](../assets/cli/app.png)

Inside the home:

| Key | What it does |
|---|---|
| `/` | Opens the slash menu under the input: the commands of `aka help`, in its order, each with what it does. Typing more filters it (`/sk` shows the `skills` commands). Every command works with or without the `/` |
| ↑ ↓ | Move through the menu |
| Tab | In the menu: fill in the selected command. Otherwise: complete the word you are typing (commands, `--flags`, your agent and project names), as [shell completion](#shell-completion) does; with several matches, they are listed |
| Enter | Run the line. In the menu: run the selected command, or fill it in when it needs more (a name, a text) |
| Esc | Close the menu and keep what you typed |
| Ctrl-C | Clear the input, or stop a running turn |
| Ctrl-D on an empty line, or `/exit` | Leave |

`/` or `/help` on its own lists the commands. While a chat runs, the menu shows the chat's own commands instead (below).
The bar under the input shows your workspace, the default model and `/ for commands`.

The home opens only on a terminal: with output piped, `--plain`, or `NO_COLOR` set, `aka` on its own prints `aka help`
instead.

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

You can paste a longer description (it arrives as one message) or send a text file with `/attach <file>`. `/new` starts
the builder conversation over, and `/exit` leaves; in the home, `/` shows these three in the menu.

`--yes` applies the proposals without asking. To change an agent that exists, run `aka agent hours-bot edit`. Running
`aka agent new hours-bot` or `aka agent hours-bot edit` again continues your last builder conversation for that agent;
`aka agent hours-bot edit --new` starts a new one.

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
| `/clear` | Clear the results, the files or the conversation, or start over (files kept) |
| `/stop`, `/new`, `/exit` | Stop the running turn, start a new conversation, leave |

In the home, typing `/` during a chat opens the menu with these commands.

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
| `aka skills add <name> --description "<text>"` | Create a skill: `skills/<name>/SKILL.md` with a starter body (an existing skill is not replaced) |
| `aka skills sources`, `aka skills browse <url>` | Where skills can be imported from; the skills and versions a public GitHub link holds |
| `aka skills import <url>`, `aka tools import <url>` | Import a skill, or an official tool, pinned to a commit ([below](#import-a-skill-or-a-tool)) |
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
| `aka completion bash\|zsh\|fish` | Print a shell completion script ([below](#shell-completion)) |
| `aka logout` | Sign out: the token is revoked and removed from this computer |
| `aka --version` | The CLI's version |

Listing commands take `--json` for scripts. `aka agent <name> promote`, `aka agent <name> rollback`, `aka notify`,
`aka audit`, `aka project <name> requirements approve` and `aka project <name> team` say "not available yet" for now.
Every command is in the [CLI reference](../reference/cli.md).

**Exit codes, for scripts:**
- `0`: success;
- `1`: an error, or a refusal from the server. This includes a saved token the server no longer accepts: the CLI
  prints `You're signed out. Run aka login` and exits `1`;
- `2`: a usage mistake (an unknown command or option, a missing value, or a command that needs sign-in when no token is
  saved, which prints `You're signed out. Run aka login`), or a command that isn't available yet.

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

### Skills: create or import

`aka skills add explain-charge --description "When a customer asks what a charge on their bill is"` creates
`skills/explain-charge/SKILL.md` with a starter body. Both the name and the description are needed, and a skill that
exists is not replaced. Open the new file with `aka files show skills/explain-charge/SKILL.md`.

### Import a skill or a tool

You can also import a skill from a public GitHub folder that holds a `SKILL.md`:

1. **`aka skills sources`** lists the known sources in three groups: **Official** (AgentKubeApp's own repository, with
   skills and tools), **Vendors** and **Third party**. Any other public GitHub link works too. If you found a skill on
   skills.sh or another directory, paste its GitHub link. Until AgentKube.app has its own repository, Official shows "No
   official repository for AgentKube.app yet."
2. **`aka skills browse <github link>`** lists the skills a repository or folder holds: each skill (a folder with a
   `SKILL.md`) and what it is for. `owner/repo` works as well as the full link. `--search <text>` keeps only the skills
   whose name, title or description holds the text (case ignored), e.g. `aka skills browse anthropics/skills --search pdf`;
   when none match it says `No skills match "pdf".` Pick the skill you want from the list.
3. **`aka skills import <github link>`** for the skill you picked first prints the server's check, and nothing is written
   yet. The check shows the skill's versions (the one it would import, the default branch's latest commit and the tags),
   the files, the licence and a security check: scripts, network calls, destructive shell, reads secrets, decode and run,
   and hidden text or instructions to override the agent. Each finding is listed with its file and line.

   - **An Official skill** is then imported.
   - **A skill from Vendors, Third party or any other link** also shows the licence notice: "Check this skill's licence
     yourself. AgentKubeApp isn't responsible for third-party skills." The command stops with "Run again with
     --accept-responsibility to import." Read the licence and the check. Then run the command again with the version it
     checked and `--accept-responsibility`: this says you reviewed the licence and the check and take responsibility
     for the skill. `--yes` never counts as that.

```bash
aka skills import https://github.com/anthropics/skills/tree/main/skills/pdf
aka skills import https://github.com/anthropics/skills/tree/main/skills/pdf --version a1b2c3d --accept-responsibility
aka skills import https://github.com/acme/agent-skills --skill pdf --name acme-pdf --accept-responsibility
```

The skill is written to `skills/<name>/` and pinned to the commit (`--version <tag or commit>`, else the latest). It
ends with `Imported pdf into skills/pdf/ · <repo> @ <commit>`. `--skill <name>` picks one skill from a repository that
holds several. `--name <name>` imports it under another name when that one is taken. In `aka skills`, an imported skill
is tagged with where it came from: `Imported · owner/repo @ a1b2c3d` or `Official · @ a1b2c3d`.

**To update** an imported skill, import it again from the same source, at the new version. The check then shows what it
replaces, and the import ends with `Replaced pdf (a1b2c3d → e4f5g6h) · …`. Every file of the new version is written into the
skill's folder.

**Tools** come only from the official repository: `aka tools import <github link> [--tool <name>] [--version <tag or
commit>] [--name <name>]` imports one into `tools/<name>/` the same way, with no licence notice to accept. Your MCP serves
it within a few seconds.

The same import is in the SDK (`routes.skillSources`, `routes.skillBrowse`, `routes.skillImport` and the search
`skillSearch` from `@agentkubeapp/core/http`) and in the API (`GET /api/skills/sources`, `POST /api/skills/browse`,
`POST /api/skills/import`); creating a skill is `addSkill` in the SDK and `POST /api/skills`. See
[Skills: create and import](../reference/sdk.md#skills-create-and-import) in the SDK reference.

### Shell completion

`aka completion bash|zsh|fish` prints a completion script: Tab completes the commands, their `--flags`, and your agent
and project names. Names are fetched from your account and kept for a minute. When you are signed out, offline or the
lookup takes more than 2 seconds, names are simply left out. Inside the `aka` home, Tab does the same with no setup.

The installer offers to turn it on for you: one question, yes by default, asked only when you run it at a terminal. To
do it by hand, once:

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
| `aka: command not found` | Open a new terminal: the installer added `aka` to your PATH in your shell profile (fish: `~/.config/fish/conf.d/aka.fish`). With `install-cli.sh`, add the `export PATH=…` line it printed to your shell profile first |
| `Node.js 20 or later is needed. …` | Install Node.js 20 or later from nodejs.org, then run the installer again |
| `~/.npm-global is not writable. Set NPM_PREFIX to a folder you own.` | Run the installer again with `NPM_PREFIX` set to a folder you own |
| `Installing agentkubeapp@… from npm failed.` | Read `~/.agentkubeapp/install.log`, then run the installer again |
| The browser doesn't open during sign-up | Open the address the CLI prints after "If it doesn't open:" |
| `You're signed out. Run aka login` | Run `aka login` |
| "No model is set up for your account yet" | Run `aka connect models` and add your model key |
| `No agent called "…"` | Check the name with `aka agents`, or build it with `aka agent new <name>` |
| `That form is gone. Use: …` | An older command form (such as `aka <agent> chat` or `aka build`); type the form it shows |
| `Unknown command: … Run aka help.` | Check the command with `aka help`, or type `/` in the home to pick it from the menu |
| You waited for approval and the CLI stopped | Run `aka login` once your account is approved |
| Tab completes nothing | Turn on [shell completion](#shell-completion) and open a new shell. Agent and project names appear only when you are signed in and online |
| `Run again with --accept-responsibility to import.` | A skill from outside the Official source: read its licence and the check, then run the command again with the `--version` it shows and `--accept-responsibility` |
| `A skill called … already exists; choose another name` | Import it under another name with `--name <name>`, or import from the same source to update it |
