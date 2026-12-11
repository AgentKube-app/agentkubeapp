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

Every route, body and event: [`public/reference/runtime-api.md`](../public/reference/runtime-api.md). The `aka` command
for each route is in the [CLI reference](cli.md).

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
  (`members_from`): `GET /api/org/sso/groups`, `POST /api/org/sso/groups` `{ group }` and
  `DELETE /api/org/sso/groups/<id>` (Owner); the sync refuses any other group. A session from an organization's single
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
