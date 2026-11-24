# Tool files and the business MCP server

A tool is one folder under `tools/` in the agent folder with a `TOOL.md`: what the tool is (frontmatter) and how it runs (body). The business MCP server (`agentkube mcp`) serves every tool file as an MCP tool. Agents list the tools they may use in frontmatter `tools:` and run one from a step with `do <name>(args)`. The console lists, creates, edits and tests them under Actions. Secrets never live in the file: `${VAR}` is read from the environment at run time.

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

### command

```markdown
kind: command
---

```sh
node scripts/lookup.js
```
```

Runs in the agent folder with the arguments as JSON on stdin; stdout is the result (parsed as JSON when it is JSON). Non-zero exit is an error.

## The server

`agentkube mcp --folder <path> [--port 3999] [--tools <dir>]` serves `/mcp` (streamable HTTP, stateless) and `GET /api/health` → `{ ok, role: 'mcp', mode: 'business', tools, toolsDir }`. In business mode the tools directory is re-read every two seconds, so a tool created in the console is served without a restart. In the image: `AGENTKUBEAPP_ROLE=mcp`.

`agentkube mcp --demo` (or `AGENTKUBEAPP_MCP=demo`) serves the shipped Northwind tools (`packages/gateway/demo/tools`) against `DEMO_DATABASE_URL`, seeding `demo_patients`, `demo_invoices` and `demo_appointments` on first start; without a database an in-memory copy answers the same four tools.

## Console

The Build chat can propose tool files; Create writes the same `TOOL.md` the editor below does, and the business MCP serves it on its next re-read.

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
| Demo MCP | demo tools | shipped in the image | demo-mcp |
