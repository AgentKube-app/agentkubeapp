# Quick start with the CLI: AgentKube.app 0.4.0
**Build your own agentic environment**

This guide sets up AgentKube.app with the CLI `aka` 0.4.0 for a web portal that uses agents, from an empty account to a working setup. It covers:
- single sign-on with Microsoft Entra ID;
- teams and groups fed from Entra groups;
- a self-hosted gateway;
- three example agents with their tools: one that builds a React app and shows a live preview, one that makes a short video, and one that makes a LinkedIn carousel;
- API keys;
- change control and the audit log.

The names below are generic; replace them with your own.

## Contents

- [What's new in 0.4.0 for this guide](#whats-new-in-040-for-this-guide)
- [Before you start](#before-you-start)
- [How the pieces connect](#how-the-pieces-connect)
- [Phase A. Prerequisites and images](#phase-a-prerequisites-and-images)
- [Phase 0. Entra ID groups and the SSO app](#phase-0-entra-id-groups-and-the-sso-app)
- [Phase 1. The CLI and your account](#phase-1-the-cli-and-your-account)
- [Phase 2. The gateway](#phase-2-the-gateway)
- [Phase 3. Single sign-on with Entra](#phase-3-single-sign-on-with-entra)
- [Phase 4. Teams and groups from Entra](#phase-4-teams-and-groups-from-entra)
- [Phase 5. What the tools need on the gateway](#phase-5-what-the-tools-need-on-the-gateway)
- [Phase 6. Agents and tools](#phase-6-agents-and-tools)
- [Phase 6A. Use the agents](#phase-6a-use-the-agents)
- [Phase 7. Keys for the portal](#phase-7-keys-for-the-portal)
- [Phase 8. Change control and the audit log](#phase-8-change-control-and-the-audit-log)
- [Phase 9. Status check](#phase-9-status-check)
- [Phase 10. Monitor usage and costs](#phase-10-monitor-usage-and-costs)
- [Appendix A. The Entra setup script](#appendix-a-the-entra-setup-script)
- [Troubleshooting](#troubleshooting)

---

## What's new in 0.4.0 for this guide

| Area | 0.4.0 |
|---|---|
| New files | `aka files save <path> --file <local> --new` creates a file that isn't in the repository yet (6.3). |
| Check an agent | `aka agent <name> check` lists the skills, tools, knowledge and MCP servers its steps use but that don't exist or aren't connected (6.4). |
| Files you send | `/attach` and `aka conversation <id> files send <file>` take video, sound and zip files. Files over 10 MB, up to 200 MB, work when one of the agent's tools asks for that size and your gateway is 0.4.0 (6A.1). |
| Held packages | When a tool needs a package that is held for a security advisory, an Owner is asked in the chat, as well as in the Inbox (5.1). |
| More than one gateway | Each new gateway gets its own container, volume and port names, so a second one doesn't replace the first. `aka gateway add --replace-code <code>` swaps an unused pairing code for a new one and keeps the names (2.2). |
| Audit log | **From** also names the AI app a change came from, and changes saved to GitHub name their commit (8.4). |

Everything else in the release is in the [release notes](../../release-notes/0.4.0.md).

> [!NOTE]
> **Two ways to type the same command.** Both use the same `aka`.
> - **Inside the `aka` home** (run `aka` on its own): type `/` commands, for example `/gateway status`. Typing `/` opens the command menu; typing more filters it (`/gat` shows the `gateway` commands). ↑ ↓ move, Tab or Enter picks, Esc closes.
> - **In your terminal prompt:** type the full command, for example `aka gateway status`.
>
> This guide writes the full form. Inside the `aka` home, leave out `aka` and start with `/`.

<table>
<tr>
<th>Inside the <code>aka</code> home: <code>/</code> commands</th>
<th>In your terminal prompt: full <code>aka</code> commands</th>
</tr>
<tr>
<td><img src="../assets/cli/slash-commands.png" alt="The aka home after /whoami, /gateway status and /audit 4, with the / menu open" width="100%"></td>
<td><img src="../assets/cli/full-commands.png" alt="A shell running aka whoami, aka gateway status, aka agents --project default and aka audit 4" width="100%"></td>
</tr>
</table>

---

## Before you start

**Ground rules**
- **The `aka` CLI is installed on your computer; everything else runs in Docker.** The CLI needs Node.js 20 or later. The gateway, the Azure CLI and the portal run as Docker containers. (The CLI can also run in a Docker container; see 1.1, option D.)
- **Ports come from one reserved range.** This guide uses 14001–14003; pick your own free range.
- **Secrets never appear in chat, code or terminal output.** They move from file to file inside throwaway containers, and secret files stay git-ignored.
- **One person (the Owner) does the setup:** creates the account, signs in, grants admin consent and runs the `aka` commands.

**Generic names used in this guide**

| In this guide | What it stands for |
|---|---|
| `Example Org` / `example-org` | Your organization's display name / id |
| `example.org` | Your email domain in Entra |
| `~/project` | Your repository folder |
| `app-entra` | The Azure CLI container |
| `app-azure-cli` | The volume that keeps its sign-in |
| `docker-aka`, `docker-aka-home` | Only if you run the CLI in Docker (1.1, option D): its container and the volume that keeps its sign-in |
| `agentkubeapp-gateway` | The gateway container and its data volume |
| `portal` / `http://localhost:14001` | Your web portal (container on port 14001) |
| `Grp-Portal-Admins`, `Grp-IT`, `Grp-Agent-Builders` | Entra groups for portal admin, IT, and the people who build agents |
| `Grp-Reviewers`, `Grp-Marketing` | Entra groups that become AgentKube.app teams (approvers and chat) |
| `team-reviewers`, `team-marketing` | The AgentKube.app team ids: Reviewers approve the video and the carousel; Marketing chats with the content agents |
| `app-maker`, `short-video`, `linkedin-carousel` | The three example agents: a React app with a live preview, a short video, a LinkedIn carousel |
| `app-preview-write`, `app-preview-run`, `short-video`, `html-to-image-carousel` | The four tools they use. The two `app-preview-…` tools come with the gateway |

| Port | Used by |
|---|---|
| 14001 | The portal container |
| 14002 | Optional: a fixed port for the CLI's sign-in callback (`aka signup`, `aka login`, `aka github link`). The CLI on your computer picks a free port on 127.0.0.1 by itself; set `AGENTKUBEAPP_CALLBACK_PORT=14002` only if you want a fixed one. The CLI in Docker (1.1, option D) needs it |
| 14003 | The gateway's local previews, such as the React app (bound to 127.0.0.1 only) |

Two places run commands:
- **In your terminal:** `aka` commands, run from `~/project/ops/agentkube`, where the agent, tool and teams files live (Phase 1.2 has you `cd` there once). Paths such as `aka files save teams.yaml --file teams.yaml` are relative to that folder.
- **From `~/project`:** the `docker` and `docker compose` commands. Keep a second terminal there.

Steps inside `app-entra` run in the Azure CLI container.
```bash
cd ~/project
```

**Order at a glance**
1. **Phase A:** prerequisites and images.
2. **Phase 0.1–0.3:** Entra groups.
3. **Phase 1:** install the CLI, sign-up, CLI config, model key, organization and project.
4. **Phase 0.4–0.5:** the Entra SSO app. This needs the CLI for the redirect URI. (Appendix A does all of Phase 0 in one script.)
5. **Phase 2:** gateway.
6. **Phase 3:** SSO.
7. **Phase 4:** teams and groups.
8. **Phase 5:** what the tools need on the gateway.
9. **Phase 6:** agents and tools.
10. **Phase 6A:** use the agents: chat, conversations, files and approvals.
11. **Phase 7:** keys.
12. **Phase 8:** change control and the audit log.
13. **Phase 9:** status check.
14. **Phase 10:** monitor usage and costs.

---

## How the pieces connect

| Step | Where | What happens |
|---|---|---|
| 1 | Entra | Security groups hold your people (`Grp-…`). |
| 2 | Entra | The **AgentKube.app** app registration puts the user's security group IDs in the sign-in token (`groupMembershipClaims=SecurityGroup`). It reads group members with `GroupMember.Read.All`. |
| 3 | `aka sso set` | AgentKube.app trusts that app for your domain. People sign in with their Entra account. |
| 4 | `aka sso groups add` | Only the groups you allow are read. |
| 5 | `aka teams add --members-from` | A team's members come from an allowed group. Teams approve steps and chat with agents. |
| 6 | `aka groups create --members-from` | An organization group's members come from an allowed group, with the roles you give it (for example `builder`). |
| 7 | `aka project <name> team add entra:<id>` | An allowed group gets a role on one project only. |
| 8 | Sync | Members sync every 15 minutes, at each sign-in, and with `aka teams sync` or `aka groups sync`. Synced members are read only in AgentKube.app; change them in Entra. |
| 9 | `aka audit` | Sign-ins, syncs and role changes are recorded, with who did it and from where. |

---

## Phase A. Prerequisites and images

### A.1 What you need
- **Node.js 20 or later**, with npm (it comes with Node.js), for the `aka` CLI. The installer checks for it and never installs it; get it from https://nodejs.org. Not needed if you run the CLI in Docker (1.1, option D).
- **Docker Desktop** (or Docker Engine), running, on the same computer as `aka`, so `aka gateway install` can start the gateway there. `aka` calls the `docker` command, so with Podman the `docker` command must point to Podman. The Azure CLI and the portal run in Docker too.
- **git**, only if you install the CLI from the source code (1.1, option C).
- **A Microsoft Entra ID tenant**, and an account that can create groups and app registrations and grant admin consent (for SSO, teams and groups).
- **A model key** from your AI provider (Anthropic, OpenAI or Google). Your agents run on your key; building agents uses AgentKube.app's builder.
- **A browser**, for signing up, signing in and adding the model key. Secrets are never typed into the terminal.
- **The repository**, with your agent, tool and teams files under `ops/agentkube/`.

Check Node.js and Docker:
```bash
node --version
```
```bash
docker version
```

### A.2 Pull the images (pinned versions)
AgentKube.app publishes its images on Docker Hub, mirrored on `ghcr.io/agentkube-app`. Pin the version rather than `latest`, so the CLI and the gateway match. The CLI itself is installed in Phase 1.1.

The CLI image is used by the offline check in 6.1, and by the CLI in Docker if you choose that (1.1, option D):
```bash
docker pull agentkubeapp/cli:0.4.0
```
The gateway has three flavours:

| Flavour | Size | What it has |
|---|---|---|
| **standard** | ~1.9 GB | git, Chromium, Noto Arabic/Urdu and Amiri fonts, reportlab, HTML-to-image |
| **dev** | ~3.5 GB | Everything in standard, plus npm, .NET and cloud CLIs |
| **slim** | Smallest | No browser |

**standard** is recommended unless you need the extra tools. This guide uses **dev**, because the React app agent needs npm to build the app. `aka gateway install` (Phase 2) pulls its own image (`agentkubeapp/gateway:dev`); the pinned tags below are for a pinned install (2.1), the gateway started by hand (2.3) and the offline check (6.1).
```bash
docker pull agentkubeapp/gateway:0.4.0-dev
```
```bash
docker pull agentkubeapp/gateway:0.4.0
```
The helper images used by this guide:
```bash
docker pull mcr.microsoft.com/azure-cli:latest
```
```bash
docker pull alpine:latest
```
Your own portal image is **built**, not pulled, from its Dockerfile. This creates and starts the `portal` container on 14001:
```bash
docker compose -f portal/docker-compose.yml up -d --build
```
Confirm everything is there:
```bash
docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E 'agentkubeapp/(cli|gateway)|azure-cli|alpine|portal'
```

> **Building AgentKube.app's images from source** is possible from the public repository (`github.com/AgentKube-app/agentkubeapp`) by following its README. The published, pinned images are the recommended path.

### A.3 Upgrading later
1. **The CLI.** Run the installer again with the new version (or without `AKA_VERSION` for the latest release):
```bash
curl -fsSL https://agentkube.app/install.sh | AKA_VERSION=<version> sh
```
   If you installed with npm, `npm install -g agentkubeapp@<version>`. From the source code, pull the new code and run `sh scripts/install-cli.sh` again. With the CLI in Docker (option D), pull the new tag and recreate the container with it; the sign-in volume is kept.
2. **The gateway** (in your terminal). For a gateway that `aka gateway install` started on this computer, this pulls its image again, removes the container and starts it again with the same name, volume, sandbox profile and port. It keeps its pairing and data, and waits until it is online:
```bash
aka gateway update
```
   For a pinned install (`--image-tag`, 2.1), `aka gateway update` pulls nothing: it restarts the same local image. To move to a new pinned tag, pull it, remove the container (`docker rm -f agentkubeapp-gateway`) and run `aka gateway install` again with the new `--image-tag`. That pairs it again, in place of the old one; the data volume is kept.
3. **Or switch flavour**, keeping its pairing and data. It asks first, pulls the other image, saves its sandbox profile and starts it again under the same name and volume. It isn't available for a pinned install (`--image-tag`); install again with the other `--image` instead.
```bash
aka gateway switch standard
```
With the CLI in Docker (option D), or for a gateway on another machine, `aka gateway update` and `aka gateway switch` can't run Docker, so they only print the commands to run where the gateway runs (pull, `docker rm -f`, then start it again without `AGENTKUBEAPP_PAIR`). The printed pull uses `agentkubeapp/gateway:latest`; to stay pinned, run 2.2 and 2.3 again with the new tag and without `-e AGENTKUBEAPP_PAIR=<CODE>`.

Update both: some features need the 0.4.0 gateway, such as files over 10 MB. The [release notes](../../release-notes/0.4.0.md#update-your-gateway) list them.

---

## Phase 0. Entra ID groups and the SSO app

AgentKube.app's single sign-on needs an Entra app registration. This guide calls it **R2**; R1 is the portal's own sign-in app. Teams and groups need security groups.

The steps below are the Azure CLI commands one by one. [Appendix A](#appendix-a-the-entra-setup-script) has the same steps as one script that is safe to re-run.

### 0.1 Start the Azure CLI container (first time)
```bash
docker run -it --name app-entra -v "$PWD/ops/entra:/work" -v app-azure-cli:/root/.azure -w /work mcr.microsoft.com/azure-cli:latest bash
```
Go back into it later:
```bash
docker start -ai app-entra
```
> If `docker start -ai` seems stuck, the container is already running. Press Enter, or open a second shell with `docker exec -it app-entra bash`.

### 0.2 Sign in (inside `app-entra`)
Use the device code at microsoft.com/devicelogin, ideally in a private browser window, with an admin account of your tenant.
```bash
az login --tenant <TENANT_ID> --use-device-code --allow-no-subscriptions
```

### 0.3 Create the security groups (inside `app-entra`)
Run this once per group: Grp-Portal-Admins, Grp-IT, Grp-Agent-Builders, Grp-Reviewers, Grp-Marketing.
```bash
az ad group create --display-name Grp-Reviewers --mail-nickname Grp-Reviewers
```
List the groups with their Object IDs, which you'll need later. This uses only `--query`, because the container has no `awk`:
```bash
az ad group list --filter "startswith(displayName,'Grp-')" --query "join(',', [].join('=', [displayName, id]))" -o tsv
```
Save that line to a git-ignored file such as `ops/entra/out/group-ids.txt`. It is also the portal's `GROUP_IDS` setting.

### 0.4 Get AgentKube.app's SSO return address
This needs the CLI from Phase 1, so you can do Phase 1 first and come back. **In your terminal:**
```bash
aka sso steps --provider entra
```
It shows each value to copy (the redirect URI and the permission's name) in blue. Copy the redirect URI.

### 0.5 Create the R2 app registration (inside `app-entra`)
```bash
az ad app create --display-name "AgentKube.app" --sign-in-audience AzureADMyOrg --web-redirect-uris <REDIRECT_URI_FROM_0.4> --query appId -o tsv
```
Put **security group IDs into the sign-in token**. AgentKube.app reads them to fill teams and groups.
```bash
az ad app update --id <R2_APP_ID> --set groupMembershipClaims=SecurityGroup
```
Create its service principal:
```bash
az ad sp create --id <R2_APP_ID>
```
Create a client secret. **Send it straight to a file; don't print it:**
```bash
az ad app credential reset --id <R2_APP_ID> --append --display-name setup --query password -o tsv > out/agentkube-sso-secret.txt && chmod 600 out/agentkube-sso-secret.txt
```
Set the Microsoft Graph permissions AgentKube.app asks for:
- **Delegated:** `openid`, `profile` and `email`.
- **Application:** `GroupMember.Read.All`, so it can read the members of the groups that feed teams and groups.
```bash
az ad app permission add --id <R2_APP_ID> --api 00000003-0000-0000-c000-000000000000 --api-permissions 37f7f235-527c-4136-accd-4a02d197296e=Scope 14dad69e-099b-42c9-810b-d002981feec1=Scope 64a6cdd6-aab1-4aaf-94b8-3cc8405e90d0=Scope 98830695-27a2-44f7-8c18-0c3ebc9698f6=Role
```
Remove the default delegated `User.Read`, if the app has it:
```bash
az ad app permission delete --id <R2_APP_ID> --api 00000003-0000-0000-c000-000000000000 --api-permissions e1fe6dd8-ba31-4d61-89e7-88639da4683d
```
Grant admin consent:
```bash
az ad app permission admin-consent --id <R2_APP_ID>
```
Check what was granted:
```bash
az ad app permission list-grants --id <R2_APP_ID> --show-resource-name -o table
```
You can also grant consent in the Entra admin center: **App registrations › AgentKube.app › API permissions › Grant admin consent**.

> AgentKube.app's SSO app is a single-tenant registration in **your** tenant, with its own client secret. Membership of an Entra group is enough for someone to approve through the portal's widget. An AgentKube.app account is needed only for the console and the Inbox. That account comes from an invite, or from joining through SSO (Phase 3).

> **Tenant as a GUID or a domain:** either works. Apps that verify tokens should read the issuer from the tenant's OpenID discovery document rather than build it from what you typed. Otherwise you get `unexpected "iss" claim value`.

---

## Phase 1. The CLI and your account

### 1.1 Install the CLI on your computer
Pick one option. A, B and C put the `aka` command (also called `agentkubeapp`) on your computer; it is the published npm package `agentkubeapp`.

| Option | Use it when |
|---|---|
| **A. One-line installer** (recommended) | You have Node.js 20 or later and a macOS or Linux shell |
| **B. npm** | You manage global npm packages yourself |
| **C. From the source code** | You want to build it from the public repository |
| **D. Docker container** | You'd rather not install Node.js. `aka gateway install`, `update` and `switch` can't run Docker from there, so you start and update the gateway by hand (2.2–2.3) |

**A. One-line installer**, pinned to 0.4.0:
```bash
curl -fsSL https://agentkube.app/install.sh | AKA_VERSION=0.4.0 sh
```
It takes three steps and never needs `sudo`:
1. Checks for Node.js 20 or later and npm. It never installs Node.js.
2. Installs `agentkubeapp@0.4.0` from npm into a folder you own, `~/.npm-global` (or `$NPM_PREFIX`). Your npm settings aren't changed; npm's output goes to `~/.agentkubeapp/install.log`.
3. Adds that folder's `bin` to your PATH in your shell profile, once, and offers Tab completion.

Open a new terminal afterwards. Without `AKA_VERSION` it installs the latest release.

**B. npm** (Node.js 20 or later):
```bash
npm install -g agentkubeapp@0.4.0
```
This uses your global npm folder; if that folder needs `sudo`, use option A instead, which installs into a folder you own.

**C. From the source code** (Node.js 20 or later, and git):
```bash
git clone https://github.com/AgentKube-app/agentkubeapp.git
```
```bash
cd agentkubeapp && sh scripts/install-cli.sh
```
The script installs the dependencies, builds the packages and links `aka` into `~/.npm-global/bin` (or `$NPM_PREFIX/bin`). It doesn't change your shell profile: it prints the `export PATH=…` line to add, for example to `~/.zshrc`. Open a new terminal afterwards.

**D. Docker container** (from `~/project`):
```bash
docker run -it --name docker-aka -p 127.0.0.1:14002:14002 -e AGENTKUBEAPP_CALLBACK_PORT=14002 -v docker-aka-home:/home/aka -v "$PWD/ops/agentkube:/work" -w /work --entrypoint bash agentkubeapp/cli:0.4.0
```
- `exit` leaves it, and `docker start -ai docker-aka` comes back.
- The sign-in is kept in the `docker-aka-home` volume.
- `/work` inside the container is `ops/agentkube` in your repository, so the container's shell is already where "in your terminal" steps run.
- `-p 127.0.0.1:14002:14002` with `AGENTKUBEAPP_CALLBACK_PORT=14002` lets the browser's sign-in callback reach the CLI inside the container, on this machine only.
- The container has no Docker: in Phase 2 use 2.2 instead of `aka gateway install`.

Check the CLI works before signing in:
```bash
aka --version
```
```bash
aka help
```

### 1.2 Go to your agent files
With options A–C, run the `aka` steps from `ops/agentkube` in your repository, so file paths such as `--file teams.yaml` work:
```bash
cd ~/project/ops/agentkube
```

> **Sign-in callback:** `aka signup`, `aka login` and `aka github link` finish in the browser, which returns to a one-time listener on your own computer. The CLI on your computer picks a free port on 127.0.0.1 by itself, so it needs no settings. If you want a fixed port from your range, set it for that command, for example `AGENTKUBEAPP_CALLBACK_PORT=14002 aka login`. Its sign-in and settings are kept in `~/.agentkubeapp`.

> **The `aka` home:** run `aka` with no command to open it. The header and the input line stay in place while results scroll. Use the mouse wheel or PageUp/PageDown, and press End to follow new output. `/shortcuts` lists every key.

### 1.3 Sign up (in your terminal)
Use your organization's work email; the person who signs up becomes the **Owner**. The command opens your browser at a sign-up link (with the CLI in Docker, open the printed link yourself). Finish sign-up in the browser. It returns to the CLI's one-time listener on 127.0.0.1 (14002 with the CLI in Docker), which hands the CLI its token.
```bash
aka signup
```
(Signing up in the browser at https://agentkube.app and then running `aka login` works too.)

Later sign-ins, on this or another machine:
```bash
aka login
```
Once SSO is on (Phase 3), members sign in through Entra:
```bash
aka login --sso example-org
```
Check who you're signed in as:
```bash
aka whoami
```
To sign this machine out (this revokes the device token):
```bash
aka logout
```

### 1.4 Configure the CLI (in your terminal)
Show the local settings (server, current project, colour):
```bash
aka config
```
After Phase 1.6 creates the project, make it the default for every command:
```bash
aka config project example-org
```
Optional: turn colour off for clean logs or copy-paste.
```bash
aka config colour off
```

### 1.5 Model key (browser, then check in your terminal)
Add your AI provider's key in the console under **Settings › Models and providers**. Keys are entered in the browser only, never in the terminal. Then check it:
```bash
aka models
```
```bash
aka models test anthropic
```
Pick which model does what. These are examples; use your provider's model names.
```bash
aka models set-role default anthropic/<model>
```
```bash
aka models set-role builder anthropic/<model>
```

### 1.6 Organization and project (in your terminal)
```bash
aka org set --name "Example Org" --id example-org
```
```bash
aka project new example-org --no-agent
```
```bash
aka org
```
```bash
aka projects
```

---

## Phase 2. The gateway

The gateway runs your tools on your own machine. It is self-hosted, sealed and runs on Docker, and it connects **outward only** to agentkube.app. The example tools run here: the React app's live preview is served on your machine (port 14003), and the video and the carousel are rendered with the gateway's Chromium.

### 2.1 Install the gateway on this computer (in your terminal)
With `aka` and Docker on the same computer, one command installs, pairs and starts the gateway:
```bash
aka gateway install --image dev --sandbox --port 14003
```
It takes four steps:
1. **Image:** the dev image, with the seccomp sandbox (`--sandbox`; without it, it asks).
2. **Docker:** checks Docker is running and that there is no `agentkubeapp-gateway` container yet, pulls the image, and saves the image's sandbox profile to `~/.agentkubeapp/gateway/seccomp.json`.
3. **Pair:** gets the one-time pairing code from your account itself, with nothing to copy.
4. **Start:** starts the `agentkubeapp-gateway` container, restarted unless stopped, sealed with that profile, with its data in the `agentkubeapp-gateway` volume and port 14003 bound to 127.0.0.1 only (8800 inside the container) for the local previews. It waits up to 2 minutes until the gateway is online and shows whether the sandbox is sealed.

Its settings are kept in `~/.agentkubeapp/gateway/`, so `aka gateway status`, `logs`, `start`, `stop`, `update` and `switch` find it again.

**What it doesn't do: pin the version.** It pulls `agentkubeapp/gateway:dev`, the latest dev release, not `0.4.0-dev`. To pin, pull the tag (A.2) and give it as a local image. It then pulls nothing and reads the sandbox profile from that image:
```bash
aka gateway install --image dev --sandbox --port 14003 --image-tag agentkubeapp/gateway:0.4.0-dev
```
A pinned install is updated by installing again with the new tag (A.3); `aka gateway update` doesn't pull it, and `aka gateway switch` isn't available for it.

Other options: `--name <container>` and `--volume <name>` (defaults `agentkubeapp-gateway`), and `--network <docker network>`. If a container with that name already exists, it stops and says so; start it with `aka gateway start`, or remove it first.

> **Gateway in the cloud instead:** `aka gateway add --target aci --out ./gateway-aci` (Azure Container Instances) or `--target cloudrun --out ./gateway-cloudrun` (Google Cloud Run). Each prints the `az` or `gcloud` commands and saves an install script and an update script. The pairing code is read from `AGENTKUBEAPP_PAIR`, so it never appears in the files. The React app's live preview on 14003 still needs a gateway on your own machine.

### 2.2 Or by hand: get a pairing code and save the sandbox profile
Use 2.2 and 2.3 instead of 2.1 when the CLI runs in Docker (1.1, option D), or when the gateway runs on another machine. **In your terminal:**
```bash
aka gateway add --image dev --sandbox --port 14003
```
It prints a one-time pairing code and the `docker run` command for the gateway's machine. Docker isn't needed where `aka` runs.

Keep the code for 2.3. With `--sandbox --port 14003`, the printed commands already save the sandbox profile and bind port 14003 to this machine only. The commands below are the same, with the image pinned to `0.4.0-dev` (the printed ones use `agentkubeapp/gateway:dev`) and the profile kept in `ops/agentkube/`. Run only one of them: the code works once.

(In the console, the same is under **Settings › Execution & Gateway › Pair a gateway**. Don't run the console's copied command either; use 2.3.)

Save the sandbox profile (from `~/project`):
```bash
docker run --rm --entrypoint cat agentkubeapp/gateway:0.4.0-dev /usr/share/agentkubeapp/seccomp.json > ops/agentkube/agentkube-seccomp.json
```

### 2.3 Start the gateway by hand (from `~/project`; replace `<CODE>`)
```bash
docker run -d --name agentkubeapp-gateway --restart unless-stopped --security-opt seccomp="$PWD/ops/agentkube/agentkube-seccomp.json" -e AGENTKUBEAPP_URL=https://agentkube.app -e AGENTKUBEAPP_PAIR=<CODE> -p 127.0.0.1:14003:8800 -e AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:14003 -v agentkubeapp-gateway:/data agentkubeapp/gateway:0.4.0-dev
```
- 14003 is the port on your machine, bound to localhost only. 8800 stays inside the container.
- The port serves local previews only.

### 2.4 Check it
**In your terminal.** The status shows online or offline, version, image, sandbox, tools and the local container:
```bash
aka gateway status
```
The logs should say `paired` and `sandbox: sealed`:
```bash
aka gateway logs --tail 100 --follow
```
(From `~/project`, `docker logs -f agentkubeapp-gateway` shows the same.)

If pairing was refused (with 2.3: the code was used or had expired), remove the container and start again: run 2.1 again, or get a new code and run 2.3 again. The data volume is kept.
```bash
docker rm -f agentkubeapp-gateway
```

> **Sandbox:** if the gateway can't keep tool runs apart from itself on your host, it refuses the tool run and says why. Tools can't read the gateway's keys or `/data/.env`. The gateway uses a separate user where it can, and a user namespace of its own where it can't, for example with `no-new-privileges`.

### 2.5 Tag the gateway (optional, in your terminal)
Tags record which environment and project a gateway serves, plus any `key=value` you choose. They are kept in your repository's `gateways.yaml`, the same file the console's **Settings › Execution & Gateway › Edit tags** saves. In the CLI, gateways are the only thing with tags today.

List your gateways with their tags:
```bash
aka gateway tag
```
Set tags on one gateway, by its id or name:
```bash
aka gateway tag <gateway> environment=dev project=example-org
```
`name=<name>` sets the name shown in place of the gateway's hostname:
```bash
aka gateway tag <gateway> name=my-server
```
Remove tags (one key, or several separated by commas):
```bash
aka gateway tag <gateway> --remove project
```
- The `environment` tag gives Go live (`aka golive`) one row per environment the gateways are tagged with.
- Pushing tags to the gateway and routing by tag are coming soon.

---

## Phase 3. Single sign-on with Entra

### 3.1 Hand the R2 secret to the CLI as a file (from `~/project`)
If you ran the script in Appendix A, the secret is in `ops/entra/out/entra-output.env`. This copies it without showing it:
```bash
docker run --rm -v "$PWD:/w" -w /w alpine sh -c 'grep "^AGENTKUBE_SSO_CLIENT_SECRET=" ops/entra/out/entra-output.env | cut -d= -f2- > ops/agentkube/entra-sso-secret.txt && chmod 600 ops/agentkube/entra-sso-secret.txt && echo saved'
```
If you used 0.5 directly, copy `ops/entra/out/agentkube-sso-secret.txt` the same way:
```bash
docker run --rm -v "$PWD:/w" -w /w alpine sh -c 'cp ops/entra/out/agentkube-sso-secret.txt ops/agentkube/entra-sso-secret.txt && chmod 600 ops/agentkube/entra-sso-secret.txt && echo saved'
```

### 3.2 Turn on SSO (in your terminal)
Pick how people join:

| You want | Use |
|---|---|
| People join only when invited | `--join off` |
| People in your allowed groups join through SSO, with only the roles their groups give (new in 0.3.0) | `--join on --default-role none` |

This guide uses invites:
```bash
aka sso set --provider entra --tenant <TENANT_ID> --client-id <R2_APP_ID> --client-secret-file ./entra-sso-secret.txt --domains example.org --join off
```
```bash
aka sso test
```
```bash
rm entra-sso-secret.txt
```
```bash
aka sso
```

### 3.3 Allow the groups that feed teams and groups (in your terminal)
Find their IDs:
```bash
aka sso groups search Grp-
```
Add the two team groups. `aka sso groups add` takes one ID per call, so loop:
```bash
for id in <REVIEWERS_ID> <MARKETING_ID>; do aka sso groups add "$id"; done
```
Add the agent-builders group the same way; Phase 4.3 links it to an organization group:
```bash
aka sso groups add <AGENT_BUILDERS_ID>
```
Each group's name is read from the directory.
```bash
aka sso groups
```

---

## Phase 4. Teams and groups from Entra

Members sync from the Entra groups every 15 minutes, at each sign-in, and on demand. Empty groups give empty teams, which is fine to start with.

### 4.1 Teams fed from Entra groups (in your terminal)
New in 0.3.0: one command per team. Reviewers approve the short video and the carousel in the Inbox; Marketing chats with the two content agents.
```bash
aka teams add team-reviewers --name Reviewers --members-from entra:<REVIEWERS_ID> --channels chat
```
```bash
aka teams add team-marketing --name Marketing --members-from entra:<MARKETING_ID> --channels chat
```
Sync now, then check:
```bash
aka teams sync
```
```bash
aka teams
```
```bash
aka teams members team-reviewers
```
To switch an existing team to a group, or back to a list of emails:
```bash
aka teams members team-reviewers from entra:<REVIEWERS_ID>
```
```bash
aka teams members team-reviewers from off
```

### 4.2 Or keep teams in `teams.yaml`
Teams are also kept in the project's `teams.yaml`, so you can keep them as a file in your repository. See what's there; it may say the file doesn't exist yet:
```bash
aka files show teams.yaml
```
Write `ops/agentkube/teams.yaml` and keep it git-ignored:
```yaml
teams:
  team-reviewers:
    name: Reviewers
    members_from: entra:<REVIEWERS_GROUP_ID>
    channels: [chat]
  team-marketing:
    name: Marketing
    members_from: entra:<MARKETING_GROUP_ID>
    channels: [chat]
```
If `aka files show` listed other teams, keep them in the file too. Save it; the save shows the change and asks first.
```bash
aka files save teams.yaml --file teams.yaml
```
To add email later, give a team `email: <mailbox>` and `channels: [chat, email]` and save again. Or edit the team directly:
```bash
aka teams add team-marketing --email <team-mailbox@example.org> --channels chat,email
```

### 4.3 People who build agents: a group linked to Entra (in your terminal)
New in 0.3.0. Link an organization group to `Grp-Agent-Builders`, so everyone in it gets the `builder` role:
```bash
aka groups create "Agent builders" --role builder --members-from entra:<AGENT_BUILDERS_ID>
```
```bash
aka groups sync
```
```bash
aka groups
```
To give an Entra group a role on **one project** only:
```bash
aka project example-org team add entra:<REVIEWERS_ID> viewer
```
```bash
aka project example-org team
```

### 4.4 Invite people individually (in your terminal)
For people who aren't in a linked group:
```bash
aka members invite <tech-lead-email> --role admin
```
```bash
aka members invite <agent-builder-email> --role builder
```
Or invite many from a CSV file:
```bash
aka members invite --file people.csv --role viewer
```
```bash
aka members
```

---

## Phase 5. What the tools need on the gateway

The example tools need **no secrets**, so nothing goes in the gateway's `/data/.env`. What they need is in the **dev** image, or is installed on the gateway the first time a tool runs:

| Tool | Needs | Where it comes from |
|---|---|---|
| `app-preview-write`, `app-preview-run` | Node.js and npm | In the dev image. The app's own npm packages are installed when the app is built |
| `short-video` | Python 3, Chromium, and the pip package `imageio-ffmpeg` (it brings ffmpeg) | Python and Chromium are in the image. The package is installed on the first run |
| `html-to-image-carousel` | Chromium | In the image |

### 5.1 Packages waiting for approval (in your terminal)
If a package is held for a security advisory, an Owner has to approve it before it is installed. An Owner in the chat is asked there; it also shows in the Inbox, and the agent's turn carries on once it is approved:
```bash
aka inbox
```
```bash
aka inbox approve <id>
```
After the first runs, see what each agent's tools installed on your gateway:
```bash
aka agent short-video packages
```
```bash
aka agent app-maker packages
```

---

## Phase 6. Agents and tools

The agent and tool definitions are Markdown files in the repository:

| File | What it is |
|---|---|
| `agents/app-maker.md` | Coding agent: builds a React + Vite app from your description, writes it one file at a time with `app-preview-write`, then starts it with `app-preview-run` and gives you the live preview link. A change rewrites only the files that change and refreshes the preview |
| `agents/short-video.md` | Short-video agent: a brief, a 5-slide storyboard, then a 15-second vertical MP4 (1080×1920) with burned-in captions for LinkedIn and Instagram, the Reviewers' approval, and the final video saved to files |
| `agents/linkedin-carousel.md` | Carousel agent: from the project's knowledge only, a 6-slide LinkedIn carousel (1080×1350, one PNG per slide and one PDF), the post text and a claims note with the source of every claim, sent to the Reviewers as a draft for approval |
| `tools/short-video/TOOL.md`, `tools/short-video/render.py` | Renders 5 slides written as HTML with Chromium and encodes them into a 15-second 1080×1920 H.264 MP4 with no audio (3 seconds per slide) |
| `tools/html-to-image-carousel/TOOL.md` | Renders a carousel slide written as HTML into a 1080×1350 PNG, and the slides into a PDF, with the gateway's html-to-image block |
| `validate.mjs` | Checks all of the above offline with AgentKube.app's own parsers |

`app-preview-write` and `app-preview-run` have no files to save: they come with the gateway (its `app-preview` skill). The app's preview opens at `http://localhost:14003/<org>/app-maker/<id>/` and stays up for 30 minutes by default.

> **Nothing is posted:** the short-video and carousel agents only make drafts and save files. Posting to LinkedIn stays with a person.

### 6.1 Validate offline (from `~/project`, no network)
Both runs should end with `0 error(s)`:
```bash
docker run --rm --network none -v "$PWD/ops/agentkube:/work:ro" -w /work --entrypoint node agentkubeapp/cli:0.4.0 validate.mjs
```
```bash
docker run --rm --network none -v "$PWD/ops/agentkube:/work:ro" -w /work --entrypoint node agentkubeapp/gateway:0.4.0-dev validate.mjs
```

### 6.2 Create the three agents (in your terminal)
```bash
aka agent new app-maker "Builds a small web app from your description with React and Vite, page navigation and no server part, writes it one file at a time, and shows a live preview of it on the gateway. A change rewrites only the files that change and refreshes the preview."
```
```bash
aka agent new short-video "Plans a 5-slide storyboard from a short brief (topic, key message, audience, call to action), then makes a 15-second vertical 1080x1920 MP4 slideshow with burned-in captions for LinkedIn and Instagram, revised until the Reviewers team approves it in the Inbox, then saves the final video. Never posts anything."
```
```bash
aka agent new linkedin-carousel "Makes a 6-slide LinkedIn carousel (1080x1350, one PNG per slide and one PDF), the post text (under 1,300 characters, 3 hashtags) and a claims note naming the source of every claim, using only the project's knowledge. Sends all of it to the Reviewers team's Inbox as a draft for approval and never posts anything."
```
The carousel agent writes only from the project's knowledge, so add the documents it should use (for example your product docs and brand rules):
```bash
aka knowledge add <file>
```
```bash
aka agents
```
Check where each agent's file lives. The `File` line should say `agents/<name>.md`. If it says something else, use that path in 6.4.
```bash
aka agent app-maker show
```
```bash
aka agent short-video show
```
```bash
aka agent linkedin-carousel show
```

### 6.3 Save the tools (in your terminal)
Save the tools first, because the agents use them. `--new` creates a file that isn't in the repository yet; to change one that is, leave `--new` out. Each save shows the change and asks first.
```bash
for f in tools/short-video/TOOL.md tools/short-video/render.py tools/html-to-image-carousel/TOOL.md; do aka files save "$f" --file "$f" --new; done
```
`aka tools` should list `short-video` and `html-to-image-carousel`, and the gateway's `app-preview-write` and `app-preview-run`:
```bash
aka tools
```

### 6.4 Save the three agents (in your terminal)
```bash
for a in app-maker short-video linkedin-carousel; do aka files save "agents/$a.md" --file "agents/$a.md"; done
```
```bash
aka agent app-maker steps
```
```bash
aka agent short-video steps
```
```bash
aka agent linkedin-carousel steps
```
Check that everything the steps use exists (the same for the other two):
```bash
aka agent short-video check
```

### 6.5 Run the tools on your gateway (in your terminal)
The React app's live preview must be served on your machine (port 14003), and the video and the carousel are rendered with the gateway's Chromium, so all four tools run on your gateway:
```bash
for t in app-preview-write app-preview-run short-video html-to-image-carousel; do aka tools runs-on "$t" my-server; done
```
```bash
aka tools runs-on
```

---

## Phase 6A. Use the agents

Everything here runs **in your terminal**. Files you download go to `./out/` (that is `ops/agentkube/out/`), or to the folder you give with `--out`; keep it git-ignored.

### 6A.1 Chat with an agent
Open a conversation. Answers stream in; `y`/`n` answers an approval asked in the chat, and Ctrl-C stops the running turn:
```bash
aka agent app-maker chat
```
```bash
aka agent short-video chat
```
```bash
aka agent linkedin-carousel chat
```
Inside the chat, type `/` for its commands:

| Command | What it does |
|---|---|
| `/files` | Files the agent makes: `ask` (the default), `always` or `never` saved to `./out/` |
| `/attach <file>` | Sends a file with your next message: an image, PDF, Word, Excel, text, code, video, sound or zip file |
| `/context` | What the model sees and what it cost |
| `/model`, `/complexity`, `/mode`, `/test` | This conversation's model, effort, mode and test mode |
| `/clear` | Clears results, files or the conversation, or starts over |
| `/stop` | Stops the running turn |
| `/new` | Starts a new conversation |
| `/exit` | Leaves |

Or send **one message** and get one answer and its files, without opening the chat. `--yes` answers yes to approvals asked in the chat and saves the files to `./out/` without asking. It never approves packages that AgentKube.app holds for a security advisory: an Owner answers those in the chat or in the Inbox:
```bash
aka agent app-maker run "A one-page site for a bakery: home, menu and contact pages"
```
```bash
aka agent short-video run "Topic: our new release. Key message: setup in one afternoon. Audience: IT leads. Call to action: book a demo."
```
```bash
aka agent linkedin-carousel run "A carousel on what's new in our latest release"
```
A conversation that started here can't be reopened in the chat. `aka conversation <id>` shows it (6A.2), and an approval in the Inbox (6A.4) carries it on by itself. A conversation that started in an AI app can go on here: `aka conversation <id> continue`.

### 6A.2 See your conversations
The Conversations list, with the console's filters:
```bash
aka conversations
```
```bash
aka conversations --agent short-video --date 7d
```
One conversation: its transcript, team decisions and files:
```bash
aka conversation <id>
```

### 6A.3 Get the results
List a conversation's files, with whether each is saved:
```bash
aka conversation <id> files
```
View one as the console's Viewer does: text is printed, a site gives its preview link, and anything else (a video, an image, a PDF) is saved to `./out/`. `--open` opens it:
```bash
aka conversation <id> files view <name> --open
```
A zip that a person sent and that holds a website shows its files first, then asks before it makes a link: anyone who has the link can open the site for 24 hours, without signing in. `--yes` answers yes without asking.

Download one file, or all of them:
```bash
aka conversation <id> files download <name>
```
```bash
aka conversation <id> files download --all --out ./results
```
All in one zip, with the folders kept (saved as `./out/<id>.zip`):
```bash
aka conversation <id> files download --all --zip
```
Save a file to the repository (`--path` picks where):
```bash
aka conversation <id> files save <name>
```
Delete the files that weren't saved (it asks first):
```bash
aka conversation <id> files delete-unsaved
```
What agents make in a conversation is kept on your gateway until the conversation is deleted, or for the number of days set with `aka org keep-days`.

**The React app (`app-maker`):** its live preview opens at `http://localhost:14003/<org>/app-maker/<id>/` on the computer that runs the gateway. The agent gives you the link in the chat. For a file the Viewer shows as a site, `aka conversation <id> files view <name>` prints its preview link too.

### 6A.4 Approvals for the video and the carousel
`short-video` and `linkedin-carousel` send their drafts to the Reviewers team. Reviewers decide in the Inbox; the agent's turn carries on once they approve:
```bash
aka inbox
```
```bash
aka inbox <id>
```
```bash
aka inbox files <id>
```
```bash
aka inbox approve <id> "Looks good"
```
```bash
aka inbox changes <id> "Shorter captions on slide 3"
```

---

## Phase 7. Keys for the portal

Keys are **printed once**. Paste each one straight into `portal/.env` and nowhere else.

### 7.1 API key (in your terminal)
For server-to-server calls. It goes in `AGENTKUBE_API_KEY`.
```bash
aka keys create --label portal --scope api --agent app-maker,short-video,linkedin-carousel --team team-reviewers,team-marketing
```

### 7.2 Widget key (in your terminal)
For the chat widget embedded in the portal. It goes in `AGENTKUBE_WIDGET_KEY`.
```bash
aka keys create --label portal-widget --scope widget
```
Allow the portal's address to use the widget:
```bash
aka keys origins add http://localhost:14001
```
```bash
aka keys
```
```bash
aka keys origins
```

### 7.3 Organization id
The `id` goes in `AGENTKUBE_ORG`:
```bash
aka org --json
```

### 7.4 Restart the portal so it reads the new values (from `~/project`)
```bash
docker compose -f portal/docker-compose.yml up -d --force-recreate
```
Check which `.env` values are set. This shows names only, never values:
```bash
docker run --rm -v "$PWD:/w" -w /w alpine sh -c 'grep -E "^[A-Z_]+=" portal/.env | sed "s/=.\{1,\}/=(set)/"'
```

> If you changed the portal's own pages or code, rebuild as well, because `--force-recreate` alone reuses the old image:
> ```bash
> docker compose -f portal/docker-compose.yml up -d --build --force-recreate
> ```

---

## Phase 8. Change control and the audit log

New in 0.3.0. Every step here is optional for a first setup. The audit log (8.4) records everything from Phase 1 onwards either way.

### 8.1 Release managers (in your terminal)
A **Release manager** can start deploys on any environment, and update or re-pair gateways on protected ones. A role can be limited to some environments:
```bash
aka members role <release-lead-email> release-manager --env prod
```
Or give it to a whole group, here one linked to Entra:
```bash
aka groups role <group-id> release-manager --env prod
```
You can only give a role within the environments your own roles cover.

### 8.2 Protected environments
- Environments named `prod`, `production`, `prd` or `live` are protected automatically.
- To protect another environment, set `protected: true` in its file, `environments/<name>.yaml`, and save it. In your terminal:
```bash
aka files save environments/qa.yaml --file environments/qa.yaml
```
The console shows each environment's protection read-only, with the file to edit.

On a protected environment:
- only an Owner, Admin or Release manager can update a gateway or get a pairing code (starting a deploy needs one of these roles on every environment);
- an Owner or Admin can turn protection on, and only the Owner can turn it off.

Agent runs are never blocked.

### 8.3 Deploy the gateway through GitHub (optional, in your terminal)
This applies when your gateway runs from a pipeline rather than by hand.

1. Connect GitHub to the organization. This is for an Owner or Admin; it opens GitHub to install AgentKube.app's GitHub App.
```bash
aka alm connect github
```
2. Link your own GitHub account. It is used to check that the person who starts a deploy isn't the one who approves it, and starting a deploy to a protected environment needs it.
```bash
aka github link
```
```bash
aka github status
```
3. Add a gateway through GitHub. This opens a pull request with the pipeline files for each environment; add `--no-change` to get the files only.
```bash
aka gateway add --via github --repo <owner/repo> --env dev,prod
```
4. Start a deploy and follow it. A deploy to a protected environment waits for its approvers in GitHub.
```bash
aka gateway deploy <gateway> --env prod
```
```bash
aka gateway deploys <gateway> --watch
```
5. Update or roll back the same way:
```bash
aka gateway update <gateway> --via github --to <version>
```
```bash
aka gateway rollback <gateway>
```

A refused deploy says why. On a protected environment these rules apply:
- the person who wrote the change can't start the deploy;
- the person who starts it can't approve it;
- the environment needs required reviewers in GitHub.

An Owner or Admin can override with `--override --reason "<text>"`, and the override is recorded.

### 8.4 The audit log (in your terminal)
The log records sign-ins, invitations, role and group changes, group syncs, SSO changes, gateway changes, deploys, overrides, protection changes and Inbox decisions. It shows **Who** (with their role), **What**, and **From** (Console, CLI, SDK or the AI app's name).
```bash
aka audit
```
Filter by time, person, action, gateway or project:
```bash
aka audit --from 2026-12-01 --actor <email>
```
Export to Excel. You get the same columns as the console's **Export to Excel**; keep the file git-ignored.
```bash
aka audit export --out audit.xlsx
```

**Seeing SSO end to end:**
1. A member of `Grp-Agent-Builders` runs `aka login --sso example-org`.
2. `aka whoami` shows the `builder` role from the linked group.
3. `aka audit` shows the sign-in and the group sync.

---

## Phase 9. Status check

Everything in one pass, **in your terminal**:
```bash
aka --version
```
```bash
aka whoami
```
```bash
aka org
```
```bash
aka projects
```
```bash
aka gateway status
```
```bash
aka gateway secrets
```
```bash
aka sso
```
```bash
aka sso groups
```
```bash
aka teams
```
```bash
aka groups
```
```bash
aka agents
```
```bash
aka tools
```
```bash
aka tools runs-on
```
```bash
aka keys
```
```bash
aka keys origins
```
```bash
aka members
```
```bash
aka audit
```

What "done" looks like:
- **Gateway:** online, sealed, tools ≥ 4.
- **SSO:** set, groups claim, three allowed groups.
- **Teams:** 2 (Reviewers and Marketing), each fed from its Entra group.
- **Groups:** "Agent builders", linked to `Grp-Agent-Builders`, role builder.
- **Agents:** 3: `app-maker`, `short-video`, `linkedin-carousel`.
- **Tools:** all 4 on `my-server`: `app-preview-write`, `app-preview-run`, `short-video`, `html-to-image-carousel`.
- **Gateway secrets:** none missing (these tools need none).
- **Keys:** an API key and a widget key, with your origin listed.
- **Audit log:** your setup steps, each with From.

Also check the containers (from `~/project`; add `--filter name=docker-aka` if you run the CLI in Docker):
```bash
docker ps -a --filter name=app-entra --filter name=agentkubeapp-gateway
```

---

## Phase 10. Monitor usage and costs

Everything here runs **in your terminal**. Costs come from your own model keys. Token counts are exact; every `$` is an estimate from the price table.

### 10.1 This project
Model calls, saving from caching, conversations, model cost (the builder included), hand-offs and failed checks, per day, per agent, by model and per environment. The window is 30 days unless you pick `7d`, `30d`, `90d` or `all`:
```bash
aka monitor
```
```bash
aka monitor --window 7d
```
One agent, and its cost by model:
```bash
aka monitor short-video --window 30d
```
```bash
aka monitor app-maker --by-model --window 30d
```
Per environment, all time:
```bash
aka monitor --by-environment
```
How many conversations each agent has had, the last one and by source:
```bash
aka monitor --stats
```

### 10.2 The whole organization (Owner or Admin)
Cost by project, and the organization's models with each one's share:
```bash
aka monitor --org --by-project --window 30d
```
```bash
aka monitor --org --by-model --window all
```

### 10.3 While you work
- In a chat, `/context` shows what the model sees and what it cost so far.
- `aka agent <name> test [<case>]` shows the estimated cost of a real test run and asks y/N first.
- `aka status` shows the connection, version, projects, agents, environments and what is waiting on you.
- `aka gateway packages` shows what is installed on your gateway, why and its size.

The `aka` commands here take `--json` for scripts.

---

## Appendix A. The Entra setup script

This script does all of Phase 0 in one run, inside `app-entra`:
- it creates the five groups;
- it creates the **AgentKube.app** app registration, with the groups claim, its service principal, the Graph permissions and admin consent;
- it writes the IDs and the client secret to `out/`.

It never prints the secret. It is safe to run again: it reuses the groups and the app it finds. Each run adds a new client secret, so remove old ones in Entra when you're done.

1. Save it as `ops/entra/setup-entra.sh` (keep `ops/entra/out/` git-ignored).
2. Get the redirect URI with `aka sso steps --provider entra` (Phase 0.4).
3. Inside `app-entra`, after `az login` (Phase 0.2), run:
```bash
bash setup-entra.sh "<REDIRECT_URI_FROM_0.4>"
```

```bash
#!/usr/bin/env bash
# setup-entra.sh: the Entra side of AgentKube.app SSO, teams and groups. Run inside app-entra after az login.
set -euo pipefail
REDIRECT_URI="${1:?usage: bash setup-entra.sh <redirect URI from aka sso steps>}"
APP_NAME="AgentKube.app"
GRAPH=00000003-0000-0000-c000-000000000000
# Microsoft Graph permission ids: openid, profile, email (delegated); GroupMember.Read.All (application); User.Read (delegated)
OPENID=37f7f235-527c-4136-accd-4a02d197296e
PROFILE=14dad69e-099b-42c9-810b-d002981feec1
EMAIL=64a6cdd6-aab1-4aaf-94b8-3cc8405e90d0
GROUPMEMBER_READ_ALL=98830695-27a2-44f7-8c18-0c3ebc9698f6
USER_READ=e1fe6dd8-ba31-4d61-89e7-88639da4683d
GROUPS=(Grp-Portal-Admins Grp-IT Grp-Agent-Builders Grp-Reviewers Grp-Marketing)

umask 077
mkdir -p out

# 1. Security groups (reused when they exist)
pairs=()
for g in "${GROUPS[@]}"; do
  id=$(az ad group list --filter "displayName eq '$g'" --query "[0].id" -o tsv)
  if [ -z "$id" ]; then
    id=$(az ad group create --display-name "$g" --mail-nickname "$g" --query id -o tsv)
    echo "created group $g"
  fi
  pairs+=("$g=$id")
done
printf '%s\n' "${pairs[@]}" > out/group-ids.txt
GROUP_IDS=$(IFS=,; echo "${pairs[*]}")

# 2. The SSO app registration, with security group IDs in the sign-in token
APP_ID=$(az ad app list --display-name "$APP_NAME" --query "[0].appId" -o tsv)
if [ -z "$APP_ID" ]; then
  APP_ID=$(az ad app create --display-name "$APP_NAME" --sign-in-audience AzureADMyOrg --web-redirect-uris "$REDIRECT_URI" --query appId -o tsv)
  echo "created app $APP_NAME"
fi
az ad app update --id "$APP_ID" --web-redirect-uris "$REDIRECT_URI" --set groupMembershipClaims=SecurityGroup

# 3. Its service principal
if [ -z "$(az ad sp list --filter "appId eq '$APP_ID'" --query "[0].id" -o tsv)" ]; then
  az ad sp create --id "$APP_ID" --query id -o tsv > /dev/null
fi

# 4. Graph permissions, without User.Read, then admin consent
az ad app permission add --id "$APP_ID" --api "$GRAPH" --api-permissions \
  "$OPENID=Scope" "$PROFILE=Scope" "$EMAIL=Scope" "$GROUPMEMBER_READ_ALL=Role" 2> /dev/null || true
az ad app permission delete --id "$APP_ID" --api "$GRAPH" --api-permissions "$USER_READ" 2> /dev/null || true
sleep 20   # Entra takes a moment before the new permissions can be consented to
az ad app permission admin-consent --id "$APP_ID"

# 5. A client secret, straight to a file (never printed)
TENANT_ID=$(az account show --query tenantId -o tsv)
SECRET=$(az ad app credential reset --id "$APP_ID" --append --display-name agentkube-sso --query password -o tsv)
{
  echo "TENANT_ID=$TENANT_ID"
  echo "AGENTKUBE_SSO_CLIENT_ID=$APP_ID"
  echo "AGENTKUBE_SSO_CLIENT_SECRET=$SECRET"
  echo "GROUP_IDS=$GROUP_IDS"
} > out/entra-output.env
unset SECRET
chmod 600 out/entra-output.env out/group-ids.txt

echo
echo "Done."
echo "  Tenant:    $TENANT_ID"
echo "  Client id: $APP_ID"
echo "  Group IDs: out/group-ids.txt"
echo "  Secret:    out/entra-output.env (not shown)"
echo "Next: Phase 3.1 hands the secret to the CLI; Phase 3.2 turns on SSO."
```

What each output is for:

| Value | Used in |
|---|---|
| `TENANT_ID` | `aka sso set --tenant` (3.2) |
| `AGENTKUBE_SSO_CLIENT_ID` | `aka sso set --client-id` (3.2) |
| `AGENTKUBE_SSO_CLIENT_SECRET` | `aka sso set --client-secret-file`, by way of 3.1 |
| Group IDs | `aka sso groups add` (3.3), `--members-from entra:<id>` (4.1, 4.3), and the portal's `GROUP_IDS` |

If admin consent says a permission isn't found yet, wait a minute and run the script again.

---

## Troubleshooting

- **Bare `aka gateway` only lists the gateway commands, and bare `aka agent` lists the agents (as `aka agents`).** Use `aka gateway status`, `aka agents`, or `aka agent <name> show|steps`. In the `aka` home, typing `/` lists commands.
- **`docker start -ai <container>` looks stuck:** the container is already running. Press Enter, or use `docker exec -it <container> bash`.
- **Gateway pairing refused:** with the by-hand path (2.2–2.3), the code was used (often by running the console's own command) or it expired. Remove the container (`docker rm -f agentkubeapp-gateway`), then run `aka gateway install` (2.1), or get a new code with `aka gateway add` and start again (2.3).
- **`aka gateway install` says Docker isn't installed or isn't running:** start Docker Desktop or Docker Engine on the computer where `aka` runs. With the CLI in Docker (option D) there is no Docker inside the container; use 2.2–2.3.
- **`aka gateway install` says a container called `agentkubeapp-gateway` already exists:** start it with `aka gateway start`, or remove it with `docker rm -f agentkubeapp-gateway` (the data volume is kept) and install again.
- **`aka` isn't found after installing:** open a new terminal so it reads the PATH line the installer added. From the source code (option C), add the `export PATH=…` line the script printed to your shell profile.
- **Only some groups show up after sign-in:** check that the group-ID line wasn't cut short when it was pasted. Have the container write it to a file instead of copying from the terminal; the script in Appendix A does this.
- **A team or group stays empty:** check that its Entra group is allowed (`aka sso groups`), that admin consent covers `GroupMember.Read.All`, then run `aka teams sync` or `aka groups sync`.
- **Graph `Authorization_RequestDenied` when reading a user's groups with an app-only token:** use the token's `groups` claim (`groupMembershipClaims=SecurityGroup`), or grant the least-privilege Graph application permission for `transitiveMemberOf`.
- **No MFA prompt at sign-in:** expected when the browser profile is already signed in to a work account (single sign-on plus Security Defaults). It is not a missing control.
- **A command in this guide isn't known or isn't supported:** the CLI or the gateway is still on an earlier version. Update the CLI to 0.4.0 (`aka --version` shows it; with the CLI in Docker, recreate the container with `agentkubeapp/cli:0.4.0`), and update the gateway (A.3).
- **A deploy is refused:** the message says why (see 8.3). `aka gateway deploys <gateway>` shows the last ones, and `aka audit` shows who tried.
