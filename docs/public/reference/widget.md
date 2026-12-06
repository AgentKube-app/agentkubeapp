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

### Behaviour

- **Floating** (default): a 56 px launcher bubble fixed in the chosen corner. Clicking it opens a 360×520 panel (full screen under 480 px wide). The panel has a header (avatar, name, "Usually replies right away", close), the message list, a composer, and the powered-by line.
- **Inline**: the same panel rendered into the container, no launcher, no close button; the panel fills the container's height (`height: 100%`, at least 360 px).
- **Session**: on open (floating) or on mount (inline) the widget calls `POST <runtime>/api/sessions` with `{ agent, source }` once per page. The id is kept in `sessionStorage` under `agentkubeapp.widget.<runtime>.<agent>`, verified with `GET /api/sessions/{id}` on reload, and recreated when the runtime no longer knows it.
- **Messages**: `POST /api/sessions/{id}/messages` with `{ text }`, reading the `text/event-stream` reply. Events handled: `text` deltas appended live to one assistant bubble per `message_start`; `handoff` shows the line "A person will pick this up"; `human { name, text }` (inbox, Phase 2 item 3) shows the person's message with their name above it; `error` shows the message as a muted line. Other events are ignored. A typing indicator shows until the first delta.
- **Live**: while the panel is open (always, inline) the widget keeps `GET /api/sessions/{id}/events` open, with the same access as its other session calls (the session id, no key). Team replies from the Inbox (`human { name, text, team? }`) show in the human bubble with "Name · Team" above them; the automatic follow-ups (`message_start { auto }`, `text`, `follow_up`, `done`) and the agent resuming show as agent messages; `handback` shows "<name> is back in the conversation". It reconnects with backoff (1, 2, 5, 10, 30 s) and, on each reconnect or reopen, shows the team replies and follow-ups from the transcript that it missed. Messages already on screen are not repeated (by message id, and by text for replies and follow-ups). Closing the panel ends the subscription. A runtime without the route (404, 405, 501 or not an event stream) turns it off for the page: the widget then behaves as before.
- **Styles**: one injected `<style id="agentkube-widget-style">` using CSS variables on the `.afw` root: `--afw-accent`, `--afw-on-accent`, `--afw-bg`, `--afw-fg`, `--afw-muted`, `--afw-line`, `--afw-fill`, `--afw-radius`, `--afw-font`. Dark mode follows `prefers-color-scheme`. A host page may override any variable on `.afw`.
- `window.AgentKubeAppWidget` exposes `open()`, `close()`, `toggle()`, `send(text)` and `isOpen` for the host page.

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

The widget runs on the customer's site, so `/api/sessions` and `/api/sessions/*` answer any origin (`Access-Control-Allow-Origin: *`, methods GET, POST, OPTIONS, headers `content-type` and `accept`). No other route is opened: files, agents, builder and providers stay same-origin. There is no authentication on the session routes in Phase 2; anyone who can reach the runtime can start a conversation with any agent in the folder, which is the same as any public chat widget.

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

The element renders the app in the Shell's embedded mode (frame 1k): no sidebar, a 48 px header with the section tabs, the host owns everything outside. Theme tokens (`tokens.css`) are injected once, scoped to `agent-builder` instead of `:root`, with the page-level `html`/`body` rules removed, so a host may set any `--ab-*` variable on the element. Routing is in memory: the host page's `location` is never touched. The element is `display: block; height: 100%`; the host sizes it.

Known limits: one embedded builder per page shares one in-memory route (a second element follows the first's navigation); the builder's API calls go to `runtime`, which must allow the host's origin if it differs (not opened by default: in Phase 2 the embedded builder is for pages served by the runtime itself or behind the same proxy).

`GET /embed-preview.html?accent=…&agent=…&theme=…` is a page with one `<agent-builder runtime="/">`, used by Settings → Embed the builder for the live preview of the accent picker.

## Routes added (also in runtime-api.md)

- `GET /w.js`, `GET /builder.js` — the built scripts (404 with a hint when not built)
- `GET /chat/{agent}` — hosted page; `?preview=1` + params as above
- `GET /embed-preview.html`
- `GET /api/reachability` → `{ mode, publicUrl?, reachable, checkedAt?, error? }`
- `GET /api/stats` → `{ agents: { [name]: { sessions, lastSessionAt, sources } } }`
- `POST /api/sessions` accepts `source`

## Access: organization, domain restrictions, API keys

Without any setting, anyone who finds the snippet can open sessions. Under Settings › General the workspace sets its **organization** (`org: { id, name }` in runtime.yaml), its **domain restrictions** (`access.allowed_origins`, origins such as `https://northwind.health` and `https://*.northwind.health`) and generates **API keys** (`access.keys`, `ak_<org>_<random>`, with scopes `widget` | `mcp` | `api` | `builder` and an optional list of agents).

The snippet then carries `data-org` and `data-key` beside `data-agent`, and the widget sends `org` and `key` with `POST /api/sessions`. As soon as the workspace has any key or any allowed origin, sessions with `source: widget` or `chat` are refused (403) unless: the key exists and has the `widget` scope and allows the agent; the request's Origin (or Referer) matches an allowed origin; and `org`, when sent, is the workspace's. The runtime's own origins (the console, the hosted chat page) are exempt, so previews and `/chat/<agent>` keep working. The key is public by design: the domain check is what stops other sites, so a key alone is not enough.

Keys with the `mcp` scope protect the MCP servers: the business and demo MCP servers read the folder's runtime.yaml and, once such a key exists, require `Authorization: Bearer <key>` on `/mcp` (401 otherwise). The runtime sends that bearer automatically to servers marked `"agentkube": true` in `.mcp.json`. The `api` scope lets a script call the agent actions on `/api/*` with `Authorization: Bearer <key>`; the `builder` scope is the embedded builder's key, `<agent-builder key="…">` (see runtime-api.md "Console sign-in").

Routes: `GET /api/access` → `{ org, allowed_origins, keys, diagnostics }`; `PUT /api/org` `{ id, name }`; `PUT /api/access/origins` `{ allowed_origins }`; `POST /api/access/keys` `{ label, scopes, agents }` → 201 `{ key, … }`; `DELETE /api/access/keys/{key}`. `PUT /api/access/origins` also takes `enforce_origins: false`, the developer switch that skips the origin check (keys stay required; `access.enforce_origins` in runtime.yaml). All write runtime.yaml in place.
