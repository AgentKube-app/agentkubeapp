# Webhooks

AgentKube.app can tell your systems what happened in a conversation as it happens: it POSTs a signed JSON event to the
HTTPS endpoints you register. This works the same on AgentKube.app and on a self-hosted runtime.

## Events

| Event | When |
|---|---|
| `session.waiting_human` | a conversation waits for a person (a hand-off, or an approval in the Inbox) |
| `inbox.decided` | a team approved or requested changes on an Inbox item |
| `session.resolved` | the agent finished a conversation |
| `turn.completed` | an agent turn ended (outcome: completed, stopped, timeout or error) |
| `file.ready` | the agent made a file in a conversation |
| `session.ended` | a conversation was closed |

Each endpoint picks its events (`*` is all of them). `ping` is sent only by `aka webhooks test`.

The body is `{ id, type, created, data }`. `data` carries ids and a summary only: `session`, `agent`, `project`, plus,
per event, the status, the turn's outcome, the Inbox item and decision, or the file's name, type, size and sha256. It
never carries a transcript or a file's bytes. Read those with an `api` key, for example
`GET /api/sessions/{session}/files/{name}`.

## Register an endpoint

```sh
aka webhooks add https://portal.example.com/hooks/agentkube --events file.ready,inbox.decided
```

The answer shows the endpoint's signing secret (`whsec_…`) once. It is never shown again. Keep it in your receiver's
secrets.

Other commands (`aka help webhooks`):

- `aka webhooks`: the endpoints and the events.
- `aka webhooks update <id> --events "*"`: change the URL, the events or the description.
- `aka webhooks enable <id>`, `aka webhooks disable <id>`: turn deliveries on or off.
- `aka webhooks remove <id>`: remove the endpoint. Waiting deliveries end; the log stays.
- `aka webhooks test <id>`: send a `ping` and show the result.
- `aka webhooks rotate <id>`: a new secret. The old one keeps signing for 24 hours. `--now` ends it at once.
- `aka webhooks deliveries [--endpoint <id>] [--state failed] [--event file.ready]`: the delivery log.
- `aka webhooks delivery <id>`: one delivery and its attempts.
- `aka webhooks redeliver <id>`: send the same event again.

The routes are `GET`/`POST /api/webhooks`, `PATCH`/`DELETE /api/webhooks/{id}`, `POST /api/webhooks/{id}/rotate`,
`POST /api/webhooks/{id}/test`, `GET /api/webhooks/deliveries[/{id}]` and
`POST /api/webhooks/deliveries/{id}/redeliver`. They need **Settings** read (list) or write (change); `api` and `builder`
keys can't reach them.

## Verify a delivery

Every delivery carries these headers:

| Header | Value |
|---|---|
| `X-AgentKubeApp-Event` | the event type |
| `X-AgentKubeApp-Delivery` | the event id. It is the same on every retry and redeliver, so dedupe on it. |
| `X-AgentKubeApp-Timestamp` | unix seconds when this attempt was signed |
| `X-AgentKubeApp-Signature` | `v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`. During a rotation two `v1=` values are sent; one matching is enough. |

With the SDK:

```ts
import { verifyWebhook } from '@agentkubeapp/core';

const r = verifyWebhook({ body: rawBody, headers: req.headers, secret: process.env.AKA_WEBHOOK_SECRET! });
if (!r.ok) return res.status(400).end(r.error);
// r.event: { id, type, created, data }
```

`verifyWebhook`:

- checks the signature in constant time;
- refuses a timestamp more than 5 minutes off (the replay window);
- parses the body.

Pass the raw body, not re-serialised JSON. During a rotation you may pass both secrets: `secret: [oldSecret, newSecret]`.

## Delivery and retries

A delivery counts as successful when your endpoint answers `2xx` within 10 seconds. If it doesn't, AgentKube.app retries
after about 30 s, 2 min, 10 min, 1 h and 6 h, which makes 6 attempts. After that the delivery is marked `failed`.
Redirects are not followed.

The log keeps the newest 1,000 deliveries. Each organization can have up to 20 endpoints, and an event body is at most
64 KB.

## Where an endpoint may point

| Where | Allowed addresses |
|---|---|
| AgentKube.app | Public addresses only, the same rule as hosted tools. Private, loopback, link-local and metadata addresses are refused. |
| Self-hosted | Your own network is allowed, so your portal may be internal. Cloud metadata and link-local addresses are always refused. |

The address is checked when it is saved and again before every attempt.

## Where the endpoints are kept

| Where | Storage |
|---|---|
| Self-hosted | `<state>/.agentkubeapp/webhooks.json`, readable by its owner only |
| AgentKube.app | The organization's encrypted state |

Secrets are never answered after create or rotate, and never logged.

## Related

- [CLI reference](../reference/cli.md)
- [SDK](../reference/sdk.md)
- [API overview](../reference/api.md)
