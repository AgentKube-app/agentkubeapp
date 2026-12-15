# Compliance: SOC 2, HIPAA, SOX and ISO 27001 with AgentKube.app

About 9 minutes to read. AgentKube.app is not a certification and does not make you compliant. It gives your SOC 2, SOX,
ISO 27001 or HIPAA programme the controls and the evidence it asks for: who can do what, in which environment, who
approved it, and a record of it you can export.

**On this page**

- [Who is responsible for what](#who-is-responsible-for-what)
- [Where your data lives](#where-your-data-lives)
- [What change control covers today](#what-change-control-covers-today)
- [SOC 2](#soc-2)
- [SOX](#sox)
- [ISO 27001](#iso-27001)
- [HIPAA](#hipaa)
- [Separation of duties and the GitHub link](#separation-of-duties-and-the-github-link)
- [Separation of concerns, and how AgentKube.app addresses it](#separation-of-concerns-and-how-agentkubeapp-addresses-it)
- [Evidence checklist for auditors](#evidence-checklist-for-auditors)
- [Reporting a vulnerability](#reporting-a-vulnerability)
- [What AgentKube.app does not do](#what-agentkubeapp-does-not-do)

## Who is responsible for what

AgentKube.app does not hold its own SOC 2 report, and your programme does not need one from us to use it. You choose
how much runs on your side. The more runs on your side, the more of the control is yours.

| Area | AgentKube.app | You | Your model provider | Your cloud |
|---|---|---|---|---|
| Who may sign in | Sign-in, single sign-on with Microsoft Entra ID or any OIDC provider | Your identity provider, its MFA and its groups | | |
| Who may do what | Roles, per-environment grants, protected environments, enforced on the server | Who gets which role; reviewing access | | |
| Change control | For gateway deploys: Start deploy rules, protected environments, GitHub approvals, audit records | Required reviewers and AgentKube.app's protection rule in GitHub; your change policy | | |
| Records | The audit log and its Excel export | Keeping exports as long as your policy says | | |
| Tool runs | The gateway and its per-conversation sandbox | Running the gateway sealed; the secrets you give it | | The host, network and storage the gateway runs on |
| Model calls | Sends your agents' prompts to the provider with your key | Choosing the provider and the key | Processing, retention and contract terms for prompts and replies | |
| Data on your side | | Backups, retention and deletion of the gateway's `/data` and your repository | | Encryption and access to that storage |

## Where your data lives

AgentKube.app has three setups. What the hosted service keeps depends on which one you use.

| What | Hosted (Free, Developer) | Hosted with your gateway (Business) | Self-hosted (Enterprise) |
|---|---|---|---|
| Console, turn engine, model calls | AgentKube.app | AgentKube.app | your runtime, in your infrastructure |
| Conversation messages | AgentKube.app, encrypted per organization | AgentKube.app, encrypted per organization | your environment |
| Files a conversation uploads or makes | AgentKube.app | your gateway's `/data` volume; AgentKube.app keeps only name, type, size and checksum | your gateway's `/data` volume |
| Tool runs | AgentKube.app | your gateway | your gateway |
| Agent files (agents, skills, tools, knowledge sources) | a hosted folder or your GitHub repository | your GitHub repository | your repository |
| Model keys | AgentKube.app's secret store, never shown again | AgentKube.app's secret store | your vault or `.env` beside your files |
| Tool secrets (`${VAR}`) | AgentKube.app's secret store | the gateway's environment or `/data/.env` | the gateway's environment or `/data/.env` |
| Members, roles, groups, environments, audit log | AgentKube.app | AgentKube.app | AgentKube.app issues the licence and keeps the organization's members and audit log; the runtime also keeps its own policy log |
| Usage counters | AgentKube.app | AgentKube.app | counts sent at check-in (below) |

**On the hosted service:**

- It is a multi-tenant service deployed on Google Cloud.
- Each organization's engine data (conversations, the Inbox and work queue, state, knowledge passages and memory) is
  kept in its own database schema and sealed with its own data key: a random 256-bit key wrapped by Google Cloud KMS.
- Account data (members, roles, groups, invitations, the audit log) is kept in shared tables, each row keyed by the
  organization. It is not sealed with the organization's key.
- Deleting an organization drops its wrapped key, so what was sealed with it can't be read again once backups expire
  (30 days).
- Model keys and tool secrets are kept in Google Secret Manager, one secret per organization and name. They are never
  written to your repository and never sent to a browser.
- Your gateway opens one outbound HTTPS link to AgentKube.app and checks every piece of work against AgentKube.app's
  key before it runs it. Nothing connects in to it, with one opt-in exception: the app preview router on port 8800,
  started only when you turn on local previews.

**Usage counters.** AgentKube.app counts which features each organization uses: the feature's name, the surface
(console, CLI, SDK), the client version, the outcome, a number of calls and a number of distinct people (a salted hash
per organization, never the email). It never sends request or reply bodies, prompts, transcripts, file names, emails,
keys or URL values.

**The hosted builder.** When you build an agent by chatting on the hosted service, the builder chat is sent to
AgentKube.app's own model provider with AgentKube.app's key, not yours. Don't paste regulated data into the
builder chat.

**Builder learning.** On the Free and Developer plans, the hosted builder records the builder chat, the names of the
tools used and the agent file it wrote, kept 24 months, to improve the builder. Examples can be exported as training
data. Email addresses, keys, card and phone numbers and long numbers are removed by pattern matching, so names and
street addresses can remain. These records are kept in a shared store, not sealed with your organization's key. Other
plans are not recorded unless the organization's setting says so; AgentKube.app staff set it. Your tool files, settings
and secrets are never recorded. Customers on paid plans can ask for it to be switched off.

**If your data must not leave your environment** (PHI, cardholder data, regulated records), use the self-hosted
runtime with your own gateway. With hosted plus your gateway, tools and files stay with you, but conversation messages
and model calls still pass through AgentKube.app.

## What change control covers today

The deploy controls on this page (protected environments, Start deploy, GitHub approvals) apply to **deploying and
updating your gateway** through GitHub. Changes to agents, tools, skills and prompts take effect from the next
conversation turn once saved; promoting them between environments is coming soon. Until then, control those changes
through your repository: branch protection and pull-request reviews on the repository that holds your agent files.

Before the gateway deploy controls work:

- **AgentKube.app's protection rule must be on.** A GitHub repository admin turns on AgentKube.app's deployment
  protection rule for each environment once (repository Settings › Environments). Without it, GitHub doesn't ask
  AgentKube.app.
- **Required reviewers.** prod's environment in GitHub needs required reviewers, or AgentKube.app refuses the deploy.
- **GitHub admins can bypass.** GitHub lets repository admins bypass protection rules. A bypass is recorded in the
  audit log (`gateway.deploy.bypassed`). Limit who is admin on that repository.

## SOC 2

The Trust Services Criteria your auditor tests most here are logical access (CC6), change management (CC8) and
monitoring (CC7).

| Control asked for | How AgentKube.app helps | Evidence you can export |
|---|---|---|
| CC6.1 Sign-in through your identity provider | Single sign-on with Entra ID or OIDC; **Require** makes members sign in only that way (Owners keep their other sign-in as break-glass) | SSO settings; sign-in records in the audit log |
| CC6.2 Access given and removed through a process | Invitations, role changes and removals by Owner or Admin only; nobody changes their own roles; groups can follow an Entra group (synced every 15 minutes and at each sign-in) | Audit log: `member.invited`, `member.role.changed`, `member.removed`, `group.linked`, `group.members.synced` |
| CC6.3 Least privilege | 13 roles with read, write and delete per area; grants can be limited to some environments; **Default role: none** gives SSO joiners no organization role | Roles matrix; `aka members`, `aka groups` |
| CC8.1 Gateway deploys are authorized and approved | Protected environments; only Owner, Admin or Release manager starts a gateway deploy; whoever wrote or opened the change can't start it on a protected environment; GitHub required reviewers approve the run | Audit log: `gateway.deploy.started`, `.approved`, `.refused`, `.override` (with the reason), `.bypassed`; the GitHub run |
| CC8.1 Emergency gateway deploys | An Owner or Admin may override the author rule with a written reason; GitHub's reviewers still apply | Audit log: `gateway.deploy.override` with the reason |
| CC8.1 Agent, tool and prompt changes | Saved changes apply from the next turn; promotion between environments is coming soon. Use your repository's pull-request reviews | Your repository's history and reviews |
| CC7.2 Monitoring of changes | A gateway changed outside AgentKube.app shows as "Updated outside AgentKube" and is recorded; role grant changes made outside AgentKube.app wait for an Owner | Audit log: `gateway.updatedOutside`, `grants.approved`, `grants.rejected` |
| CC6.8 Unauthorized software | Tool code runs in a sandbox per conversation (not in the `slim` image); a tool package held for a security advisory needs an Owner's approval | Gateway sandbox mode (Settings › Engine and gateway, `aka gateway status`); Inbox approvals |

## SOX

For SOX, AgentKube.app sits in your IT general controls (ITGC) for the systems your agents touch: change management
and access to programs and data. The release controls below are for gateway deploys; see
[What change control covers today](#what-change-control-covers-today).

| Control asked for | How AgentKube.app helps | Evidence you can export |
|---|---|---|
| Gateway changes to production are approved before release | prod, production, prd and live are protected by default; Start deploy goes through GitHub, whose environment needs required reviewers, or AgentKube.app refuses the deploy | GitHub run approvals; audit log `gateway.deploy.*` |
| Developers can't release their own gateway changes | The author of a change can't start it on a protected environment, and an approver who wrote the change is refused. The starter can't approve the same run: coming soon, with the GitHub account link | Audit log with requester, approver and environment |
| Release access is limited and reviewed | Release manager can be granted for prod only (`--env prod`); only someone who may deploy to production grants it | `aka members`, `aka groups`; audit log `member.role.changed` with environments |
| Access changes are logged | Every member, group, claim-mapping and project-role change is recorded with who, when and what | Audit export filtered by `--action` and dates |
| Protection can't be quietly removed | Turning Protected off is the Owner's only, asks first and is recorded; deleting a protected environment also needs the Owner | Audit log `environment.unprotected` |

## ISO 27001

The Annex A controls (2022) this maps to most are access control (5.15–5.18, 8.2), change management (8.32),
segregation of duties (5.3) and logging (8.15).

| Control asked for | How AgentKube.app helps | Evidence you can export |
|---|---|---|
| 5.15 Access control policy, enforced | Roles policy signed by AgentKube.app and checked every time it loads; an unsigned edit is ignored and Owners and Admins are alerted | `aka policy` (the policy in force) |
| 5.16, 5.18 Identity and access rights lifecycle | SSO, linked Entra groups, invitations; people who join through SSO can get no organization role | Audit log; `aka members`, `aka groups` |
| 8.2 Privileged access | Owner and Admin are granted only by an Owner or Admin (Owner only by an Owner); removing or demoting an Owner during recovery waits 24 hours | Audit log `member.role.changed`, `recovery.*` |
| 5.3 Segregation of duties | Builder, Release manager and approver are different roles; for gateway deploys the author can't start or approve on a protected environment; the starter can't approve (coming soon, with the GitHub account link) | Audit log; GitHub run approvals |
| 8.32 Change management | For gateway deploys: protected environments, GitHub pull requests for updates, required reviewers, roll back. Agent changes: your repository's reviews (promotion coming soon) | Pull requests; audit log `gateway.updated`, `gateway.deploy.*` |
| 8.15 Logging | Audit log with actor, action, surface (console, CLI, SDK, GitHub, system), gateway, project, environment and reason | Export to Excel (`aka audit export`) |
| 8.24 Use of cryptography | Per-organization data keys wrapped by Cloud KMS for engine data on hosted; signed policy and licences (Ed25519); signed CLI requests | This page; your own key management for self-hosted |

## HIPAA

If your agents handle protected health information (PHI), the safest setup is the one where PHI never reaches
AgentKube.app.

- **Keep PHI in your cloud.** Use the self-hosted runtime with your own gateway. Conversations, files, tool runs and
  model keys then stay in your infrastructure. With hosted plus your gateway, conversation messages and model calls
  still pass through AgentKube.app, so it is not a PHI setup.
- **Your model provider's BAA is yours.** The model is called with your key, under your contract with the provider.
  Sign a BAA with them if PHI goes into prompts.
- **AgentKube.app hosted does not sign a BAA today.** On a paid Business plan, a BAA is available as an option.
- **Minimum necessary.** Tools list the hosts they may reach; this is enforced when the gateway runs sealed. Agent
  steps name the facts they collect. Give each role only the areas it needs, and limit grants to environments.
- **Audit.** Access and change records are exportable. Reading a conversation in the console is not recorded in the
  audit log. What your agents read and write in your systems is logged by those systems, not by
  AgentKube.app.

| Control asked for | How AgentKube.app helps | Evidence you can export |
|---|---|---|
| §164.312(a) Access control, unique user IDs | Each person signs in as themselves (SSO); API keys are scoped and the full-access key always expires | Audit log; `aka members`; `aka keys` |
| §164.312(b) Audit controls | Audit log of access and change actions (not of conversation reads) | Excel export |
| §164.312(e) Transmission security | The gateway connects out over HTTPS only | Gateway configuration |
| §164.308(a)(4) Information access management | Roles per area and environment; Entra-linked groups | Roles matrix; group export |
| §164.502(b) Minimum necessary | Tool host lists (enforced in sealed mode), per-conversation sandbox, role limits | Agent and tool files in your repository; `aka gateway status` |

## Separation of duties and the GitHub link

SOC 2, SOX and ISO change control all ask the same thing: can you prove the person who pushed to production isn't the
one who approved it? Proving that needs a link between the two identities that someone has verified.

AgentKube.app knows people by their sign-in email. GitHub knows them by their username. To tell that the person who
started a production deploy is not the one who approved it in GitHub, each member links their GitHub account once:

- **How:** console **Profile › Link GitHub**, or `aka github link`. You sign in to GitHub to prove the account is yours.
- **What it grants:** identity only. AgentKube.app reads your GitHub user id and username, then discards the token; no token is kept.
- **When it's needed:** before you can start a deploy to a protected environment.
- **Recorded:** the link is recorded in the audit log. One GitHub account per member per organization.

The rules for gateway deploys:

| Rule | What happens | Status |
|---|---|---|
| Who may start | Owner, Admin or Release manager, on every environment (other production deploys also allow Infrastructure) | today |
| Builder is not deployer | Whoever wrote or opened the change can't start it on a protected environment, and an approver who wrote it is refused | today |
| Starter is not approver | The person who started a protected deploy can't approve the same run in GitHub | coming soon, with the GitHub account link |
| Override | An Owner or Admin may override the author rule with a written reason, recorded. The starter rule and GitHub's reviewers still apply | today |
| GitHub admin bypass | GitHub lets repository admins bypass protection rules; AgentKube.app records it | today |

## Separation of concerns, and how AgentKube.app addresses it

### 1. Roles: who builds, who releases, who approves, who administers

| Concern | How AgentKube.app separates it | Evidence |
|---|---|---|
| Who releases gateways | Only Owner, Admin or Release manager start a gateway deploy; Developers deploy to dev | Roles matrix; audit log `gateway.deploy.started` |
| Who changes agents | Builder and Developer write agents; saved changes apply from the next turn. Promotion between environments is coming soon; review agent changes in your repository | Your repository's history |
| Releasers don't approve their own gateway release | The author of a change can't start or approve it on a protected environment; the starter can't approve the run (coming soon, with the GitHub account link) | Audit log; GitHub run approvals |
| Administrators are few and controlled | Owner and Admin manage members, groups and settings; only an Owner grants Owner or Billing; nobody changes their own roles | Audit log `member.role.changed` |
| Roles per environment | A grant can be limited to some environments (for example Release manager in prod only); you give a role only within environments your own grant covers | `aka members`, `aka groups`; audit `environments` field |
| Groups from your directory | A group can take its members from an Owner-allowed Entra group; its members are read only in AgentKube.app | Audit log `group.linked`, `group.members.synced` |
| Reading the audit log | Owner and Admin only | `aka audit` |

### 2. Environments: dev versus protected production

| Concern | How AgentKube.app separates it | Evidence |
|---|---|---|
| Production is protected by default | prod, production, prd and live (by name or tag) are protected; any environment can be protected with `aka env protect` | `aka env` (PROTECTED column) |
| Gateway changes reach prod only after approval | A merge deploys dev only; prod needs Start deploy, AgentKube.app's protection rule turned on in GitHub, and GitHub's required reviewers; without reviewers AgentKube.app refuses at once | Pull request; GitHub run; audit log |
| Removing protection | Owner only, asks first, recorded; deleting a protected environment also needs the Owner | Audit log `environment.unprotected` |
| Updates and pairing codes on protected environments | Limited to Owner, Admin or Release manager | Audit log `gateway.updated`, `gateway.pairingCode` |

### 3. Architecture: hosted control plane versus your gateway

| Concern | How AgentKube.app separates it | Evidence |
|---|---|---|
| Tool runs next to your data, not ours | With a gateway, tools run in your container, which only dials out (local previews on port 8800 are opt-in) | Gateway configuration; Settings › Engine and gateway |
| One conversation can't read another's | Each conversation's tools run in their own sandbox, as a separate user. Conversations of the same agent share that agent's state folder. Sealed mode adds a network of its own (only the gateway's proxy to listed hosts) and a private file view; in weak mode a tool can connect out directly. The `slim` image has no sandbox, and the opt-in same-user mode runs tools as the gateway | `aka gateway status` (check that it says Sealed) |
| Tools and the gateway's identity | Tool code doesn't run as the gateway's user (unless you opt in), so it can't read the gateway's identity key or touch its process. Tool runs do see the gateway's settings, including the values in `/data/.env`, today | Gateway log `sandbox: …` line |
| One organization can't read another's | On hosted, engine data has its own database schema and KMS-wrapped data key per organization; account data is in shared tables keyed by organization | — |
| Secrets stay out of the repository | Model keys and tool secrets in a secret store, `.env` or your vault; never shown again | Settings › Keys and secrets (names only, never values) |

### 4. AgentKube.app staff versus you

| Concern | How AgentKube.app separates it | Evidence |
|---|---|---|
| What staff can see | Your organization's record (plan, status, counts, last check-in), members' emails and roles, invitations, licences, your organization's audit log, usage counters, and, on plans with builder learning, the redacted builder chats. Staff tools have no screen for your conversations | For paid plans, only selected staff who have passed background and criminal checks can reach the underlying databases and secret store |
| What staff can do to your organization | Approve, hold, archive, restore or delete it; change its plan; issue licences; pause the builder after repeated attempts to extract its instructions; switch self-hosting and where tools run; choose the builder's model; issue a break-glass recovery token (at most 24 hours) to a recovery contact you named, passed on by staff, with Owners alerted | Your audit log records these while the organization exists (for example `plan.changed`, `builder.paused`, `recovery.*`) |
| Usage counters | Staff can turn feature counting off per organization; the switch is recorded | Audit log |
| Staff roles | Staff have their own roles (owner, admin, billing, support, review), separate from yours | — |

## Evidence checklist for auditors

| Evidence | Where to get it | Who can get it |
|---|---|---|
| Audit log for the period | `aka audit export --out audit.xlsx --from <date> --to <date>` or the console's **Export to Excel** (up to 50,000 rows per export) | Owner, Admin |
| Gateway deploys and approvals | `aka audit export --action gateway.deploy.started`, plus the GitHub run approvals | Owner, Admin; GitHub |
| Overrides and bypasses | `aka audit --action gateway.deploy.override`, `aka audit --action gateway.deploy.bypassed` | Owner, Admin |
| Environment rules | `aka env` (which environments are protected); GitHub › Settings › Environments (required reviewers, AgentKube.app's protection rule) | anyone with read on Deploy; GitHub admins |
| Who holds which role, per environment | `aka members`, `aka groups` | every role except Billing |
| Group membership from Entra | `aka groups` (linked groups), audit `group.members.synced`; compare with Entra's own group report | `aka groups`: every role except Billing; `group.members.synced`: Owner, Admin |
| Single sign-on settings | `aka sso` | Owner, Admin, Project manager, Developer, Infrastructure, Security, Billing |
| Roles policy in force | `aka policy` | members |
| Gateway sandbox mode | `aka gateway status` | anyone with read on Deploy |
| Agent, tool and prompt changes | Your repository's history and pull-request reviews | your repository admins |

At the moment, how long audit records are kept on AgentKube.app depends on the organization. Export it on your own
schedule and keep the files under your retention policy.

## Reporting a vulnerability

Report security issues privately: GitHub's **Report a vulnerability** on the open-source repository, or
**security@agentkube.app**. Reports are acknowledged within 3 working days. Each gateway image tag is scanned with
Trivy and ships with an SBOM; third-party licences are inside the image.

## What AgentKube.app does not do

- It is not a certification and does not make your organization compliant. Your auditor tests your controls.
- AgentKube.app does not hold its own SOC 2 report.
- AgentKube.app hosted does not sign a BAA today. On a paid Business plan, a BAA is available as an option.
- It does not write your policies. You decide roles, reviewers, retention and who may approve.
- It does not promote agent changes between environments yet. Review them in your repository.
- It does not manage your retention. You set how long conversation files stay on your gateway (`aka org keep-days`),
  and you keep audit exports, repository history and backups.
- It does not hold your contract with your model provider. Data terms, retention and any BAA are between you and them.
- It does not secure the host your gateway or runtime runs on. Run the gateway sealed; on cloud hosts where it can't
  be sealed, check the mode it shows.
- It does not deploy for you. You run the commands, or GitHub runs them after your reviewers approve.
