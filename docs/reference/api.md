# API overview

Two HTTP APIs: the gateway API that your runtime serves, and the Platform API at AgentKube.app.

**On this page**

- [Gateway API](#gateway-api)
- [Platform API](#platform-api)
- [Authentication](#authentication)
- [Typed client](#typed-client)
- [Related](#related)

## Gateway API

Served by the runtime (port `4000` when self-hosted). JSON, with server-sent events for replies.

| Area | Main routes |
|---|---|
| Sessions (widget, hosted page, console) | `POST /api/sessions`, `POST /api/sessions/{id}/messages`, `GET /api/sessions/{id}/events` |
| Files | `GET`, `PUT` and `DELETE /api/files/{path}`, `POST /api/files/apply` |
| Inbox and teams | `GET /api/inbox`, `POST /api/inbox/{id}/pick`, `/messages`, `/handback`, `GET` and `PUT /api/teams` |
| Providers | `GET /api/providers`, `POST /api/providers/test`, `POST /api/providers/{id}/key` |
| Tools | `GET /api/tools` |
| Go live | `GET /w.js`, `GET /chat/{agent}` |
| Health and version | `GET /api/health`, `GET /api/version` |
| Deploy | `GET /api/deploy/targets`, `GET /api/deploy/{target}` |

Every route, body and event: [`public/reference/runtime-api.md`](../public/reference/runtime-api.md).

## Platform API

The `/v1` calls that runtimes, the console and the hosted site make to AgentKube.app: sign-in, organizations,
environments, licences, activation, check-in and heartbeats. Base URL `https://api.agentkube.app`.

The contract is public and versioned: [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml) (OpenAPI 3.1).
Every call carries a token, and runtimes a licence.

## Authentication

- **Console sign-in** is on whenever the runtime is connected to AgentKube.app. Every `/api/*` route then needs a
  session cookie or `Authorization: Bearer <key>` with an `api`-scope key from **Settings** › **API keys**.
- **Public routes**: `/api/health`, `/api/version`, `/api/sessions` and below (protected by widget keys and domain
  restrictions), and the widget files.
- A refused call answers `401 { error: 'sign in required', signin: '/api/auth/start' }`.

## Typed client

`@agentkubeapp/client` (`packages/client`) is the typed client every surface in this repository uses.

## Related

- [Configuration](configuration.md)
- [Keys and secrets](../guides/keys-and-secrets.md)
