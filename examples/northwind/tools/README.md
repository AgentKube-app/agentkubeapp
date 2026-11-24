# Tools

Your own tools live here, one folder each with a `TOOL.md`: the name, description and arguments in the frontmatter, the implementation in the body (a SQL query, an HTTP request, or a command). The business MCP server (`agentkube mcp`, the `mcp` service in the compose) serves every tool in this folder; the console lists and edits them under Actions, with a Test button. Secrets stay in `.env` and are referenced as `${VAR}`.

The Northwind demo tools (find-patient, lookup-invoice, list-appointments, book-appointment) are not here: they ship with the runtime image and run in the demo MCP service against the demo database. See docs/public/reference/tools.md.
