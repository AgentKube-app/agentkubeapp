# CLI

Two command-line tools ship in this repository. Build them first with `npm ci && npm run build`.

**On this page**

- [agentkubeapp-run](#agentkubeapp-run)
- [agentkubeapp-gateway](#agentkubeapp-gateway)
- [From code](#from-code)
- [Related](#related)

## agentkubeapp-run

Runs one agent from its file with the basic open engine, and prints the reply.

```bash
npx agentkubeapp-run --folder <path> --agent <name> "<message>"
echo "Hello" | npx agentkubeapp-run --folder examples/northwind --agent intake-desk
```

| Option | Meaning |
|---|---|
| `--folder <path>` | The agent folder. Default: the current folder |
| `--agent <name>` | The agent, `agents/<name>.md`. Required |
| `--json` | Print `{ text, approval, events }` as JSON |

The message comes after the options, or on standard input. When the agent asks for approval, it prints
`waiting for approval: ...`. Exit code `1` when an error event occurred, `2` for a usage error.

The folder's `providers.yaml` names the model and the variable that holds its key. Put keys in `.env` in the folder.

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

## From code

```ts
import { runAgent } from '@agentkubeapp/run';
const r = await runAgent({ folder: 'examples/northwind', agent: 'intake-desk', message: 'Hello' });
console.log(r.text);
```

Any engine that implements `@agentkubeapp/engine-api` can run the same files.

## Related

- [Agent file format](agent-file-format.md)
- [Install options](../start/install-options.md)
