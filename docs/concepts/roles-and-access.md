# Roles and access

About 4 minutes to read. Who may read, write and delete what. The policy is one file signed by AgentKube.app,
`.agentkubeapp/policy/roles.md` in your repository, and the server enforces it.

**On this page**

- [The matrix](#the-matrix)
- [Roles](#roles)
- [Grant rules](#grant-rules)
- [Where grants live](#where-grants-live)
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
- **Release manager**: deploy and promote per environment; approve production with a second person.
- **Infrastructure**: environments, gateways and deploy targets.
- **Security**: security review, holds, secrets status, audit log.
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
  of them as a word), when a tag says so, or when it has no name.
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
| MCP and tools | `mcp.addServer` (+ Add server), `mcp.addDemo` (Add the demo MCP), `mcp.reconnectAll` (Reconnect all), `mcp.newTool` (+ New tool), `mcp.testTool` (Test this tool) |
| Knowledge | `knowledge.upload` (Upload documents), `knowledge.addSource` (Add source), `knowledge.refresh` (Refresh), `knowledge.retry` (Retry), `knowledge.remove` (Remove), `knowledge.indexNow` (Index now) |
| Memory | `memory.accept` (Accept), `memory.dismiss` (Dismiss), `memory.acceptAll` (Accept all), `memory.dismissAll` (Dismiss all) |
| Schedules | `schedule.pause` (Pause), `schedule.resume` (Resume) |
| Models and providers | `models.default` (Default model), `models.builder` (Builder model), `models.embedding` (Embedding model), `models.test` (Test connection), `models.remove` (Remove provider), `models.addWithKey` (Add with key), `models.page` (Models and providers) |
| API keys and domains | `keys.create` (Create key), `keys.revoke` (Revoke), `keys.addOrigin` (Add origin), `keys.removeOrigin` (Remove origin), `keys.enforce` (Disable domain restrictions), `keys.page` (API keys) |
| Gateway | `gateway.pair` (Pair a gateway), `gateway.repair` (Re-pair), `gateway.manage` (Pair, change or disconnect your gateway), `gateway.disconnect` (Disconnect), `gateway.keepDays` (Files keep-days), `gateway.placement` (Runs on), `gateway.packageRemove` (Remove), `gateway.packageApprove` (Approve), `gateway.packageApproveRefused` (Approve install), `gateway.dependencies` (Change project dependencies), `gateway.switchStandard` (Switch to standard), `gateway.switchDev` (Switch to standard + app development), `gateway.addValue` (Add value) |
| Deploy | `deploy.defineEnvironment` (+ Define environment), `deploy.define` (Define), `deploy.startLocally` (Start locally), `deploy.page` (Deploy) |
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
