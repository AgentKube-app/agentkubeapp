# Tool files and the business MCP server

A tool is one folder under `tools/` in the agent folder with a `TOOL.md`: what the tool is (frontmatter) and how it runs (body). The business MCP server serves every tool file as an MCP tool. The file format and the runner (sql, http, command) are `@agentkubeapp/tools`. Agents list the tools they may use in frontmatter `tools:` and run one from a step with `do <name>(args)`. The console lists, creates, edits and tests them under Actions. Secrets never live in the file: `${VAR}` is read from the environment at run time.

## TOOL.md

```markdown
---
name: crm-lookup
description: Find a contact in the CRM by email
kind: http
args:
  email: { type: string, description: The contact's email }
  limit: { type: number, description: Max rows, required: false }
http:
  method: GET
  url: https://crm.example.com/contacts?email={email}&limit={limit}
  headers:
    Authorization: Bearer ${CRM_TOKEN}
  pick: data.contacts[0]
---

Use when the caller gives an email address. Returns the first matching contact.
```

- `name`: lowercase letters, digits, dashes; defaults to the folder name. `description`: one line, shown to the model.
- `args`: a mapping of argument name → `{ type: string | number | boolean, description, required }` (required defaults to true). Becomes the MCP input schema.
- `kind`: `sql`, `http` or `command`.
- Text after the implementation is notes for the model (when to use it, what it returns), appended to the description.

### sql

```markdown
kind: sql
connection: DATA_DATABASE_URL    # the environment variable holding the connection string (default DATA_DATABASE_URL)
---

```sql
select id, name from customers where email = :email
```
```

`:name` placeholders bind the arguments (a name used twice binds once). The rows come back as the result.

### http

`http: { method, url, headers?, body?, pick? }` in the frontmatter (or a fenced yaml block). `{arg}` and `${VAR}` are substituted in url, headers and body; a non-GET body defaults to `content-type: application/json`; `pick` walks the parsed response (`data.contacts[0].id`). Non-2xx responses are errors.

#### Send a conversation file (`body_file`)

An http tool can send one of the conversation's files to your API as the request body. The file goes from your gateway
straight to your API and never passes through AgentKube.app.

```yaml
kind: http
args:
  file: { type: string, description: The conversation file to send, e.g. quote.pdf }
  case: { type: string, description: The case id }
http:
  method: POST
  url: https://portal.example.com/api/cases/{case}/documents
  headers: { authorization: "Bearer ${PORTAL_TOKEN}" }
  body_file: { file: "{file}", as: multipart, field: document, fields: { case: "{case}" } }
```

- `body_file: "{file}"` sends the file's bytes raw, with the file's type as `content-type` (unless the tool sets one).
- `as: multipart` sends `multipart/form-data`:
  - the file goes in `field` (default `file`), under its own name;
  - `fields` are text parts, with `{arg}` and `${VAR}` substituted.
- The file must be one of the conversation's own files, as Files lists it (uploaded by the person or made by a tool).
  Any other name is refused: another conversation's file, a path, or a file the conversation doesn't list.
- The file can be at most 10 MB (the conversation file limit).
- `body_file` and `body` can't be used together, and the method can't be `GET`.
- A `body_file` tool runs only in a conversation, on your gateway, because that's where the conversation's files are.
  Paired gateways run it there automatically. Outside a conversation (`aka tools test`, the business MCP) it is refused.

To have your API fetch files instead of receiving them, subscribe to the `file.ready` [webhook](../../guides/webhooks.md)
and read `GET /api/sessions/{id}/files/{name}`.

### command

```markdown
kind: command
---

```sh
node scripts/lookup.js
```
```

Runs in the agent folder with the arguments as JSON on stdin; stdout is the result (parsed as JSON when it is JSON). Non-zero exit is an error.

## Where tools run

A tool runs on AgentKubeApp or on your gateway (`agentkubeapp/gateway`), next to your data. `aka tools runs-on` lists where each tool your gateway serves runs, and `aka tools runs-on <tool> agentkubeapp|my-server` moves one (Settings › MCP, **Runs on**).

## The server

The business MCP server serves `/mcp` (streamable HTTP, stateless) on port 3999 by default, and `GET /api/health` → `{ ok, role: 'mcp', mode: 'business', data, tools, toolsDir, auth }`. In business mode the tools directory is re-read every two seconds, so a tool created in the console is served without a restart. Once the folder has an API key with the `mcp` scope, `/mcp` needs `Authorization: Bearer <key>` (`widget.md`, "Access").

The demo MCP server serves the shipped Northwind tools (`packages/tools/demo/tools`: `find-patient`, `lookup-invoice`, `list-appointments`, `book-appointment`, `apply-refund`) against `DEMO_DATABASE_URL`, seeding `demo_patients`, `demo_invoices` and `demo_appointments` on first start; without a database an in-memory copy of the same data answers instead.

## Console

The Build chat can propose tool files; Create writes the same `TOOL.md` the editor below does, and the business MCP serves it on its next re-read. From the terminal: `aka tools`, `aka tools save <name> …` and `aka tools test <tool>`.

- `GET /api/tools` → `{ tools: [{ name, path, tool, schema, usedBy, diagnostics }], dir }`.
- `POST /api/tools` with a ToolFile body writes `tools/<name>/TOOL.md` (201 new, 200 edited; 422 with diagnostics when it does not parse) and refreshes the runtime's tool index a moment later.
- `POST /api/tools/{name}/test` `{ args }` runs the tool in the runtime process with the runtime's environment → `{ ok, result | error, ms }`. Production calls go through the business MCP.

## Layers

| Layer | Owner | Storage | Container |
| --- | --- | --- | --- |
| Agent folder (agents, skills, tools, knowledge, teams, providers) | customer | files, their git | mounted at /data |
| Runtime state (sessions, inbox, knowledge index, stats) | runtime | `.agentkubeapp/` or Postgres `DATABASE_URL` | runtime (+ db) |
| Memory | runtime | `agents/<name>/memory` files or Postgres `MEMORY_DATABASE_URL` | runtime (+ db, database agentkube_memory) |
| Business MCP | customer's tools | `tools/` | mcp |
| Demo data | demo | Postgres `DEMO_DATABASE_URL` | demo-db |
| Demo MCP | demo tools | shipped with AgentKubeApp | demo-mcp |
