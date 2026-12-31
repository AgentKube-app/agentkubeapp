# The hosted console

What AgentKube.app's console looks like when you sign in. The screenshots show an example workspace,
"Northwind Health" (a fictional clinic), started from the example on sign-up.

**On this page**

- [A project](#a-project)
- [An agent's steps](#an-agents-steps)
- [The project repository](#the-project-repository)
- [The project team](#the-project-team)
- [Users, groups and single sign-on](#users-groups-and-single-sign-on)
- [Gateways: Execution & Gateway](#gateways-execution--gateway)
- [Deployment & Pipelines](#deployment--pipelines)
- [The audit log](#the-audit-log)
- [Your profile and your GitHub account](#your-profile-and-your-github-account)
- [Related](#related)

The left side is the same on every page: your projects, and under the open project its Requirements, Conversations,
Agents (each agent by name), Tests, Go live, Monitor, Project repository and Project team. Below them are the
organization's Inbox, Audit log (Owners and Admins), Gallery, Repository and Settings, then the connection line
("Hosted · all services active") and who you are signed in as.

## A project

A project groups agents with their requirements, conversations and team. Its requirements live in
`projects/<slug>/requirements.md` and show beside the conversation that shaped them.

![A project: the requirements document beside the conversation that drafted it](../assets/hosted/project.png)

Create one from **+ New** in the sidebar or with `aka project new <name>`.

## An agent's steps

Open an agent and choose **Steps**: each step as a card (scripted, guided or autonomous), what it captures, where it
goes next, and the Guardrails. On the right are the agent's settings: model, engine, tools, skills, knowledge, channels,
memory, schedules and the tool packages installed on your gateway. Edits write to the agent's file,
`agents/<name>.md`.

![An agent's steps, with its settings on the right](../assets/hosted/agent-steps.png)

The same from the terminal: `aka agent <name> steps` (or `show`), and `aka agent <name> edit` to change it in a
conversation with the builder.

## The project repository

Every file the project owns, as a tree: agent files, step instructions, requirements. Open a file to read it rendered or
in the editor; **Edit in chat** opens the builder on it. The badge says where the file is kept (your workspace, or your
own GitHub repository once you connect one).

![The project repository: the agent files and one opened](../assets/hosted/project-repository.png)

From the terminal: `aka files`, `aka files show <path>`, and `aka project <name> repo` for where the files are kept.

## The project team

**Project team** lists who can work on this project and their roles, which can be limited to environments. Groups can
be added to the project from the group picker: **Made here** (groups from **Settings** › **Users & Groups**) or **From
your directory** (Entra groups an Owner allowed). People inherit roles from their groups, shown as "{roles} from
{group} (Entra ID)"; only the groups added here see the project. **Project team** › **Audit log** shows the audit log
for this project only (Owners and Admins).

![The project team: people and their roles on this project](../assets/hosted/project-team.png)

**Hand-off teams** are the people an agent hands a conversation to: each team's hours, members, where it receives
hand-offs (Inbox, email) and which agents hand off to it. They are stored in `teams.yaml`.

![Hand-off teams: on-call nurses and billing, with their hours and agents](../assets/hosted/handoff-teams.png)

From the terminal: `aka teams`, `aka members`, `aka groups`, `aka project <name> team`.

## Users, groups and single sign-on

**Settings** › **Users & Groups** has four parts: People, Pending invitations, Groups and Roles.

- **People**: each member's roles, with **Edit roles** and the environments each role covers (all, or named ones). An
  Owner or Admin also sees a member's linked GitHub account here and can **Remove GitHub link**.
- **Groups**: **New group** and **Edit group**. Members are either **Typed emails** or **From a directory group** (an
  Entra group an Owner allowed; its members are synced every 15 minutes and at each sign-in, read only here, with
  **Sync from directory**). **Environments** limits the group's roles to some environments.
- **Roles**: the roles matrix, and the Release manager's actions (Start a gateway deploy: who, the rule, the reviewers
  line and where in the console).

**Settings** › **Identity & SSO** sets up single sign-on (each setup value has a copy button) and the directory groups
groups may use. **Default role: None** gives people who join by single sign-on no organization role: they see only the
projects their groups are granted.

| Console | CLI | SDK |
|---|---|---|
| People › **Edit roles** (Environments) | `aka members role <email> <role> --env <env>,…\|all` | `setMemberRoles(client, email, roles, { environments })` |
| Groups › **New group** | `aka groups create <name> [--members-from entra:<id>] [--env …]` | `createGroup(client, { name, membersFrom?, environments? })` |
| Groups › **Sync from directory** | `aka groups sync [<id>]` | `syncGroups(client, id?)` |
| Identity & SSO › **Default role: None** | `aka sso set --default-role none` | `setSso(client, { defaultRole: 'none' })` |

See [Roles and access](../concepts/roles-and-access.md).

## Gateways: Execution & Gateway

**Settings** › **Execution & Gateway** lists your gateways. **+ Add a gateway** opens a panel:

1. **Where will it run**: **Docker**, **Podman**, **Azure Container Instances** or **Google Cloud Run** (the others are
   greyed until they ship).
2. Its name, environment and tags, the **Image**, and (Docker, Podman) the **Port** on that machine.
3. **How**: **Run the commands** (the pairing code, the commands and, for a cloud, two scripts to **Download**), or
   **Deploy with GitHub** when GitHub is connected (then **Repository and environments** and **Files and checklist**:
   open a pull request or download the files).

Each gateway's card shows its connection, its image and version, how it was deployed (**Deployed by**, **Open run**),
**Update** and **Roll back…**, and **Start deploy** for an Owner, Admin or Release manager (with **Override and start
deploy** for an Owner or Admin). A gateway whose version changed outside AgentKube.app shows **Updated outside
AgentKube**. On a protected environment, **Update now**, **Re-pair** and **Get a new code** are faded, with the reason,
for anyone but an Owner, Admin or Release manager. **Manage it on its machine** lists the commands to run where the
gateway runs.

| Console | CLI | SDK |
|---|---|---|
| **+ Add a gateway** | `aka gateway add [--target docker\|aci\|cloudrun]` · `aka gateway add --via github …` | `addGateway(aka, { target, via?, alm? })` |
| The gateway cards | `aka gateway status` | `gatewayStatus(aka)` |
| **Start deploy** | `aka gateway deploy <gateway> --env <env>` | `deployGateway(aka, name, { env })` |
| **Update** · **Roll back…** | `aka gateway update <gateway> --via github` · `aka gateway rollback <gateway>` | `updateGateway()` · `rollbackGateway()` |

Guides: [Connect your gateway](../guides/connect-gateway.md),
[Azure Container Instances](../guides/azure-container-instances.md), [Google Cloud Run](../guides/google-cloud-run.md),
[Deploy a gateway with GitHub](../guides/deploy-gateway-with-github.md).

## Deployment & Pipelines

**Settings** › **Deployment & Pipelines** connects your deploy provider (GitHub today) for the organization: **Connect**
or **Disconnect** (it asks first, and stops deploys through GitHub only), the **App permissions** table (each one
granted, or **update needed** with **Review the update on GitHub**), **Who starts deploys** and **Environments and
branches** (which environment deploys on merge, and which from Start deploy). Owners and Admins connect and disconnect;
every member sees the page. CLI: `aka alm`, `aka alm connect github`, `aka alm disconnect github`. SDK: `almProviders`,
`almConnectUrl`, `disconnectAlm`.

## The audit log

**Audit log** in the left rail (Owners and Admins; anyone else sees why it isn't available) shows who did what in your
organization, from which surface, in which environment: deploys and their approvals, overrides, refusals, updates
(including ones made outside AgentKube.app), pairing codes, the Protected switch, deploy-provider connections, linked
GitHub accounts, linked groups and their syncs, approvals decided in the Inbox (approved, changes requested, or closed
without a decision), and exports.

- **Filters**: **Date** (Last 24 hours, Last 7 days, Last 30 days, Last 90 days, Any time), **Who**, **Action**,
  **Gateway**, **Project**, and **All** or **Deploys**.
- **Columns**: **When**, **Who**, **What**, **From** (Console, CLI, SDK, GitHub, an AI app's name such as Claude
  Code, or "AgentKube" for the system's own events), **Env**; tags mark refused, failed and override rows. A change on GitHub shows its
  commit's short hash, linking to the commit. **Show more** loads the next page.
- **Export to Excel** saves the records the filters select as an `.xlsx` file: When (UTC), Who, Roles, What, From,
  Environment, Gateway, Project, Reason, Commit (the full hash), Detail, Id (From is Console, CLI, SDK, the provider id such as `github`, or
  "AgentKube"); at most 50,000 rows, newest first. Each export is itself audited.

| Console | CLI | SDK |
|---|---|---|
| **Audit log** | `aka audit [n] [--from <time>] [--to <time>] [--actor <email>] [--action <action>] [--gateway <gateway>] [--project <project>]` | `audit(aka, query?)` |
| **Export to Excel** | `aka audit export --out <file.xlsx> [filters]` (also `aka audit --export xlsx --out <file>`) | `auditExport(aka, query?)` |
| **Project team** › **Audit log** | `aka audit --project <project>` | `audit(aka, { project })` |

The routes and fields: [API overview](../reference/api.md#audit-log).

## Your profile and your GitHub account

**Settings** › **Profile** holds your name and organization, and your **GitHub account**: **Link GitHub** opens GitHub's
sign-in once, **Unlink GitHub** removes it (it asks first). Starting a deploy to a protected environment needs it.
AgentKube.app reads your GitHub user id and username, then discards the token. CLI: `aka github status|link|unlink`. SDK:
`almIdentity`, `linkAlmIdentity`, `unlinkAlmIdentity`. Why: [Link your GitHub
account](../guides/deploy-gateway-with-github.md#link-your-github-account).

## Related

- [Getting started](getting-started.md)
- [Projects and agents](../concepts/projects-and-agents.md)
- [Roles and access](../concepts/roles-and-access.md)
- [CLI reference](../reference/cli.md)
