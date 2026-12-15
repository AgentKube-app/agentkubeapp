# Widget, hosted chat page and embeddable builder

How a created agent goes live on a website. On a self-hosted runtime, everything here is served by your own runtime.

## w.js — the chat widget

`w.js` is one dependency-free script (no React; about 11 KB, 4.5 KB gzipped). The runtime serves it at `/w.js`.

```html
<script src="https://agents.example.com/w.js" data-agent="intake-desk"></script>
```

### Attributes

| Attribute | Required | Default | Meaning |
|---|---|---|---|
| `data-agent` | yes | | Agent id: the file name, `agents/intake-desk.md` → `intake-desk` |
| `data-runtime` | | the script's origin | Runtime base URL. Usually omitted: the widget talks to wherever it was loaded from |
| `data-inline` | | | CSS selector of a container. When set, the panel fills that element instead of floating |
| `data-accent` | | widget default (indigo) | Any CSS color for the launcher, avatar, user bubbles and send button |
| `data-position` | | `right` | `right` or `left`: which corner the launcher sits in |
| `data-welcome` | | `Hi! How can I help?` | First message shown. Empty string = none |
| `data-name` | | the agent id | Display name in the panel header |
| `data-avatar` | | initials of the name | Up to two letters, or an image URL |
| `data-no-brand` | | | Present = hide the "Built with AgentKubeApp" line |
| `data-source` | | `widget` | What the session is counted as (see Stats). The hosted page sets `chat`, the Go live preview `preview` |
| `data-token` | | | A widget token for the user signed in on your site (see "Signed-in users"). Absent: an anonymous conversation |

### Behaviour

- **Floating** (default): a 56 px launcher bubble fixed in the chosen corner. Clicking it opens a 360×520 panel (full screen under 480 px wide). The panel has a header (avatar, name, "Usually replies right away", close), the message list, a composer, and the powered-by line.
- **Inline**: the same panel rendered into the container, no launcher, no close button; the panel fills the container's height (`height: 100%`, at least 360 px).
- **Session**: on open (floating) or on mount (inline) the widget calls `POST <runtime>/api/sessions` with `{ agent, source }` once per page. The id is kept in `sessionStorage` under `agentkubeapp.widget.<runtime>.<agent>`, verified with `GET /api/sessions/{id}` on reload, and recreated when the runtime no longer knows it.
- **Messages**: `POST /api/sessions/{id}/messages` with `{ text }`, reading the `text/event-stream` reply. Events handled: `text` deltas appended live to one assistant bubble per `message_start`; `handoff` shows the line "A person will pick this up"; `human { name, text }` (inbox, Phase 2 item 3) shows the person's message with their name above it; `error` shows the message as a muted line. Other events are ignored. A typing indicator shows until the first delta.
- **Live**: while the panel is open (always, inline) the widget keeps `GET /api/sessions/{id}/events` open, with the same access as its other session calls (the session id, no key). Team replies from the Inbox (`human { name, text, team? }`) show in the human bubble with "Name · Team" above them; the automatic follow-ups (`message_start { auto }`, `text`, `follow_up`, `done`) and the agent resuming show as agent messages; `handback` shows "<name> is back in the conversation". It reconnects with backoff (1, 2, 5, 10, 30 s) and, on each reconnect or reopen, shows the team replies and follow-ups from the transcript that it missed. Messages already on screen are not repeated (by message id, and by text for replies and follow-ups). Closing the panel ends the subscription. A runtime without the route (404, 405, 501 or not an event stream) turns it off for the page: the widget then behaves as before.
- **Styles**: one injected `<style id="agentkube-widget-style">` using CSS variables on the `.afw` root: `--afw-accent`, `--afw-on-accent`, `--afw-bg`, `--afw-fg`, `--afw-muted`, `--afw-line`, `--afw-fill`, `--afw-radius`, `--afw-font`. Dark mode follows `prefers-color-scheme`. A host page may override any variable on `.afw`.
- `window.AgentKubeAppWidget` (also `window.AgentKube`) exposes `open()`, `close()`, `toggle()`, `send(text)` and `isOpen` for the host page, and, for a signed-in user, `identify(token)`, `inbox()` and `decide(id, 'approved' | 'changes', note?)`.

### Signed-in users

The widget key is public, so a plain widget conversation is anonymous. When your site knows who is signed in, your **server** asks the runtime for a short-lived widget token for that user and the page passes it to the widget:

```bash
# your server, with an api key (never from the browser)
curl -X POST https://agents.example.com/api/widget/tokens \
  -H "Authorization: Bearer $AGENTKUBEAPP_API_KEY" -H 'content-type: application/json' \
  -d '{"email":"dana@example.com","agents":["events-desk"],"ttl":10}'
# → 201 { "token": "awt_…", "email": "dana@example.com", "agents": ["events-desk"], "expires": "…", "ttl": 10 }
```

```html
<script src="https://agents.example.com/w.js" data-agent="events-desk" data-key="ak_…" data-token="awt_…"></script>
<script>
  // before the token expires, from a fresh one your server minted
  AgentKube.identify(newToken);
</script>
```

- The token is signed by the runtime (HMAC-SHA256), lives 5 to 15 minutes (10 unless `ttl` says), is bound to your organization and to the agents it names (none: every agent the key may open), and carries no key material. A key limited to some agents mints tokens for those only. Revoking the key that minted a token ends it at once.
- **Who may mint for whom.** An `api` (or `full`) key mints a token for any email: that is your server vouching for its own signed-in user. A signed-in member with Go live write (the console or `aka keys token`) mints one for **their own email only**, to try the widget as themselves; a token for anyone else answers 403 (`A signed-in person mints a widget token for their own email only…`).
- **Checked on every use.** Besides the signature and expiry, each use checks again that the key that minted it is still valid, that the member who minted it is still a member allowed to mint (Go live write), and, for a key's token minted for one of your members, that they are still a member. Removing a member, or the role that let them mint, ends their tokens at once (401), and a conversation they signed stops counting as signed. This applies where the runtime knows its members: on AgentKube.app (accounts) and on a licensed self-hosted runtime (the grants files); a token for a user of your site who is not a member depends on the key only.
- The widget sends it in the body of `POST /api/sessions` (`token`); the conversation then carries the verified user (`signedUser: { email, until }` on the session). The key and domain checks still apply. `AgentKube.identify(token)` calls `POST /api/sessions/{id}/identify { token }` to keep it signed; a token for another user starts a new conversation (409 on the old one).
- **Inbox in the widget**: with a token, the widget lists the Inbox items waiting for a decision from the user's teams and shows **Approve** / **Request changes** on each (the same Inbox decision API as the console: pick, then decision). These calls carry the token as `Authorization: Bearer awt_…`; the Inbox acts as the token's user (an `as` for anyone else is refused, 403), sees only their teams' items, never decides an approval gated by an organization role, and records the action `via: widget`. A token reaches only `GET /api/inbox`, `GET /api/inbox/{id}` and `POST /api/inbox/{id}/pick|decision`; any other route answers 403, a bad or expired token 401.
- Make tokens with the SDK (`api.widgetToken({ email })`, with an `api` key) or, to test as yourself, the CLI (`aka keys token you@example.com`, your own email).

### Who may talk to an agent

An agent file's `access:` says who may talk to it, everywhere: the widget, the hosted chat page, API sessions, members' own conversations (Use, Try), channels, and approval answers in a conversation.

| `access:` | Who |
|---|---|
| `public` (also when absent) | anyone, no sign-in |
| `signed-in` | anyone authenticated: a widget token (`data-token`), an SSO or AgentKube.app sign-in, or a verified channel identity |
| `members` (`private` is the same) | members of the organization (its members and invitations taken up, anyone with a role, and everyone in `teams.yaml`) |
| `{ teams: [hr, finance] }` | only people in those teams of `teams.yaml` (teams may take their members from a directory group, `members_from`) |

```yaml
access: { teams: [hr, finance] }
```

In the widget and the hosted chat page the person is the token's user: opening a conversation with an agent that is not public without a token answers 403 (`private: true, access: <level>`); a token for someone the level does not let in also answers 403; a message, or an approval answer, after the user's token expired answers 401 (`private: true, expired: true`) until `AgentKube.identify(token)` signs the conversation again, so refresh it before `expires`. In members' own conversations the person is the one signed in (so a teams agent refuses a member outside its teams); an API key is the organization's integration and passes every level. On a channel, only a verified identity counts: Microsoft Teams on a single-tenant bot (the tenant's roster gives the address); Slack, WhatsApp, SMS and email cannot say who is writing, so an agent that is not public answers there with a short refusal and runs nothing. `aka agents` and `GET /api/agents` show each agent's `access` (and `accessTeams`). The widget key's agent list still applies on top: `access` does not make an agent reachable from a key that does not list it.

Build and test: `npm run build -w @agentkubeapp/widget` (Vite lib mode, prints the gzipped size), `npm test -w @agentkubeapp/widget` (vitest + jsdom: attribute parsing, session creation, message rendering with a stubbed fetch and stream).

## Hosted chat page

`GET /chat/{agent}` is a plain page for customers without a website: the widget inline, filling the viewport (720 px column on desktop), `<title>` = the agent's name, `data-source="chat"`. 404 for an unknown agent.

`GET /chat/{agent}?preview=1` is what the Go live tab's preview iframe loads. In preview mode the query params `accent`, `position`, `welcome`, `name`, `avatar` become the matching `data-*` attributes (HTML-escaped), `inline=1` renders the inline variant, `nobrand=1` hides the brand line, and the widget is floating over a placeholder page and opened on load. Preview sessions are created with `data-source="preview"` and do not count as real conversations.

## Snippets

The Go live tab writes three snippets, using `AGENTKUBEAPP_PUBLIC_URL` when set and the runtime's origin otherwise. Only attributes that differ from the defaults are written.

```html
<!-- Floating -->
<script src="https://agents.example.com/w.js" data-agent="intake-desk"></script>

<!-- Inline -->
<div id="agentkube-chat" style="height:520px"></div>
<script src="https://agents.example.com/w.js" data-agent="intake-desk" data-inline="#agentkube-chat"></script>

<!-- Link -->
https://agents.example.com/chat/intake-desk
```

## Reachability and status

A widget on a public website must reach the runtime. `GET /api/reachability` reports:

- `mode: 'local'`, `reachable: false` when `AGENTKUBEAPP_PUBLIC_URL` is unset. The Go live card explains the two options: **Use a secure relay** (shown disabled, "Decision pending": plan not built) and **I will expose it myself** (own domain or reverse proxy with TLS, then set `AGENTKUBEAPP_PUBLIC_URL`).
- `mode: 'cloud'` with `publicUrl` when it is set. The runtime verifies by fetching `<publicUrl>/api/health` (5 s timeout, result cached 60 s, `?refresh=1` re-probes) and reports `reachable` and `checkedAt`, plus `error` when the probe failed. The card shows the address and a **Test from outside** button.

Status pill (sidebar rows and the agent header): **Draft** until a real session exists; then **Live** when `reachable` or `mode` is `cloud`; **Unreachable** when sessions exist but the runtime is local. Real sessions are those created with `source` `widget` or `chat`, counted per agent in `.agentkubeapp/stats.json` and read through `GET /api/stats`.

## CORS

The widget runs on the customer's site, so `/api/sessions` and `/api/sessions/*` answer any origin (`Access-Control-Allow-Origin: *`, methods GET, POST, OPTIONS, headers `content-type` and `accept`). `/api/inbox` and `/api/inbox/*` answer any origin too, with the `authorization` header allowed, for a signed-in user's widget token (never cookies: no credentials are allowed). The builder routes answer other sites only while the organization embeds the builder (see "Embedding the builder on your site" below): only its allowed origins, only with a signed-in person's builder token (never an API key from a page), never with credentials. No other route is opened: files, agents and providers stay same-origin. There is no authentication on the session routes in Phase 2; anyone who can reach the runtime can start a conversation with any agent in the folder, which is the same as any public chat widget.

## builder.js — the embeddable builder

`builder.js` is one script (about 124 KB gzipped) served at `/builder.js`. It defines the custom element `<agent-builder>`:

```html
<script src="https://agents.example.com/builder.js"></script>
<agent-builder runtime="https://agents.example.com" agent="intake-desk" accent="#1f8a5b"></agent-builder>
```

| Attribute | Meaning |
|---|---|
| `runtime` | API base. `""` or `/` = the page's origin. The UI's API client `BASE` is set from it |
| `agent` | Agent in focus (opens its Chat tab). Omitted = New agent |
| `accent` | CSS color → `--ab-accent` on the element |
| `radius` | Number (px) or CSS length → `--ab-radius` |
| `theme` | `light` or `dark`; omitted follows the system |
| `pk` | The organization's public key (`pk_<org>_…`, `aka keys embed snippet`). Safe in a page: it works only from the allowed origins and does nothing by itself. Needed on another site |
| `token` | The person signed in on the host page (optional; see "Signing in" below): your app's own single sign-on token, or a builder token your server mints. Without one the element shows a **Sign in** button. What the builder applies is made as that person (a token an `api` key minted: "<email> via API key <key id>") |

The element also has `identify(token)` (a new token at any time; setting the `token` attribute again does the same) and a `getToken` property the page may set: a function returning a fresh token of its own, asked when ours ends and cannot be refreshed. The `key` attribute of earlier versions is ignored: an API key is never taken from a page.

The element renders the app in the Shell's embedded mode (frame 1k): no sidebar, a 48 px header with the section tabs, the host owns everything outside. Theme tokens (`tokens.css`) are injected once, scoped to `agent-builder` instead of `:root`, with the page-level `html`/`body` rules removed, so a host may set any `--ab-*` variable on the element. Routing is in memory: the host page's `location` is never touched. The element is `display: block; height: 100%`; the host sizes it.

Known limits: one embedded builder per page shares one in-memory route (a second element follows the first's navigation). The builder's API calls go to `runtime`; a page on another origin needs the organization to embed the builder (next section).

### Embedding the builder on your site

Off unless the organization turns it on. Three steps, all from the CLI (the same routes the console's Settings use), by an **Owner**:

```bash
aka keys origins add https://cms.example.com     # the site that embeds the builder (an exact origin)
aka keys embed on                                # asks first; makes the public key (runtime.yaml access.embed_key)
aka keys embed snippet --agent intake-desk       # the snippet with this runtime's address and the public key
```

Hosted (AgentKube.app), the snippet loads the builder from `https://agentkube.app/builder/<org>/builder.js` and sets `runtime="https://agentkube.app/builder/<org>"`; the builder's calls go to `/builder/<org>/api/…`, which relays only the builder's routes, as the signed-in person, to that organization. `builder.js` answers 403 ("turned off") while embedding is off. Self-hosted, the runtime's own address is used (`/builder.js`, set `AGENTKUBEAPP_PUBLIC_URL`).

```html
<script src="https://agentkube.app/builder/acme/builder.js"></script>
<agent-builder runtime="https://agentkube.app/builder/acme" pk="pk_acme_…" agent="intake-desk"></agent-builder>
```

The builder shows only when the page gives **both** the public key and a signed-in person. The person then acts with their own role, exactly as in the console: the same roles and permissions, the same approval flow. The public key alone does nothing (every builder route answers 401 "Sign in to use the builder.").

#### Signing in

Three ways, all ending in our **builder token** (`awt_…`, 15 minutes, for the builder only):

1. **The Sign in button** (no `token`). The element opens a pop-up at `<runtime>/builder-signin?pk=…&origin=<the page's origin>&state=…&nonce=…`. The person signs in there as in the console (password, or the organization's single sign-on) and must be a member of the organization. The pop-up hands the token back by `postMessage` to the page's exact origin (an allowed one) with the same `state` and `nonce`; the element ignores any other message. The token never goes in a URL.
2. **Your app's single sign-on token** (`token="eyJ…"`, the ID token your app got from the same identity provider the organization signs in with). The element exchanges it: `POST <runtime>/api/builder/token { pk, idToken }`. It is checked (the provider's signing keys, issuer = the organization's tenant/issuer, audience = an app an Owner trusts, not expired, the email in the organization's single sign-on domains, a member or joining by the organization's single sign-on rules) and swapped for our builder token. Your app's token is never stored. An Owner lists the trusted apps: `aka sso trusted-apps add <app (client) id>`. Hosted only for now.
3. **A builder token your server mints** (`token="awt_…"`): `POST /api/widget/tokens { email, audience: "builder" }` with an `api` key (`aka keys token <email> --audience builder`). The key needs its **may sign people in to the builder** switch, off by default and turned on or off by an Owner only: `aka keys builder-signin <key label or id> on|off` (`PUT /api/access/keys/{id}/builder-signin { on }`). Without it the mint answers 403. With it the person still acts with their own role, never more:
   - a key never signs in an Owner or an Admin (their own roles or their groups'): 403, they sign in themselves (1 or 2);
   - only a member of the organization, and only where the runtime knows its members' roles (hosted, or a licensed self-hosted runtime with sign-in): 403 otherwise;
   - a key limited to some agents mints tokens limited to those agents, held to the key's rule (the agent pages and lists only; the builder chat, which works across agents, answers 403);
   - every use checks again: turning the switch off, revoking the key, removing the person or making them an Owner or Admin ends the token at once (401).

   Every builder call made with such a token is logged with the key's id (never the token or the email), and what it changes is recorded as `<email> via API key <key id>` (see "Who made a change").

Our token lasts 15 minutes. The element refreshes it a minute before it ends (`POST /api/builder/token { pk, token }`); when that fails it asks `element.getToken()`, and otherwise shows Sign in again. A call with an ended token answers 401 `{ expired: true }`; nothing is ever made as a key instead.

**Token audiences.** A token says whom it is for: the support widget (the default) or the builder. A widget token is refused on the builder (401), a builder token is refused on the widget and on every route that is not the builder's (403).

**Rotating the public key.** `aka keys embed rotate` (an Owner only, asks first) makes a new one: pages with the old key stop showing the builder and every builder token made with it stops at once. Update the snippet.

**Owner only.** Adding or removing an allowed origin, the Disable domain restrictions switch, turning embedding on or off and rotating the public key need the **Owner** role (an Owner through a group counts). An Admin still sees them. The rule holds on every path: the console and CLI routes (`/api/access/origins`, `/api/access/embed`, `/api/access/embed/rotate`), and `runtime.yaml` itself. A `PUT /api/files/runtime.yaml` or `POST /api/files/apply` that changes `access.allowed_origins`, `access.enforce_origins`, `access.embed_builder` or `access.embed_key` is refused for anyone else with `403 { error: 'forbidden', owner: true, message: "Changing the allowed origins, domain restrictions or embedding the builder needs the Owner role." }`. This stops an Admin from adding a site of their own and getting the Owner to sign in to the builder there. Every change writes an audit event (`access.embed.changed`) with who made it, the route, and each changed field's old and new value. The public key appears only as its fingerprint (`p_…`), never as its value. Self-hosted, the event goes in the policy audit log; hosted, it goes in the organization's audit.

Rules (CORS on the builder routes only: the builder chat, what the element reads, its Create and Apply, and the token exchange):

- A page is answered only when embedding is on and its origin is listed **exactly** in the allowed origins: `https://host[:port]`, or `http://localhost[:port]` / `http://127.0.0.1[:port]` for local development. The same rule applies to the Sign in pop-up (`/builder-signin`) and the token exchange. The builder ignores wildcard entries (`https://*.example.com`) and other `http://` origins; the widget still uses them under its own rules. A bare `*` never counts, and the Disable domain restrictions switch does not open the builder.
- A preflight (`OPTIONS`) from any other origin answers 403 with no CORS headers, so the browser never sends the call. A call with a token from such an origin answers 403.
- An API key from a page is refused (403 "The embedded builder no longer takes an API key from a page…"). Keys still work from your servers, as before.
- Rate limits per public key: 60 token exchanges a minute, 30 new builder chats every 10 minutes (429 beyond).
- No credentials: the answer never has `Access-Control-Allow-Credentials`, so the browser neither sends nor exposes cookies. Allowed request headers: `authorization`, `content-type`, `accept`, `x-agentkubeapp-builder`, `x-agentkubeapp-project`. Methods: GET, POST, PUT.
- The runtime's own pages (the console) are not affected: on the runtime's own origin and without `pk`, the element uses the console's sign-in as before.

Because it uses no cookies and never touches the host's `location`, the element works directly on a page or inside an iframe, including CMS editors that block third-party cookies. The page's origin is what is checked, so list the editor's origin (and the iframe's, when the builder sits in one).

**Who made a change.** Every builder chat belongs to the signed-in person: what it applies is committed as them (hosted: the commit's author), and `GET /api/builder/sessions/{id}` shows `signedUser { email, until }`. When an `api` key minted the person's token, the change is attributed to them **via that key**: the author reads `<email> via API key <key id>` (with AgentKubeApp's address, not the person's), since the key, not the person, vouched for who they are, whether the token came with a builder key's chat or as the builder's own bearer token (`token="awt_…"`, hosted and self-hosted alike); a token the person got by signing in (their own, or through the public key) commits as them. When the person is removed from the organization (or the `api` key that minted their token is revoked, or the public key is rotated), their token stops at once: 401 `{ expired: true }` until the page gives a new one. Proposals still need Apply in the builder, and Apply goes through the same checks (and approvals) as in the console.

`GET /embed-preview.html?accent=…&agent=…&theme=…` is a page with one `<agent-builder runtime="/">`, used by Settings → Embed the builder for the live preview of the accent picker.

## Routes added (also in runtime-api.md)

- `GET /w.js`, `GET /builder.js` — the built scripts (404 with a hint when not built)
- `GET /chat/{agent}` — hosted page; `?preview=1` + params as above
- `GET /embed-preview.html`
- `GET /api/reachability` → `{ mode, publicUrl?, reachable, checkedAt?, error? }`
- `GET /api/stats` → `{ agents: { [name]: { sessions, lastSessionAt, sources } } }`
- `POST /api/sessions` accepts `source`
- `PUT /api/access/embed` `{ embed_builder }` — embedding the builder on the allowed origins (`aka keys embed on|off`); the answer carries `embed_key`
- `POST /api/access/embed/rotate` — a new public key, an Owner only (`aka keys embed rotate`)
- `POST /api/builder/token` `{ pk, idToken }` or `{ pk, token }` → `{ token, email, expires, ttl, audience: "builder" }` (an allowed origin only)
- `GET /builder-signin?pk&origin&state&nonce` — the Sign in pop-up
- `POST /api/widget/tokens` accepts `audience: "widget" | "builder"` (a key's builder token: only with its builder sign-in switch on, never for an Owner or Admin)
- `PUT /api/access/keys/{id}/builder-signin` `{ on }` — whether an `api` or `full` key may sign people in to the builder, an Owner only (`aka keys builder-signin <key> on|off`); keys list it as `builder_signin: true`
- `GET|POST /api/org/sso/trusted-apps`, `DELETE /api/org/sso/trusted-apps/{app}` — the apps whose sign-in tokens the builder takes (`aka sso trusted-apps`)
- Hosted: `GET /builder/{org}/builder.js`, `/builder/{org}/builder-signin`, `/builder/{org}/api/builder/token` and `/builder/{org}/api/…` (the builder's routes)

## Access: organization, domain restrictions, API keys

Without any setting, anyone who finds the snippet can open sessions. Under Settings › General the workspace sets its **organization** (`org: { id, name }` in runtime.yaml), its **domain restrictions** (`access.allowed_origins`, origins such as `https://northwind.health` and `https://*.northwind.health`) and generates **API keys** (`access.keys`, `ak_<org>_<random>`, with scopes `widget` | `mcp` | `api` | `builder` and an optional list of agents).

The snippet then carries `data-org` and `data-key` beside `data-agent`, and the widget sends `org` and `key` with `POST /api/sessions`. As soon as the workspace has any key or any allowed origin, sessions with `source: widget` or `chat` are refused (403) unless: the key exists and has the `widget` scope and allows the agent; the request's Origin (or Referer) matches an allowed origin; and `org`, when sent, is the workspace's. The runtime's own origins (the console, the hosted chat page) are exempt, so previews and `/chat/<agent>` keep working. The key is public by design: the domain check is what stops other sites, so a key alone is not enough.

Keys with the `mcp` scope protect the MCP servers: the business and demo MCP servers read the folder's runtime.yaml and, once such a key exists, require `Authorization: Bearer <key>` on `/mcp` (401 otherwise). The runtime sends that bearer automatically to servers marked `"agentkube": true` in `.mcp.json`. The `api` scope lets a script call the agent actions on `/api/*` with `Authorization: Bearer <key>`; the `builder` scope is a server's key for the builder's routes (see runtime-api.md "Console sign-in"); a page never carries it: the embedded builder uses the public key and a signed-in person (above).

Routes: `GET /api/access` → `{ org, allowed_origins, keys, diagnostics }`; `PUT /api/org` `{ id, name }`; `PUT /api/access/origins` `{ allowed_origins }`; `POST /api/access/keys` `{ label, scopes, agents }` → 201 `{ key, … }`; `DELETE /api/access/keys/{key}`. `PUT /api/access/origins` also takes `enforce_origins: false`, the developer switch that skips the origin check (keys stay required; `access.enforce_origins` in runtime.yaml). `PUT /api/access/embed` `{ embed_builder: true|false }` turns embedding the builder on other sites on or off (`access.embed_builder`). All write runtime.yaml in place.
