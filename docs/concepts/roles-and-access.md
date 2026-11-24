# Roles and access

About 3 minutes to read. Who may read, write and delete what. The policy is one signed file,
[`packages/spec/policy/roles.md`](../../packages/spec/policy/roles.md), enforced by the server.

**On this page**

- [The matrix](#the-matrix)
- [Roles](#roles)
- [Grant rules](#grant-rules)
- [Where grants live](#where-grants-live)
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
- **Infrastructure**: environments, gateways, deploy targets, the connector.
- **Security**: security review, holds, secrets status, audit log.
- **Billing**: plan, invoices, usage.
- **Viewer**: read only.

## Grant rules

- Nobody changes their own roles.
- You can give or take away a role only when every cell of that role is within your own access.
- Only an Owner or an Admin grants or removes Admin. Only an Owner grants or removes Owner or Billing.
- Release manager and Infrastructure are granted only by someone who may deploy to production.
- Deploying to production needs Owner, Admin, Release manager or Infrastructure. Developers deploy to dev.
- During an owner recovery, adding an Owner is immediate, but removing or demoting an Owner waits 24 hours and an Owner
  can cancel it.
- In the **Inbox**, picking up and replying follow membership of the hand-off team in `teams.yaml`, whatever the role.

## Where grants live

- Organization roles: `grants.yaml` in the organization repository.
- Project roles: `.agentkubeapp/policy/grants.yaml` in the project repository. Organization roles there are ignored.
- A change to `grants.yaml` made outside AgentKubeApp waits as pending until an Owner approves or rejects it.

## Signed policy

AgentKube.app signs `roles.md` (Ed25519, bound to the organization and the version). Hosted and self-hosted runtimes
check the signature every time they load it. An unsigned edit is ignored: the last good signed copy stays in force and
Owners and Admins are alerted.

## Related

- [Projects and agents](projects-and-agents.md)
- [Files and repository](files-and-repository.md)
- [Self-hosted and air-gapped](../guides/self-hosted.md)
