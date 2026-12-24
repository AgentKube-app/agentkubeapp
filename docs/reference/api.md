# API overview

Two HTTP APIs: AgentKubeApp's API (`/api/*`), which the console, the `aka` CLI, the SDK and the widget use, and the
Platform API (`/v1/*`) at AgentKube.app.

| Page | What it covers |
|---|---|
| [SDK](sdk.md) | `@agentkubeapp/core`, the TypeScript client on the `/api/*` routes the console, CLI and SDK use: sign in, run, chat, approvals, conversations, the builder, skills. |
| [Platform API reference](platform-api.md) | Every `/v1` operation, generated from the OpenAPI contract (`openapi.yaml`): parameters, bodies and responses. |

**On this page**

- [AgentKubeApp API](#agentkubeapp-api)
- [Platform API](#platform-api)
- [Authentication](#authentication)
- [Typed client](#typed-client)
- [Related](#related)

## AgentKubeApp API

Served by AgentKube.app (the CLI's default base is `https://agentkube.app/console`), or by your enterprise runtime when
self-hosted. JSON, with server-sent events for replies.

| Area | Main routes |
|---|---|
| Sessions (widget, hosted page, console, CLI) | `POST /api/sessions`, `POST /api/sessions/{id}/messages`, `GET /api/sessions/{id}/events` |
| Builder | `POST /api/builder/sessions`, `POST /api/builder/sessions/{id}/messages`, `/apply`, `/reject`, `/stop` |
| Files | `GET`, `PUT` and `DELETE /api/files/{path}`, `POST /api/files/apply` |
| Inbox and teams | `GET /api/inbox`, `POST /api/inbox/{id}/pick`, `/read`, `/messages`, `/handback`, `/decision`, `/close`, `GET` and `PUT /api/teams` |
| Providers | `GET /api/providers`, `POST /api/providers/test`, `POST /api/providers/{id}/key` |
| Skills | `GET` and `POST /api/skills` (list; create `skills/<name>/SKILL.md`) |
| Skills import | `GET /api/skills/sources`, `POST /api/skills/browse`, `POST /api/skills/import` (`dryRun` for the check; `acceptResponsibility` for a third-party skill; `kind: 'tool'` for an Official tool) ([SDK](sdk.md#skills-create-and-import)) |
| Tools | `GET` and `POST /api/tools`, `POST /api/tools/{name}/test` |
| Go live | `GET /w.js`, `GET /chat/{agent}` |
| Webhooks | `GET` and `POST /api/webhooks`, `PATCH` and `DELETE /api/webhooks/{id}`, `/rotate`, `/test`, `GET /api/webhooks/deliveries`, `POST /api/webhooks/deliveries/{id}/redeliver` ([Webhooks](../guides/webhooks.md)) |
| Health and version | `GET /api/health`, `GET /api/version` |
| Deploy | `GET /api/deploy/targets`, `GET /api/deploy/{target}` |
| Gateway | `GET /api/connector`, `POST /api/connector/pairing` (`target`, `via`, `alm`), `POST /api/connector/{id}/deploy`, `GET /api/connector/{id}/deploys[/{deployId}]`, `POST /api/connector/{id}/change` ([below](#gateway-deploys)) |
| Deploy providers (ALM) | `GET /api/alm/providers`, `POST /api/alm/{provider}/connect`, `DELETE /api/alm/{provider}`, `GET`, `POST` and `DELETE /api/alm/{provider}/identity` |
| Environments | `PUT /api/org/environments/{name}/protected` ([below](#protected-environments)) |
| Audit log | `GET /api/audit`, `GET /api/audit/export?format=xlsx` ([below](#audit-log)) |

Every route, body and event: [`public/reference/runtime-api.md`](../public/reference/runtime-api.md). The `aka` command
for each route is in the [CLI reference](cli.md).

**A team linked to a directory group.** One team's Save, `PUT /api/teams/{id}` `{ team: { name, members, channels, pick,
email?, hours?, membersFrom? } }`, also sets the team's directory group: `membersFrom` is `<directory>:<group id>` (e.g.
`entra:<group object id>`; anything else answers `422`), `null` or `""` removes it, and left out it stays as it is. A
team with `membersFrom` takes its members from the group at each sync (typed `members` are not used); the sync refuses a
group the Owner hasn't allowed (`aka sso groups`). The answer's `team` carries `membersFrom`. A change is audited
(`team.members.from.changed`) and needs the same write on Team as any team change. CLI: `aka teams add <id>
--members-from entra:<group id>` or `aka teams members <id> from entra:<group id>|off`; SDK: `membersFrom` in
`saveHandoffTeam()`'s team. See [teams.yaml](../public/reference/agent-file.md).

**Role grants limited to environments.** A member's organization roles, a group's roles and a project role can be limited
to some environments with `environments`: a list of environment names (letters, digits and dashes; anything else answers
`400`). Empty, `null` or left out on create means every environment. It is accepted by `PATCH /api/org/members/{email}`
`{ roles?, environments? }`, `POST /api/org/groups` and `PATCH /api/org/groups/{id}` `{ …, environments? }`, and
`PUT /api/org/projects/{project}/roles` `{ subjectType, subject, roles, environments? }` (left out, a project role keeps
its scope). Every member, group and project-role answer carries `environments` (`[]` = all). A pending invitation has no
scope: set it once the person has joined. Changing a scope is a change of the grant: the same grant rules apply (nobody
changes their own, and only within the grantor's own access), and it is audited. A limited grant counts everywhere
except where an environment is named: deploying to or defining an environment, Start deploy, a gateway update and a
pairing code count only the grants that cover that environment. The organization's `grants.yaml` writes the scope as
`environments: [prod]` on an `org_roles`, `groups` or `project_roles` entry.

### Protected environments

`PUT /api/org/environments/{name}/protected` `{ protected: true | false }` turns an environment's Protected switch on or
off and answers `{ name, protected }`. Turning it on needs the Owner or an Admin, turning it off the Owner only
(otherwise `403 { error: 'forbidden', action, message }`, e.g. "Turn off Protected · needs Owner (you are Admin)"). The
environment must be defined (`404` otherwise); a body without a boolean answers `400`. Each change is in the audit log
(`environment.protected`, `environment.unprotected`). An environment whose switch was never set is protected when its
name or tags say production (prod, production, prd, live). Redefining an environment keeps its switch.

On AgentKube.app (hosted) the switch is set in the environment's file, `protected: true|false` in
`environments/<name>.yaml` in the organization repository. There the route answers `400 { error, editable: false, file }`
with the file to edit ("Set `protected: true` in environments/staging.yaml to protect staging."), and the environment
list's entries carry `protectedEditable: false` and `protectedFile`. CLI: `aka env protect|unprotect <name>`; SDK:
`protectEnvironment`, `unprotectEnvironment`.

### Gateway deploys

- `POST /api/connector/pairing` takes, besides the Docker options, `target` (`docker`, `aci`, `cloudrun`), `via` (a
  provider id from `GET /api/alm/providers`) and, with `via`, `alm { repo, branch?, folder?, environments, openChange? }`.
  A cloud target answers `commands`, `update`, `files`, `variables`, `secrets`, `notes`, `isolation` and `guide`; `via`
  answers the provider's `files`, `setupCommands`, `change` (the pull request), `deployId`, and `why` / `downloadWhy`.
- `POST /api/connector/{id}/deploy` `{ environment, via?, to?, override?: { reason } }` → `{ deploy, commands?, why? }`.
  A refusal is `403 { error, refusal, commands? }`; the codes are in the
  [SDK reference](sdk.md#deploy-a-gateway-through-github-alm-providers).
- `GET /api/connector/{id}/deploys` → `{ deploys }`, newest first; `GET /api/connector/{id}/deploys/{deployId}` →
  `{ deploy, commands? }`. A deploy's `status` is `started`, `waiting_for_approval`, `deploying`, `online`, `failed` or
  `refused`.
- `POST /api/connector/{id}/change` `{ action: 'update' | 'rollback', to?, via?, environment? }` → `{ change?, commands?,
  deploy? }`.
- `GET /api/connector`: each row may carry `deployCan`, `pendingDeploys`, `updatedOutside`, `deployMethod` and `via`; the
  answer's `pending` lists gateways added through a provider that haven't paired in every environment yet.
- `GET /api/alm/providers` → `{ providers: [{ id, name, connected, account?, permissions: { needed, granted },
  deployTargets, words, identity? }] }`; `POST /api/alm/{provider}/connect` `{ returnTo? }` → `{ url }`;
  `DELETE /api/alm/{provider}` → `{ ok }` (stops deploys through that provider only).

**Who may start, update and pair.** Start deploy (`POST /api/connector/{id}/deploy`) needs the Owner, an Admin or a
Release manager in that environment, on every environment; Infrastructure is not enough. On a protected environment the
change's authors (whoever opened it or wrote a commit in it) cannot start it; the Owner or an Admin may override with a
non-empty `override: { reason }`, which skips only these rules and is audited. A Retry is a new start under the same
rules. A gateway update (`POST /api/connector/{id}/change`) and a pairing code (`POST /api/connector/pairing`) need the
Owner, an Admin or a Release manager when the environment is protected. Connecting or disconnecting a deploy provider
(`POST /api/alm/{provider}/connect`, `DELETE /api/alm/{provider}`) and the audit log (`GET /api/audit`,
`/api/audit/export`) need the Owner or an Admin; listing the providers (`GET /api/alm/providers`) any member.

**Linked provider accounts.** Each member links their own account at a deploy provider once (identity only).
`GET /api/alm/{provider}/identity` answers `{ provider, member, linked, login?, providerUserId?, linkedAt? }` for the
caller (with `?member=<email>`, the Owner or an Admin reads a member's; `403` for anyone else); `POST /api/alm/{provider}/identity` answers `{ url, expiresAt }`, the provider's sign-in page (good once, for ten
minutes, and only in a browser signed in to AgentKube.app as the same person); `DELETE /api/alm/{provider}/identity` unlinks
the caller's account, and `?member=<email>` lets the Owner or an Admin remove a member's (`403` for anyone else). One
provider account links to one member of an organization (`409` when another member has it). Link, unlink and removal are
in the audit log (`alm.identity.linked`, `alm.identity.unlinked`, `alm.identity.removed`). Start deploy on a protected
environment answers `403 { refusal: 'identity_not_linked' }` until the person starting it has linked their account.

### Audit log

Who did what in the organization, from which surface, in which environment. Owners and Admins only (the action
"Audit log"); anyone else gets `403 { error: 'forbidden', need: 'audit.read', message }`.

`GET /api/audit` answers `{ records, cursor? }`, newest first. Every query parameter is optional:

| Parameter | Meaning |
|---|---|
| `from`, `to` | ISO date or time, both inclusive (a bare date for `to` means the whole of that day) |
| `actor` | the person or service that acted (any case) |
| `action` | an action, or a prefix of actions: `gateway.deploy` matches `gateway.deploy.started`, `gateway.deploy.refused`, … |
| `gateway`, `project` | one gateway, one project (a project team's view of the log is this route with `project`) |
| `limit` | rows per page, 1 to 200 (default 50) |
| `cursor` | the `cursor` of the last answer, for the next page; absent in the answer when there are no more rows. A cursor this route did not give answers 400 |

The same route is also at `/api/org/audit` (with the other organization routes); the hosted console has both
(`/console/api/audit`, `/console/api/org/audit`). Unknown query parameters are dropped.

Each record: `{ id, at, actor, roles?, action, surface?, provider?, gateway?, project?, environment?, reason?, detail? }`.
`surface` is `console`, `cli`, `sdk`, `alm` (a deploy provider; `provider` names it, for example `github`) or `system`
(AgentKube.app itself). `reason` is an override's reason or a refusal's text; `detail` keeps the rest of the event.
A row about a change on GitHub that has a commit (a deploy, an update's pull request, a team list or policy file saved in a
repository) carries it as `detail.commit` (the full 40-character hash, as GitHub gives it) and `detail.commitUrl` (its page).
A row with no commit, or written before commits were recorded, has neither.
CLI: `aka audit`; SDK: `audit()`; console: **Audit log** in the left rail, and **Project team** › **Audit log**.

`GET /api/audit/export?format=xlsx` takes the same filters (not `cursor` or `limit`) and answers an Excel workbook
(`.xlsx`, one sheet "Audit log": When (UTC), Who, Roles, What, From, Environment, Gateway, Project, Reason, Commit, Detail, Id;
From is Console, CLI, SDK, the provider's id such as `github`, an AI app's name such as Claude Code, or "AgentKube"), newest first, at most 50,000 rows. CLI:
`aka audit export --out <file.xlsx>`; SDK: `auditExport()`; console: **Export to Excel**. The headers `x-audit-rows` and `x-audit-truncated` say how many rows it holds and
whether more matched. Each export is itself audited (`audit.exported`, with its filters and row count). A cell that
starts with `=`, `+`, `-`, `@`, a tab or a carriage return is written with a leading `'`, so a spreadsheet never runs it
as a formula.

**"Updated outside AgentKube".** When a gateway reports a new version and AgentKube.app recorded no update or deploy of
it in the last 24 hours, the change was made outside AgentKube.app: the audit log gets `gateway.updatedOutside` (with
the versions before and after), and the gateway's row in `GET /api/connector` carries `updatedOutside: { version,
seenAt }` until a later version change that AgentKube.app made.

**An organization group linked to a directory group.** `POST /api/org/groups` `{ name, membersFrom, roles? }` makes a
group whose members come from an Entra group the Owner allowed (`aka sso groups`); `PATCH /api/org/groups/{id}`
`{ membersFrom }` links an existing group (`entra:<group object id>`) or unlinks it (`null`, `""` or `"off"`: the
members stay, typed from then on). A group on no allowed list answers `403`; `membersFrom` with `members` answers `400`.
The answer's `group` carries `membersFrom` (a link also sets `source: "entra"` and `externalId`; a group that only has
`source` and `externalId`, as before, is not linked and keeps typed members) and, after a link, `sync` (the members taken
now, or why not). A linked group is read only: a `members`, `source` or `externalId` change answers `409`
("Synced from entra:<id> and read only here"); its name and roles stay editable. Its members follow the directory group:
every 15 minutes (the hosted engine's directory job, for every organization with linked groups), at each single sign-on (from the ID token's groups claim, people
added and removed; when Entra sends too many groups to list, the sync alone) and on `POST /api/org/groups/sync` `{ id? }`
(Team write), which answers `{ groups: [{ id, name, membersFrom, added, removed, members?, error? }], changed, synced }`.
Being in a linked group admits nobody: with **join on first sign-in** off, an invitation is still needed. Changes are
audited (`group.linked`, `group.members.synced` with `via: sso | sync | manual`). When an Owner takes the Entra group off
the allowed list, the linked group's synced members are taken out at once (audited with `reason: "not_allowed"`); the
link stays, and adding the group back brings them back at the next sync. The grant rules hold: a group's roles are never
given to a group the grantor is in, and for a linked group the directory group's members now count (not only the ones
synced so far); when the directory can't be asked, the grant answers `503` and nothing is given.

**Project roles.** `GET /api/org/projects/{project}/roles`, `PUT /api/org/projects/{project}/roles`
`{ subjectType: "person" | "group", subject, roles, environments? }` and `DELETE /api/org/projects/{project}/roles/{type}/{subject}`
(Team write on the project). A group `subject` may be `entra:<id>`: the group linked to that allowed directory group, made
(named from the directory, no organization roles; Team write on the organization) when there is none. CLI:
`aka project <name> team [add|remove]`; SDK: `projectRoles`, `setProjectRole`, `removeProjectRole`.

**Single sign-on "Default role: none".** `PUT /api/org/sso` `{ defaultRole: "none" }` (Owner): a person who joins by
single sign-on with no claim mapping gets no organization role, only the project roles of the groups they are in.

## Platform API

The `/v1` calls that runtimes, the console and the hosted site make to AgentKube.app: sign-in, organizations,
environments, members and roles, policy, licences, activation, check-in and heartbeats. Base URL
`https://api.agentkube.app`.

The contract is public and versioned: [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml) (OpenAPI 3.1,
package `@agentkubeapp/api`). Every call carries a token, and runtimes a licence. Every operation, with its parameters
and responses: [Platform API reference](platform-api.md).

## Authentication

- **The console** signs in through AgentKube.app. Every `/api/*` route then needs a session cookie.
- **An `api`-scope key** (**Settings** › **API keys**) is accepted as `Authorization: Bearer <key>` by a self-hosted
  runtime's `/api/*` and by the hosted API at AgentKube.app (`https://agentkube.app/console/api/*`). On both a key may
  only run and chat with agents, read conversations, answer approvals and list or read agents (on the hosted API, in
  the organization it was made in); every other route, the builder included, answers `403`. A key limited to some agents
  reaches only those. An unknown or revoked key answers `401`. See [SDK](sdk.md#sign-in). A key made with teams
  (`teams: [...]`, `aka keys create --scope api --team <id>,…`) may also read and set those hand-off teams' members
  (`GET`, `PUT`, `PATCH /api/teams/<id>/members`); other teams answer `403`.
- **Single sign-on**: an organization can sign its people in with its own OpenID Connect provider (Microsoft Entra ID or
  any other): `aka sso set`, then `/signin/sso?org=<id>` in a browser or `aka login --sso <id>`. Settings:
  `GET /api/org/sso` (Settings read); `PUT`, `DELETE /api/org/sso` and `POST /api/org/sso/test` (Owner only; the client
  secret is write-only; the test at most 5 times a minute). The directory groups teams may take members from
  (`members_from`): `GET /api/org/sso/groups`, `POST /api/org/sso/groups` `{ group, name? }` and
  `DELETE /api/org/sso/groups/<id>` (Owner); the sync refuses any other group. Without `name`, the server looks the
  group's display name up in the directory (Microsoft Graph, the app's GroupMember.Read.All, as the group search does),
  so a group added from the CLI, the SDK or the console shows the same name; if the lookup fails the group is still
  added by its id, and its name is filled in later when the list is read. A session from an organization's single
  sign-on is for that organization only, and an organization that requires single sign-on refuses other sessions on
  every route (its Owners excepted). An existing member's account is linked to an SSO identity on first use only if it is
  not an Owner's and belongs to no other organization; after that, only that identity.
- **A `builder`-scope key** is the embedded builder's (`<agent-builder key="…">`): the same bearer, on hosted and
  self-hosted, reaching only the builder chat, what the element reads to show itself (agents, the folder, the runtime's
  state) and the builder's own Create and Apply of what it proposed. Everything else answers `403`; a builder key limited
  to some agents is refused the builder.
- **The CLI** sends `Authorization: Bearer <token>` (the token `aka signup` or `aka login` got) and signs every request
  with the key pair kept in `~/.agentkubeapp/` (`x-agentkubeapp-cli-key`, `-time`, `-nonce`, `-signature` headers). A
  copied token alone is not enough. `x-agentkubeapp-project` names the project a call acts in.
- **Public routes**: `/api/health`, `/api/version`, `/api/auth/*`, `/api/sessions` and below (protected by widget keys
  and domain restrictions), and the widget files.
- A refused call answers `401 { error: 'sign in required', signin: '/api/auth/start' }`.

## Typed client

`@agentkubeapp/core` ([`packages/core`](../../packages/core)) is the SDK the `aka` CLI is built on: a client on
AgentKubeApp's API with sign-in, request signing, chat, approvals and the builder. Every route is also written once in
`@agentkubeapp/core/http` (`routes`), with the answer types. How to install it, sign in and use it: [SDK](sdk.md).

## Related

- [SDK](sdk.md)
- [Platform API reference](platform-api.md)
- [Configuration](configuration.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
