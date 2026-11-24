---
org: "*"
version: 1
issued: 2026-11-23
signature: tB2zVwFW4R31HSNGNS2gh7I6x2eCV9Vps11wMoyOy-LGLVtXhZgw7jwwVkW_vKwvecUvQEhnt5l4YK-UbTObDw
---
# Roles and permissions

The roles policy of AgentKubeApp: what each role may read, write (create, edit, approve) and delete in each area. AgentKubeApp signs this file (Ed25519, bound to the organization and the version in the front matter); hosted and self-hosted runtimes check the signature every time they load it. An edit that AgentKubeApp did not sign is ignored: the last good signed copy stays in force and Owners and Admins are alerted. Who holds which role is not here: it is in `grants.yaml` next to this file (organization repository) and in each project repository's `.agentkubeapp/policy/grants.yaml`.

## Matrix

R read · W write (create, edit, approve) · D delete. A person may hold several roles; the union applies. Delete always asks to confirm and commits a revertable change.

| Role | Requirements | Agents | Tests | Deploy | Go live | Conversations | Skills | MCP and tools | Memory | Knowledge | Channels | Team | Settings | Repository |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Owner | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd | rwd |
| Admin | rwd | rwd | rwd | rwd | rwd | rw- | rwd | rwd | rwd | rwd | rwd | rwd | rw- | rwd |
| Project manager | rwd | rw- | r-- | r-- | r-- | rw- | r-- | r-- | rw- | rw- | r-- | rw- | r-- | rw- |
| Stakeholder | rw- | r-- | r-- | rw- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | --- | r-- |
| Business analyst | rw- | r-- | r-- | --- | --- | r-- | r-- | r-- | r-- | rw- | r-- | r-- | --- | r-- |
| Builder | r-- | rwd | rw- | r-- | r-- | rw- | rwd | rw- | rw- | rw- | r-- | r-- | --- | rw- |
| Developer | r-- | rwd | rw- | rw- | r-- | rw- | rwd | rwd | rw- | rw- | r-- | r-- | r-- | rwd |
| QA | r-- | r-- | rwd | r-- | --- | rw- | r-- | r-- | r-- | r-- | --- | r-- | --- | r-- |
| Release manager | r-- | r-- | r-- | rwd | rw- | r-- | r-- | r-- | --- | --- | r-- | r-- | --- | r-- |
| Infrastructure | r-- | r-- | r-- | rwd | rw- | r-- | r-- | rwd | --- | r-- | rwd | r-- | rw- | rw- |
| Security | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- |
| Billing | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | r-- | --- |
| Viewer | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | r-- | --- | r-- |

## Roles

- **Owner**: everything, including members and billing
- **Admin**: members, connections, channels, settings; not billing
- **Project manager**: requirements, approvals, team of the project
- **Stakeholder**: read, comment and approve requirements and releases
- **Business analyst**: write and update requirements
- **Builder**: build and change agents
- **Developer**: build agents, write tool files and MCP servers, run tests, deploy to dev
- **QA**: run tests, mark results, open fixes
- **Release manager**: deploy and promote per environment; approve prod with a second person
- **Infrastructure**: environments, gateways, deploy targets, connector
- **Security**: security review, holds, secrets status, audit log
- **Billing**: plan, invoices, usage
- **Viewer**: read only

## Grant rules

- Nobody changes their own roles or grants.
- A grantor gives or takes away a role only when every cell of that role is within the grantor's own access: organization grants are measured against the grantor's organization-level access, project grants against the project's.
- Only an Owner or an Admin grants or removes Admin.
- Only an Owner grants or removes Owner or Billing.
- Release manager and Infrastructure are granted only by someone who may deploy to production.
- The organization's members, groups and claim mappings change only with an organization-level Owner or Admin role; a Project manager runs the team of the project.
- A project's grants.yaml holds project roles only; organization roles there (Owner, Admin, Billing, org_roles, groups, claim mappings) are ignored, with an alert.
- A change to grants.yaml made outside AgentKubeApp is held as pending until an Owner approves or rejects it.
- Inbox: pick up, reply and decide follow membership of the hand-off team (teams.yaml), whatever the role.

## Production

- Deploys to production also need Owner, Admin, Release manager or Infrastructure; Developer deploys to dev.
- An environment is production when its name is prod, production, prd or live (or starts or ends with one of them as a word), when a tier, env, environment or stage tag says so, when a prod tag says true or yes, or when it has no name.
- Approving a production release with a second person is the Inbox two-approver setting.
