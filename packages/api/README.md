# @agentkubeapp/api

AgentKubeApp: make any application agentic.

`@agentkubeapp/api` is AgentKubeApp's public API contract: `openapi.yaml`, the OpenAPI 3.1 description of the `/v1`
Platform API (sign-in, organizations, environments, licences, runtimes), and the list of operations that agent steps,
channels and the builder share. Load the contract into any OpenAPI tool to generate a client.

## Install

```bash
npm install @agentkubeapp/api
```

Needs Node.js 20 or later. It is an ES module (`import`, not `require`).

## Usage

```ts
import { readFileSync } from 'node:fs';
import { OPENAPI_PATH, STEP_OPERATIONS } from '@agentkubeapp/api';

// The contract itself, as YAML.
const contract = readFileSync(OPENAPI_PATH, 'utf8');

// The operations agent steps, channels and the builder share.
for (const op of STEP_OPERATIONS) console.log(op.id, op.line);
```

The file is also exported as `@agentkubeapp/api/openapi.yaml`, so tools can find it with
`import.meta.resolve('@agentkubeapp/api/openapi.yaml')`.

## Documentation

- [Platform API reference](https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/reference/platform-api.md)
- [API overview](https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/reference/api.md)
- [All documentation](https://github.com/AgentKube-app/agentkubeapp/tree/main/docs)

## Licence

Apache-2.0. See [LICENSE](https://github.com/AgentKube-app/agentkubeapp/blob/main/LICENSE).
