# CLI

One command-line tool ships in this repository. Build it first with `npm ci && npm run build`.

**On this page**

- [agentkubeapp-gateway](#agentkubeapp-gateway)
- [Related](#related)

## agentkubeapp-gateway

The open gateway tools (`packages/gateway`).

```bash
npx agentkubeapp-gateway validate --folder <path>             # check the agents, skills and knowledge sources
npx agentkubeapp-gateway diagnose --folder <path> [--last 20] # the last turns from .agentkubeapp/runtime.log
npx agentkubeapp-gateway mcp --folder <path> [--port 3999]    # serve tools/*/TOOL.md over MCP
npx agentkubeapp-gateway mcp --demo --port 3998               # the Northwind demo tools
```

- `validate` prints each diagnostic, then `ok: N agents, ...` or the error count. Exit code `1` on errors.
- `diagnose` prints each turn with its model calls: time, agent, step, duration, outcome, tokens and errors. Use it
  when a chat hangs and no browser is at hand.
- `mcp` serves `/mcp` and `/api/health`. Once an `mcp`-scope key exists in `runtime.yaml`, it requires
  `Authorization: Bearer <key>`.

## Related

- [Agent file format](agent-file-format.md)
- [Install options](../start/install-options.md)
