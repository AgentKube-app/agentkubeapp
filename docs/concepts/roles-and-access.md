# Roles and access

About 4 minutes to read. Who may read, write and delete what. The policy is one file signed by AgentKube.app,
`.agentkubeapp/policy/roles.md` in your repository, and the server enforces it.

**On this page**

- [The matrix](#the-matrix)
- [Roles](#roles)
- [Grant rules](#grant-rules)
- [Where grants live](#where-grants-live)
- [Release actions and protected environments](#release-actions-and-protected-environments)
- [Actions and refusals](#actions-and-refusals)
- [Signed policy](#signed-policy)
- [Related](#related)

## The matrix

R read, W write (create, edit, approve), D delete. A person may hold several roles; the union applies.

| Role | Requirements | Agents | Tests | Deploy | Go live | Conversations | Skills | MCP and tools | Memory | Knowledge | Channels | Team | Settings | Repository |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Owner | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD | RWD |
| Admin | RWD | RWD | RWD | RWD | RWD | RW | RWD | RWD | RWD | RWD | RWD | RWD | RW | RWD |
| Project manager | RWD | RW | R | R | R | RW | R | R | RW | RW | R | RW | R | RW |
| Stakeholder | RW | R | R | RW | R | R | R | R | R | R | R | R | | R |
| Business analyst | RW | R | R | | | R | R | R | R | RW | R | R | | R |
| Builder | R | RWD | RW | R | R | RW | RWD | RW | RW | RW | R | R | | RW |
| Developer | R | RWD | RW | RW | R | RW | RWD | RWD | RW | RW | R | R | R | RWD |
| QA | R | R | RWD | R | | RW | R | R | R | R | | R | | R |
| Release manager | R | R | R | RWD | RW | R | R | R | | | R | R | | R |
| Infrastructure | R | R | R | RWD | RW | R | R | RWD | | R | RWD | R | RW | RW |
| Security | R | R | R | R | R | R | R | R | R | R | R | R | R | R |
| Billing | | | | | | | | | | | | | R | |
| Viewer | R | R | R | R | R | R | R | R | R | R | R | R | | R |

Delete always asks to confirm and commits a change you can revert.

![Roles and permissions](../assets/screenshots/roles.png)

## Roles

- **Owner**: everything, including members and billing.
- **Admin**: members, connections, channels, settings; not billing.
- **Project manager**: requirements, approvals, the project team.
- **Stakeholder**: read, comment on and approve requirements and releases.
- **Business analyst**: write and update requirements.
- **Builder**: build and change agents.
- **Developer**: build agents, write tool files and MCP servers, run tests, deploy to dev.
- **QA**: run tests, mark results, open fixes.
- **Release manager**: deploy and promote per environment; approve production with a second person. Starts gateway
  deploys through your deploy provider (GitHub), in the environments of their grant, never on a change they made.
- **Infrastructure**: environments, gateways and deploy targets. Infrastructure doesn't press **Start deploy**, and on
  a protected environment doesn't update a gateway or get its pairing code: those are Owner, Admin and Release manager.
- **Security**: security review, holds, secrets status; reads every area. The organization's audit log is Owner and
  Admin only, so Security doesn't open it.
- **Billing**: plan, invoices, usage.
- **Viewer**: read only.

## Grant rules

- Nobody changes their own roles or grants.
- You can give or take away a role only when every cell of that role is within your own access: organization grants
  are measured against your organization access, project grants against your access in that project.
- Only an Owner or an Admin grants or removes Admin. Only an Owner grants or removes Owner or Billing.
- Release manager and Infrastructure are granted only by someone who may deploy to production.
- The organization's members, groups and claim mappings change only with an organization Owner or Admin role. A Project
  manager runs the project's team.
- Deploying to production needs Owner, Admin, Release manager or Infrastructure. Developers deploy to dev. An
  environment counts as production when its name is `prod`, `production`, `prd` or `live` (or starts or ends with one
  of them as a word), when a tag says so, or when it has no name. This is the Deploy area's rule (defining and deploying
  an environment). Starting a **gateway** deploy through your deploy provider is narrower: Owner, Admin or Release
  manager only, on every environment (see [Release actions](#release-actions-and-protected-environments)).
- A grant can be limited to some environments (`environments`; empty means every environment). A limited grant counts
  only where an environment is named: deploying to or defining that environment, Start deploy, a gateway update and a
  pairing code. You give a role only within the environments your own grants for giving it cover: if yours are limited
  to `staging`, you can give it in `staging` but not in `prod` or in every environment. The same rule applies to
  `grants.yaml` changes you approve. Not yet: a person acting through a self-hosted runtime is measured on the account
  service with their roles in every environment (the runtime passes their roles, not their environment scope).
- Deleting an environment whose **Protected** switch is on needs the Owner (the role that turns the switch off), so an
  environment cannot lose its switch by being deleted and defined again.
- Starting a deploy through GitHub to a protected environment needs your GitHub account linked to your AgentKube.app account
  (Settings › Profile › Link GitHub, `aka github link`, `linkAlmIdentity()`), so the person who starts it can't also
  approve it in GitHub. See
  [Why we ask you to link your GitHub account](../guides/deploy-gateway-with-github.md#why-we-ask-you-to-link-your-github-account).
- During an owner recovery, adding an Owner is immediate, but removing or demoting an Owner waits 24 hours and an Owner
  can cancel it.
- In the **Inbox**, picking up, replying and deciding follow membership of the hand-off team in `teams.yaml`, whatever
  the role.

## Where grants live

Grants are your data and are not signed. Both kinds live in `.agentkubeapp/policy/grants.yaml`:

- **Organization repository**: organization roles (`org_roles`), groups, claim mappings, and the project roles of
  projects kept in that repository.
- **Project repository**: that project's roles only. Organization roles there (Owner, Admin, Billing, groups, claim
  mappings) are ignored, with an alert.
- A change to `grants.yaml` made outside AgentKubeApp waits as pending until an Owner approves or rejects it. Meanwhile
  the last applied file stays in force. From the CLI: `aka policy pending`, `aka policy approve <id>`,
  `aka policy reject <id>`.

### Groups linked to a directory group

A group can take its members from an Entra group an Owner allowed (`aka sso groups add <id>`):
`aka groups create <name> --members-from entra:<id>`, or `aka groups link <id> entra:<id>|off`. Its members are then
read only here and follow the directory group every 15 minutes, at each single sign-on and on `aka groups sync`. Give
it roles on one project with `aka project <name> team add entra:<id> <role>` (the linked group is found, or made).

- Being in a linked group admits nobody: with join on first sign-in off, an invitation is still needed.
- With single sign-on's **Default role: none** (`aka sso set --default-role none`), people who join that way hold no
  organization role; they see only the projects their groups are granted.
- The grant rules above hold: nobody gives roles to a group they are in, the directory group's members included.

| | Console | CLI | SDK |
|---|---|---|---|
| A group from a directory group | **Settings** › **Users & Groups** › **Groups** › **New group** › Members: **From a directory group** | `aka groups create <name> --members-from entra:<id>` | `createGroup(client, { name, membersFrom })` |
| Link or unlink a group | the group › **From your directory** | `aka groups link <id> entra:<id>\|off` | `linkGroup(client, id, membersFrom \| null)` |
| Sync now | the group › **Sync from directory** | `aka groups sync [<id>]` | `syncGroups(client, id?)` |
| Give a group roles on one project | **Project team** › add a group (**Made here** or **From your directory**) | `aka project <name> team add entra:<id> <role>` | `setProjectRole(client, project, { subjectType: 'group', subject, roles })` |
| Default role: None | **Settings** › **Identity & SSO** › **Default role: None** | `aka sso set --default-role none` | `setSso(client, { defaultRole: 'none' })` |

On **Project team**, people inherit roles from their groups ("{roles} from {group} (Entra ID)"); only the groups added
there see the project.

## Release actions and protected environments

Deploying a gateway through your deploy provider has its own rules, on top of the matrix:

| Action (the console's label) | Who | Where |
|---|---|---|
| `gateway.startDeploy` (Start deploy) | Owner, Admin, Release manager, in the environments of their grant | every environment; never on a change they opened or wrote |
| `gateway.overrideDeploy` (Override and start deploy) | Owner, Admin, with a reason (audited) | skips the author rule only, never the provider's reviewers |
| `gateway.update` (Update) | Owner, Admin, Release manager | protected environments (elsewhere, the Deploy area's write) |
| `gateway.pairingCode` (Get a pairing code) | Owner, Admin, Release manager | protected environments (elsewhere, the Deploy area's write) |
| `environment.protect` (Turn on Protected) | Owner, Admin | |
| `environment.unprotect` (Turn off Protected) | Owner | |
| `alm.connect`, `alm.disconnect` (Connect / Disconnect a deploy provider) | Owner, Admin | listing the providers: any member |
| `alm.identityRemove` (Remove a member’s linked account) | Owner, Admin | your own link: any member |
| `audit.read` (Audit log, and Export to Excel) | Owner, Admin | |

**Protected environments.** An environment named or tagged `prod`, `production`, `prd` or `live` is protected unless
its switch says otherwise. Where the switch is set:

- **Hosted (AgentKube.app):** `protected: true` (or `false`) in the environment's file, `environments/<name>.yaml` in
  your organization repository (see [Files and repository](files-and-repository.md)). The console shows the
  **Protected** switch read-only, with the file to edit; `aka env protect <name>` and
  `protectEnvironment()` answer with the same hint ("Set `protected: true` in environments/staging.yaml to protect
  staging.").
- **Self-hosted:** the console's **Deploy** › **Environments** › **Protected** switch, `aka env protect|unprotect <name>`, or `protectEnvironment()` /
  `unprotectEnvironment()`.

`aka env` shows a PROTECTED column, and `isProtectedEnvironment(env)` gives the same answer in code. Every change is in
the audit log. The full flow: [Deploy a gateway with GitHub](../guides/deploy-gateway-with-github.md).

**Release managers per environment.** Give the role in the environments it covers:

| Console | CLI | SDK |
|---|---|---|
| **Settings** › **Users & Groups** › **People** › **Edit roles** › Environments | `aka members role <email> release-manager --env prod` | `setMemberRoles(client, email, ['release-manager'], { environments: ['prod'] })` |
| **Settings** › **Users & Groups** › **Groups** › the group › Environments | `aka groups role <id> release-manager --env prod` | `updateGroup(client, id, { roles: ['release-manager'], environments: ['prod'] })` |
| **Project team** › the person or group › Environments | `aka project <name> team add <email\|group:<id>\|entra:<id>> release-manager --env prod` | `setProjectRole(client, project, { …, environments: ['prod'] })` |

`--env all` (or `environments: []`) means every environment. **Settings** › **Users & Groups** › **Roles** shows the
Release manager's actions.

## Actions and refusals

Every control that can be refused has an action name. When you may not use it, the console fades the control, and the
server and the CLI refuse with the same words:

```text
New project · needs Owner or Admin (you are Viewer)
Edit · needs write on Requirements (you are Viewer)
```

Most actions follow the matrix: `requirements.edit` needs write on Requirements. A few need named roles:

- `project.new`, `monitor.organization`, `engine.runtime`, `policy.sync`: an organization Owner or Admin.
- `repo.connect`, `repo.disconnect`: Owner, Admin, Project manager or Developer.
- `gateway.packageApproveRefused` (approving a package held for a security advisory, in the **Inbox**): an Owner.
- The release actions, the Protected switch, the deploy provider and the audit log: see
  [Release actions and protected environments](#release-actions-and-protected-environments).

The actions today:

| Area | Actions: name (the console's label) |
|---|---|
| Signed policy | `policy.sync` (Sync now), `policy.import` (Import signed policy), `policy.pending` (Pending grant changes), `policy.approve` (Approve), `policy.reject` (Reject), `policy.scheduled` (Scheduled changes), `policy.cancel` (Cancel) |
| Organization people | `team.invite` (Invite), `team.editRoles` (Edit roles), `team.newGroup` (New group), `team.editGroup` (Edit group), `team.deleteGroup` (Delete group), `team.remove` (Remove from organization), `team.withdraw` (Withdraw invitation) |
| Projects | `project.new` (New project), `project.change` (Change the project) |
| Project repository | `repo.connect` (Connect a repository for this project), `repo.connectGitHub` (Connect GitHub for this project), `repo.disconnect` (Disconnect) |
| Requirements | `requirements.edit` (Edit) |
| Agents | `agent.delete` (Delete agent), `agent.removePackages` (Remove package from this tool), `agent.saveSteps` (Save), `agent.attachKnowledge` (Attach), `agent.detachKnowledge` (Detach) |
| Builder chat | `builder.create` (Create), `builder.createAll` (Create all), `builder.apply` (Apply), `builder.applyAll` (Apply all), `builder.reject` (Dismiss), `builder.stop` (Stop) |
| Repository editor | `repository.save` (Save) |
| Conversations | `conversation.send` (Send), `conversation.stop` (Stop), `conversation.saveFile` (Save to repository), `conversation.deleteUnsaved` (Delete unsaved files), `conversation.delete` (Delete conversation) |
| Hand-off teams | `handoff.newTeam` (New team), `handoff.editTeam` (Edit team), `handoff.removeTeam` (Remove) |
| MCP and tools | `mcp.addServer` (+ Add server), `mcp.addDemo` (Add the demo MCP), `mcp.reconnectAll` (Reconnect all), `mcp.newTool` (+ New tool), `mcp.testTool` (Test this tool), `mcp.signIn` (Sign in; Owner or Admin) |
| Knowledge | `knowledge.upload` (Upload documents), `knowledge.addSource` (Add source), `knowledge.refresh` (Refresh), `knowledge.retry` (Retry), `knowledge.remove` (Remove), `knowledge.indexNow` (Index now) |
| Memory | `memory.accept` (Accept), `memory.dismiss` (Dismiss), `memory.acceptAll` (Accept all), `memory.dismissAll` (Dismiss all) |
| Schedules | `schedule.pause` (Pause), `schedule.resume` (Resume) |
| Models and providers | `models.default` (Default model), `models.builder` (Builder model), `models.embedding` (Embedding model), `models.test` (Test connection), `models.remove` (Remove provider), `models.addWithKey` (Add with key), `models.page` (Models and providers) |
| API keys and domains | `keys.create` (Create key), `keys.revoke` (Revoke), `keys.addOrigin` (Add origin), `keys.removeOrigin` (Remove origin), `keys.enforce` (Disable domain restrictions), `keys.page` (API keys) |
| Gateway | `gateway.pair` (Pair a gateway), `gateway.repair` (Re-pair), `gateway.manage` (Pair, change or disconnect your gateway), `gateway.disconnect` (Disconnect), `gateway.keepDays` (Files keep-days), `gateway.placement` (Runs on), `gateway.packageRemove` (Remove), `gateway.packageApprove` (Approve), `gateway.packageApproveRefused` (Approve install), `gateway.dependencies` (Change project dependencies), `gateway.switchStandard` (Switch to standard), `gateway.switchDev` (Switch to standard + app development), `gateway.addValue` (Add value; Owner or Admin) |
| Deploy | `deploy.defineEnvironment` (+ Define environment), `deploy.define` (Define), `deploy.startLocally` (Start locally), `deploy.page` (Deploy) |
| Release | `gateway.startDeploy` (Start deploy), `gateway.update` (Update), `gateway.pairingCode` (Get a pairing code), `gateway.overrideDeploy` (Override and start deploy), `environment.protect` (Turn on Protected), `environment.unprotect` (Turn off Protected) |
| Deploy provider | `alm.connect` (Connect a deploy provider), `alm.disconnect` (Disconnect a deploy provider), `alm.identityRemove` (Remove a member’s linked account) |
| Audit log | `audit.read` (Audit log) |
| Go live | `golive.page` (Go live) |
| Channels | `channels.page` (Channels), `channels.connect` (Connect a channel), `channels.disconnect` (Delete channel) |
| Gallery | `gallery.create` (Create this agent), `gallery.publish` (Publish to Gallery) |
| Cloud accounts | `cloudAccounts.page` (Cloud accounts) |
| Tests | `tests.page` (Tests) |
| Monitor | `monitor.page` (Monitor), `monitor.organization` (Cost by project) |
| Engine | `engine.runtime` (Agent runtime) |

## Signed policy

AgentKube.app signs `roles.md` (Ed25519, bound to the organization and the version in its front matter). Hosted and
self-hosted runtimes check the signature every time they load it. `aka policy` shows the policy in force, and
`aka policy sync` fetches the current signed copy. An unsigned edit is ignored: the last good signed copy stays in force and
Owners and Admins are alerted.

## Related

- [Projects and agents](projects-and-agents.md)
- [Files and repository](files-and-repository.md)
- [Self-hosted and air-gapped](../guides/self-hosted.md)
