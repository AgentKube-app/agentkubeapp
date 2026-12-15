# Deploy a gateway with GitHub

About 8 minutes to read. AgentKube.app can deploy and update a gateway through your GitHub repository: it opens a pull
request with the workflow, starts the workflow for an environment when someone presses **Start deploy**, and GitHub's
own reviewers approve it. The console, the CLI and the SDK call the same routes; each step below shows all three.

GitHub is the first provider. Commands take the provider's id (`github`) and print its own words ("pull request",
"workflow"), so the same steps will work for the next providers.

**On this page**

- [1. Connect GitHub (Owner or Admin)](#1-connect-github-owner-or-admin)
- [2. Add the gateway with the workflow](#2-add-the-gateway-with-the-workflow)
- [3. Release managers and protected environments](#3-release-managers-and-protected-environments)
- [4. Start the deploy, approve in GitHub](#4-start-the-deploy-approve-in-github)
- [5. Update and roll back](#5-update-and-roll-back)
- [6. The audit log](#6-the-audit-log)
- [Refusals](#refusals)
- [Related](#related)

## 1. Connect GitHub (Owner or Admin)

| Console | CLI | SDK |
|---|---|---|
| **Settings** › **Deployment & Pipelines** › **Connect** on GitHub | `aka alm connect github` | `almConnectUrl(aka, 'github')` |
| The same page: the providers, connected or not, and their **App permissions** | `aka alm` | `almProviders(aka)` |
| **Disconnect** (asks first) | `aka alm disconnect github` | `disconnectAlm(aka, 'github')` |

Connecting opens GitHub to install the AgentKube.app GitHub App on your account or organization (or to accept new
permissions), then waits until it shows connected. Disconnecting stops deploys through GitHub only: the organization's
and every project's repository link stay. Both are recorded in the audit log.

The App asks for these permissions, and no others:

| Permission | Level | Why |
|---|---|---|
| Contents | write | commit the deploy files to the pull request's branch |
| Metadata | read | list the repositories it may use |
| Pull requests | write | open the pull request with the files |
| Workflows | write | add the workflow file |
| Actions | write | start the workflow run for an environment |
| Environments | write | set the one-time pairing code as the environment's secret |
| Deployments | write | follow the run's deployment and its approval |

A permission GitHub hasn't granted yet shows as **update needed** under **App permissions** (with **Review the update on
GitHub**) and in `aka alm`; accept it in GitHub, then look again.

### Why AgentKube.app doesn't ask for Administration: write

The App never asks for GitHub's **Administration** permission. With it, the App could change the required reviewers and
branch rules that check its own deploys; without it, it can't. The console and the CLI say it in these words:

> AgentKube doesn’t ask for GitHub admin rights, so it can never change the reviewers and branch rules that check its own
> deploys. A repository admin runs this once, or turns on AgentKube under Settings › Environments › prod › Deployment
> protection rules.

So on each protected environment, a repository admin adds AgentKube.app's check once: either in GitHub
(**Settings** › **Environments** › the environment › **Deployment protection rules**, turn on the AgentKube.app App), or
with the line AgentKube.app gives an Owner or Admin when the gateway is added (`setupCommands` in the answer, with `why`):

```sh
gh api -X POST repos/<owner>/<repo>/environments/prod/deployment_protection_rules -F integration_id=<app id>
```

## 2. Add the gateway with the workflow

| Console | CLI | SDK |
|---|---|---|
| **Settings** › **Execution & Gateway** › **+ Add a gateway**: **Where will it run** (Azure Container Instances, Google Cloud Run or Docker), then **How** › **Deploy with GitHub**, then **Repository and environments** and **Files and checklist** | `aka gateway add --via github --repo <owner/repo> --env <env>,…\|all [--branch <branch>] [--folder <dir>] [--target aci\|cloudrun\|docker] [--no-change]` | `addGateway(aka, { target, via: 'github', alm: { repo, branch?, folder?, environments, openChange? } })` |

```sh
aka gateway add --via github --repo acme/infra --branch main --env dev,prod --target aci
```

AgentKube.app generates the deploy files and the workflow for each environment and opens a pull request in the
repository you named (with `--no-change`, or `openChange: false`, you get the files only, to commit yourself). The answer
also lists:

- **Once, in your cloud**: the trust that lets GitHub Actions sign in to Azure (OIDC) or Google Cloud (Workload Identity
  Federation) for this repository's environments only. AgentKube.app holds no cloud keys.
- **On GitHub**: each environment's variables and the required reviewers it needs.
- For an Owner or Admin, the setup line for each protected environment, and why it is theirs to run (above).

No pairing code is in the files: AgentKube.app sets a fresh one as the environment's secret just before each run. Merge
the pull request after your review: it deploys the first environment you listed (`dev` above). Every other environment
starts from **Start deploy** (step 4). Until each one pairs, the console shows a pending gateway card with each
environment's state.

The cloud set-up itself is in [Azure Container Instances](azure-container-instances.md) and
[Google Cloud Run](google-cloud-run.md); without GitHub, [Connect your gateway](connect-gateway.md).

## 3. Release managers and protected environments

Only an **Owner**, an **Admin** or a **Release manager** can start a deploy, on **every** environment (Infrastructure is
not enough). On a **protected** environment, updating the gateway and getting its pairing code are limited to them too.
Whoever wrote or opened the change can't start it (the builder is not the deployer); an Owner or Admin may override that
with a reason.

| Console | CLI | SDK |
|---|---|---|
| **Settings** › **Users & Groups** › **People** › **Edit roles** (Environments) | `aka members role priya@example.com release-manager --env prod` | `setMemberRoles(aka.client, email, ['release-manager'], { environments: ['prod'] })` |
| **Settings** › **Users & Groups** › **Groups** › the group (Environments) | `aka groups role g1 release-manager --env prod` | `updateGroup(aka.client, 'g1', { roles: ['release-manager'], environments: ['prod'] })` |
| **Deploy** › **Environments** › **Protected** (self-hosted; hosted: read-only, see below) | `aka env protect staging` · `aka env unprotect staging` | `protectEnvironment(aka, 'staging')` · `unprotectEnvironment(aka, 'staging')` |
| The same switch | `aka env` (the PROTECTED column) | `isProtectedEnvironment(env)` |

`prod`, `production`, `prd` and `live` (by name or tag) are protected unless set otherwise. Turning Protected on needs an
Owner or Admin; turning it off, the Owner. Every change is in the audit log.

**Where the switch is set:**

- **Hosted at AgentKube.app**: in the environment's file in your organization repository,
  `environments/<name>.yaml`:

  ```yaml
  # environments/staging.yaml
  protected: true
  ```

  The console shows the switch read-only with the file to edit, and `aka env protect` / `protectEnvironment` answer with
  the same hint: "Set `protected: true` in environments/staging.yaml to protect staging."
- **Self-hosted**: the switch itself, `aka env protect|unprotect` or `protectEnvironment` / `unprotectEnvironment`.

In GitHub, each protected environment must have **required reviewers**. Without them AgentKube.app refuses the deploy at
once and starts nothing:

```
✗ prod needs required reviewers in GitHub. Add them in Settings › Environments › prod.
```

### Link your GitHub account

Everyone who starts deploys to a protected environment links their GitHub account to their AgentKube.app account once.

| Console | CLI | SDK |
|---|---|---|
| **Settings** › **Profile** › **Link GitHub** | `aka github link` | `linkAlmIdentity(aka, 'github')` |
| **Settings** › **Profile** (the linked account) | `aka github status` | `almIdentity(aka, 'github')` |
| **Settings** › **Profile** › **Unlink GitHub** (asks first) | `aka github unlink` | `unlinkAlmIdentity(aka, 'github')` |
| Owner or Admin: **Settings** › **Users & Groups** › **People** › the member › **Remove GitHub link** | `aka github status --member <email>` · `aka github unlink --member <email>` | `almIdentity(aka, 'github', { member })` · `unlinkAlmIdentity(aka, 'github', { member })` |

Until you have, Start deploy on a protected environment is refused:

```
✗ Link your GitHub account before deploying to prod: Profile › Link GitHub in the console, or aka github link.
```

Unprotected environments (dev) are unchanged. One GitHub account links to one member of your organization. Linking,
unlinking and removing a link are recorded in the audit log.

### Why we ask you to link your GitHub account

SOC 2, SOX and ISO change control all ask the same thing: can you prove the person who pushed to production isn't the one
who approved it? Proving that needs a link between the two identities that someone has verified.

AgentKube.app knows you by the email you sign in with; GitHub knows you by your GitHub account. When you press Start deploy
and someone approves the run in GitHub, AgentKube.app has to know whether the approver is you. The link answers that
exactly: it is made by GitHub's own sign-in, so GitHub has verified you own the account, and AgentKube.app matches GitHub's
numeric user id (a renamed account still matches). With it, AgentKube.app refuses a prod run approved by the person who
started it or by an author of the change, and a dev run you start by hand from GitHub is tied to you.

What the link grants: identity only. The sign-in goes through the AgentKube.app GitHub App your organization already
installed. AgentKube.app reads your GitHub user id and username, then discards the token; it keeps no token and gets no
new access. It keeps your user id and username with the time you linked.

## 4. Start the deploy, approve in GitHub

| Console | CLI | SDK |
|---|---|---|
| The gateway card (or the pending gateway card) › **Start deploy** › pick the environment › confirm | `aka gateway deploy <gateway> --env <env>` | `deployGateway(aka, name, { env })` |
| The card follows it: **Waiting for approval in GitHub**, **Deploying**, **Online** or **Deploy failed**, with **Review in GitHub** and **Open run** | `aka gateway deploys <gateway> [--watch]` | `gatewayDeploys(aka, name)`, `gatewayDeploy(aka, name, id)`, `deployFinished(d)` |
| **Deploy failed** › **Retry** | `aka gateway deploy <gateway> --env <env>` again | `deployGateway()` again |
| **Override and start deploy** (reason required) | `--override --reason "<text>"` | `override: { reason }` |

```sh
aka gateway deploy acme-prod --env prod
#   Deploy acme-prod to prod · GitHub · image 0.3.0
#   ✓ workflow started · run #121
#   ● Waiting for approval in GitHub
aka gateway deploys acme-prod --watch     # follow it until it is online, failed or refused
```

**Start deploy is what starts the GitHub run.** AgentKube.app sets the one-time pairing code as the environment's secret,
then starts the workflow for that environment. GitHub's environment reviewers approve the run in GitHub; the gateway
pairs when it starts and shows online in the console and in `aka gateway status`.

- **On a protected environment** AgentKube.app always starts the run itself; there is no line to run by hand. If the App
  lacks the permission to start it, the deploy is refused (`cannot_start_run`) and nothing starts. AgentKube.app's check
  in GitHub refuses a run approved by the person who started it or by an author of the change; another reviewer
  approves it instead. A run started some other way is refused there too ("prod deploys start only from Start deploy in
  AgentKube."), and so is a re-run of a finished run: use **Retry**, which starts a new deploy under the same rules.
- **On an unprotected environment**, if GitHub doesn't let the App set the secret or start the run, the answer lists the
  lines to run instead, in order: the console under **Commands to run**, the CLI below the deploy, the SDK as
  `commands` on `deployGateway()`'s answer.

A refusal prints why and exits 1, for example:

```
✗ Start deploy · you opened or wrote this change; another Release manager or an Admin starts prod
  An Owner or Admin can override it with --override --reason "…".
```

An Owner or Admin can override AgentKube.app's own rules (never GitHub's reviewers) with a reason; it is recorded in the
audit log:

```sh
aka gateway deploy acme-prod --env prod --override --reason "Hotfix OPS-311; the only builder on call"
```

The SDK throws `DeployRefusedError` (an `ApiError` with `refusal`) when refused; see [Refusals](#refusals).

## 5. Update and roll back

| Console | CLI | SDK |
|---|---|---|
| The gateway card › **Update** (or **Update to {version}**) | `aka gateway update <gateway> --via github [--to <version>]` | `updateGateway(aka, name, { via: 'github', to? })` |
| The gateway card › **Roll back…** | `aka gateway rollback <gateway>` | `rollbackGateway(aka, name)` |

```sh
aka gateway update acme-prod --via github               # opens a pull request to the latest version
aka gateway update acme-prod --via github --to 0.3.0    # or a given one
aka gateway rollback acme-prod                          # back to the version before the last update
```

Merging the pull request deploys the first environment; start the others with Start deploy as above. Without `--via`,
`aka gateway update` is still the Docker update on this machine. On a protected environment, an update needs an Owner,
Admin or Release manager. A gateway whose version changed some other way shows **Updated outside AgentKube** on its
card and in `aka gateway status`, and is recorded in the audit log.

## 6. The audit log

Owners and Admins see every step above in the **Audit log** (left rail), with **Export to Excel**; from the CLI,
`aka audit` and `aka audit export --out <file.xlsx>`; from the SDK, `audit(aka, query)` and `auditExport(aka, query)`.

```sh
aka audit 50 --action gateway.deploy.override
aka audit export --out audit.xlsx --from 2026-12-01
```

See [the audit log](../start/hosted-console.md#the-audit-log) for its columns and filters.

## Refusals

One text for the console, the CLI and the SDK (`DeployRefusedError.refusal` is the code; `deployRefusalOf(e)` reads it
from any error). `{provider}` is GitHub today.

| Code | What you see |
|---|---|
| `not_release_manager` | Start deploy · needs Owner, Admin or Release manager in {environment} (you are {you}) |
| `builder_cannot_deploy` | Start deploy · you opened or wrote this change; another Release manager or an Admin starts {environment} |
| `override_needs_reason` | Override · give the reason (CLI: with `--reason "<text>"`) |
| `override_not_allowed` | Override · needs Owner or Admin (you are {you}) |
| `not_connected` | GitHub is not connected. Connect it in Settings › Deployment & Pipelines. (CLI: with `aka alm connect github`.) |
| `permission_missing` | GitHub needs the {permission} permission. Accept it in GitHub, then try again. |
| `via_required` | More than one deploy provider is connected; choose one (CLI: with `--via <provider>`). |
| `no_required_reviewers` | {environment} needs required reviewers in GitHub. Add them in Settings › Environments › {environment}. |
| `reviewers_unchecked` | AgentKube couldn’t check the required reviewers of {environment} in GitHub. Try again, or check them in Settings › Environments › {environment}. |
| `commit_unreadable` | AgentKube couldn’t read {branch} in GitHub, so it can’t tie the deploy to its run. Try again. |
| `cannot_start_run` | GitHub App needs {permission} to start deploys to {environment}. Ask your GitHub admin to approve it. |
| `identity_not_linked` | Link your GitHub account before deploying to {environment}: Profile › Link GitHub in the console, or aka github link. |

## Related

- [Roles and access](../concepts/roles-and-access.md)
- [CLI reference](../reference/cli.md)
- [SDK reference](../reference/sdk.md#deploy-a-gateway-through-github-alm-providers)
- [Connect your gateway](connect-gateway.md)
