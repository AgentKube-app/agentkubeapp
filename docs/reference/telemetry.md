# Feature telemetry

AgentKube.app counts which features each organization uses, and from where: the console, the `aka` command line, the
SDK or the site widget (on a website or the hosted chat page; the embedded builder's calls count too). The counts tell us what people use, what grows and what nobody uses, so we work on what
matters. This page lists exactly what is counted, what is never sent, and how it is turned off.

**On this page**

- [How it works](#how-it-works)
- [What is counted](#what-is-counted)
- [What is never sent](#what-is-never-sent)
- [Console screens and local commands](#console-screens-and-local-commands)
- [Self-hosted runtimes](#self-hosted-runtimes)
- [Turning it off](#turning-it-off)

## How it works

Every call a client makes carries one header that names the client and its version:

```
x-agentkubeapp-client: cli/0.3.0
```

The surfaces are `console`, `cli`, `sdk`, `widget`, `desktop` and `mobile`. A call with no header, or one the server
does not recognise, is counted as `unknown`.

The server matches each call to its route. The route is the feature: `GET /api/agents` is `agents.list`, whatever agent
or folder the call is about. A new feature is counted from the day its route exists. Nothing in a screen or a command
records anything itself.

## What is counted

One counter per day, per organization, feature, surface, client version, outcome and speed:

| Field | Example | Notes |
|---|---|---|
| Day | `2026-12-14` | UTC |
| Organization | your organization | |
| Feature | `agents.list`, `screen:settings.models`, `cmd:help` | the route's name, or a listed screen or command |
| Area | `agents` | one of: agents, chat, gateway, deploy, audit, groups, environments, knowledge, skills, tools, settings |
| Surface | `cli` | from the header above |
| Client version | `0.3.0` | from the header above |
| Outcome | `ok`, `refused` or `error` | `ok` for 2xx and 3xx answers; `refused` for 401, 403 and 429; `error` for anything else, or no answer |
| Speed | `fast` or `slow` | `slow` from 2 seconds to the first byte of the answer |
| Calls | `17` | how many times |
| People | `3` | how many different people, never who |

A person is counted as a short one-way hash of their email or key id, salted per organization. The hash can't be turned
back into an email, and the same person has a different hash in another organization.

## What is never sent

- Request and answer bodies.
- Prompts, messages and transcripts.
- File names and file contents.
- Agent names, unless your organization turned on `telemetry.share_agent_names` (see
  [Configuration](configuration.md); off by default).
- Emails or other personal data.
- Keys, tokens and secrets.
- Values in a URL's path, and query strings: the route template is counted, never the URL.
- IP addresses.

## Console screens and local commands

Some things never call the server: opening a console screen, or running a command such as `aka help` that works
offline. These are sent as events to `POST /api/telemetry`, and only from a fixed list:

- **Console screens**: one event when you open a screen, named by its page and tab only, for example
  `screen:settings.models` or `screen:agent.steps`. The agent, file, item or test you open is never part of it.
- **Local commands**: `cmd:help`, `cmd:version`, `cmd:completion`, `cmd:config`, `cmd:sso.steps`,
  `cmd:connect.models`, `cmd:connect.channel` (one name for every channel: which channel is never sent),
  `cmd:gateway.stop` and `cmd:gateway.logs`. A command that calls the server is counted by its route instead.

Events are sent in small batches about every 30 seconds, and when you close or hide the console page or the command
ends. When you are offline they are dropped: they are never retried or written to disk. The server ignores any id that
is not on the list.

## Self-hosted runtimes

A self-hosted runtime keeps its counters and sends the last complete days with its daily licence heartbeat (the
`features` block). Nothing is sent for the current day until it is over. Sending the same days again replaces what was
sent before, so a missed or repeated heartbeat never double counts.

## Turning it off

Feature telemetry is on by default for every organization and every surface.

AgentKube.app staff can turn it off for one organization. Ask your AgentKube.app contact or support. A staff Owner or
Admin switches **Feature telemetry** off on your organization's page; the change is recorded in our audit log.

When it is off:

- Hosted: the server stops counting your organization's calls.
- Self-hosted: the runtime learns it at its next licence check-in, stops counting, and its heartbeat carries no
  `features` block.
- Console screens and local commands may still send events; the server answers and keeps nothing.

The setting can't be changed from the console, the `aka` command line or the SDK.
