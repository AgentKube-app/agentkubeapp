# Troubleshooting

Common problems and what to do. Find the symptom, then follow the fix.

**On this page**

- [Account and console](#account-and-console)
- [Agents and models](#agents-and-models)
- [Widget](#widget)
- [Gateway](#gateway)
- [CLI](#cli)
- [Self-hosted runtime](#self-hosted-runtime)
- [Still stuck](#still-stuck)

## Account and console

| Symptom | Fix |
|---|---|
| No verification email | Check your spam folder. |
| A page or button says **Coming soon** | That feature is in preview. See [Feature flags](../concepts/feature-flags.md). |
| A button is faded or missing | Your role does not allow it. See [Roles and access](../concepts/roles-and-access.md). |

## Agents and models

| Symptom | Fix |
|---|---|
| The agent answers with a provider error | Add or replace the key in **Settings** › **Models and providers**. Use **Test** on the card. |
| A file shows errors after a hand edit | Open the file in the console, or run `aka agent <name> show`, which lists the agent's problems. `aka files save <path> --file <local>` prints each problem with its line. |
| A chat hangs | Press Ctrl-C (or **Stop** in the console) to stop the turn, then open the conversation in **Conversations** (with its tool calls) or read its transcript with `aka conversation <id>`. |

## Widget

| Symptom | Fix |
|---|---|
| Nothing appears on the site | Check that the snippet is before `</body>` and `data-agent` names an existing agent. |
| `403` in the browser console | Add the site in **Settings** › **Domain restrictions**, or check the widget key in `data-key`. |

## Gateway

`aka gateway status` shows whether your gateway is online; `aka gateway logs` prints its log.

| Log line | Fix |
|---|---|
| `not paired yet` | Start with `AGENTKUBEAPP_PAIR=<code>` from **Settings** › **Execution & Gateway** › **Pair a gateway**. |
| `pairing refused (...)` | The code was used or expired. Make a new one. |
| `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app`. |
| `refusing to run as root` | Do not run the image with `--user 0`. It runs as user 1001. |
| `AGENTKUBEAPP_URL must be https` | Use an `https://` address. |
| `sandbox: weak (...)` | Run with the seccomp profile. See [Connect your gateway](../guides/connect-gateway.md#run-it-sealed). |
| `cannot use the data folder /data` | The volume isn't writable for user 1001. On Azure Container Instances, see [the guide](../guides/azure-container-instances.md#if-it-does-not-connect). |

In Azure Container Instances or Google Cloud Run, a gateway that never pairs usually started without a code or with a
used one: get a new code and run `gateway-aci.sh` or `gateway-cloudrun.sh` again. See
[Azure Container Instances](../guides/azure-container-instances.md#if-it-does-not-connect) and
[Google Cloud Run](../guides/google-cloud-run.md#if-it-does-not-connect).

### Gateway deploys through GitHub

The console, `aka gateway deploy` (exit code 1) and `deployGateway()` show the same words.

| You see | Fix |
|---|---|
| `Start deploy · needs Owner, Admin or Release manager in prod (you are …)` | Ask an Owner or Admin for the Release manager role in that environment (`aka members role <email> release-manager --env prod`). |
| `Start deploy · you opened or wrote this change; another Release manager or an Admin starts prod` | Ask another Release manager or an Admin, or an Owner or Admin overrides with a reason (`--override --reason "…"`). |
| `Link your GitHub account before deploying to prod: …` | **Settings** › **Profile** › **Link GitHub**, or `aka github link`. |
| `GitHub is not connected. …` | An Owner or Admin connects it: **Settings** › **Deployment & Pipelines**, or `aka alm connect github`. |
| `GitHub needs the … permission. …` or `GitHub App needs … to start deploys to prod. …` | Accept the App's new permission in GitHub (**Review the update on GitHub**), then try again. |
| `prod needs required reviewers in GitHub. …` | Add required reviewers in the repository's **Settings** › **Environments** › prod. |
| `AgentKube couldn’t check the required reviewers of prod in GitHub. …` or `AgentKube couldn’t read main in GitHub, …` | Try again; if it persists, check the environment and branch in GitHub. |
| `More than one deploy provider is connected; choose one …` | Add `--via github` (SDK: `via: 'github'`). |
| In GitHub: `A re-run can’t deploy prod. Use Retry in AgentKube …` | Re-runs are refused on protected environments. Use **Retry** on the gateway card, or run `aka gateway deploy` again. |
| In GitHub: `prod deploys start only from Start deploy in AgentKube.` | Start it from the gateway card or `aka gateway deploy`, not from GitHub. |
| In GitHub: `… started this deploy, so someone else approves it.` | Another reviewer approves the run. |
| `Turn off Protected · needs Owner (you are Admin)` | Only the Owner turns Protected off. On AgentKube.app (hosted), edit `protected:` in `environments/<name>.yaml` instead. |
| `Audit log · needs Owner or Admin (you are …)` | The audit log is for Owners and Admins. |

All refusal codes: [Deploy a gateway with GitHub](../guides/deploy-gateway-with-github.md#refusals).

## CLI

| You see | Fix |
|---|---|
| `aka: command not found` | Open a new terminal: the one-line installer added `aka` to your PATH in your shell profile (fish: `~/.config/fish/conf.d/aka.fish`). With `scripts/install-cli.sh`, add the `export PATH=…` line it printed to your shell profile first. |
| `Node.js 20 or later is needed. …` | Install Node.js 20 or later from nodejs.org, then run the installer again. |
| `… is not writable. Set NPM_PREFIX to a folder you own.` | Run the installer again with `NPM_PREFIX` set to a folder you own. |
| `Installing agentkubeapp@… from npm failed.` | Read `~/.agentkubeapp/install.log`, then run the installer again. |
| `You're signed out. Run aka login` | Run `aka login`. |
| `Timed out after 10 minutes. …` | Sign-in waits 10 minutes. If your account waits for approval, run `aka login` once it is approved. |
| `Port … is in use (another sign-in still waiting?) …` | Finish or close the other sign-in, then run the command again. In the container, pick another port: `AKA_LOGIN_PORT=47101 aka login`. |
| `No agent called "…"` | Check the name with `aka agents`. |
| `That form is gone. Use: …` | An older command form; type the form it shows. See the [CLI reference](cli.md). |
| `Unknown command: …` or `unknown option --…` | Check the command with `aka help` or `aka help <command>`. |
| `aka …: not available yet` | The command is coming in a later version; it did nothing (exit code 2). |
| `No model is set up for your account yet.` | Run `aka connect models` and add your model key. |
| `Your gateway is offline, so … can't run.` | Start it with `aka gateway start`, or check it with `aka gateway status`. |
| `You've reached your plan's limit.` | The CLI prints this when the server refuses a call for your plan, followed by the server's reason, which says which limit; the command exits with code 1. Upgrade your plan to go past the limit. |
| Tab completes nothing | Turn on completion: `aka completion bash\|zsh\|fish` (see [completion](cli.md#completion-bashzshfish)), then open a new shell. Agent and project names appear only when you are signed in and online. |
| `aka` on its own prints the help instead of opening the home | The home needs a terminal: not piped, no `--plain`, and `NO_COLOR` not set. |

### Skills import

| You see | Fix |
|---|---|
| `Run again with --accept-responsibility to import.` | The skill is not from the Official source. Read its licence and the check, then run the command again with the `--version` it shows and `--accept-responsibility`. `--yes` does not count. SDK: `routes.skillImport` needs `acceptResponsibility: true`. |
| `A skill called … already exists; choose another name` | Import it under another name with `--name <name>`. Importing again from the same source updates it instead. |
| `No SKILL.md in …/.` | Browse the repository to find the skill's folder: `aka skills browse <github link>`. |
| `Only the official repository offers tools; third-party sources offer skills.` | Import skills from other sources with `aka skills import`; `aka tools import` takes the official repository only. |
| `Too big to import: …` | The skill or tool is over the size limit the message names; it can't be imported. |
| `GitHub's limit for this server is used up …` or `GitHub could not be reached from this server.` | Try again later. |

## Self-hosted runtime

| Symptom | Fix |
|---|---|
| Everyone is read-only | The runtime is not activated. See [Self-hosted and air-gapped](../guides/self-hosted.md#activate-it). |
| `no writable secret store for the new runtime key` | Set the key from your vault, or mount a writable `AGENTKUBEAPP_SECRETS_DIR`. |
| `... is inside the agent folder` or `... is inside the data volume` | Mount the secrets folder somewhere else. |
| `license.state` is not `ok` in `/api/health` | Reconnect from **Settings**, or install a new offline licence. |

## Still stuck

Open an issue at [github.com/AgentKube-app/agentkubeapp](https://github.com/AgentKube-app/agentkubeapp/issues). Report
security problems privately: see [Security](../project/security.md).
