# Architecture

About 5 minutes to read. AgentKubeApp splits into two halves: the **cloud** at AgentKube.app (the "brain") and your
**gateway** (the "hands"). The brain decides what to do next. The hands do it, next to your data.

**On this page**

- [The picture](#the-picture)
- [The cloud: the brain](#the-cloud-the-brain)
- [Your gateway: the hands](#your-gateway-the-hands)
- [What runs where](#what-runs-where)
- [Where data and secrets stay](#where-data-and-secrets-stay)
- [Trust: signed policy, activation and check-in](#trust-signed-policy-activation-and-check-in)
- [One conversation turn](#one-conversation-turn)
- [Related](#related)

## The picture

![AgentKubeApp architecture: the browser calls the AgentKube.app cloud; your gateway opens one outbound HTTPS link to the cloud and runs tools next to your systems](../assets/architecture/architecture.svg)

In words:

- **Browser**: the console, the site widget (`w.js`) and the hosted chat page (`/chat/<agent>`) call the cloud over HTTPS.
- **AgentKube.app cloud**: accounts, the Platform API, the turn engine and the model router. The router calls the model
  providers with your keys.
- **Your gateway**: the tool runner, MCP servers, a sandbox per conversation, files, the secrets scan, web reading,
  packages, schedules and previews, with its state in the `/data` volume.
- **One connection**: the gateway dials out to the cloud over HTTPS. Work comes in and results go back on that link. No
  inbound port.
- **Your systems**: tools reach them from the gateway, only on the hosts a tool lists.
- **Your repository**: the cloud reads and commits the agent files (GitHub, or a folder when self-hosted).
- Without a gateway, HTTP tools run on AgentKube.app (command tools and local MCP servers need a gateway). Every hosted
  plan can pair one; a self-hosted enterprise runtime runs tools itself.

Open source in this repository: the agent file format (`packages/spec`), the gateway (`packages/connector`,
`packages/tools`, `containers/gateway`), the model adapters (`packages/providers`), the API contract (`packages/api`),
the CLI (`packages/cli`), the SDK (`packages/core`) and the licence check (`packages/licence-check`). Closed: the
console, the widget, the hosted turn engine, AgentKube.app's accounts service and the enterprise runtime image.

## The cloud: the brain

- **Platform API**: sign-in, organizations, environments, licences, check-in. The contract is public:
  [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml).
- **Turn engine**: runs each conversation turn. It reads the agent's steps, calls the model, and asks the gateway to
  run tools. Agents run on the Claude runtime (`claude`) by default when it is available: the engine has it, an
  Anthropic provider has a key, and the agent's model is a Claude model. Otherwise they run on the AgentKubeApp runtime
  (`agentkubeapp`). An agent file's `runtime:` or runtime.yaml's `agent_runtime:` picks one; turning the
  `engine.agentRuntime` flag off runs every agent on AgentKubeApp. See [Feature flags](feature-flags.md).
- **Agent building**: you describe an agent in a conversation and AgentKubeApp writes the agent file.
- **Model router**: calls the model through the provider adapters (Anthropic, OpenAI and OpenAI-compatible, Gemini,
  Bedrock), with prompt caching set up for each provider.
- **Accounts and licences**: who belongs to which organization, and which runtimes are licensed.

## Your gateway: the hands

The gateway is the `agentkubeapp/gateway` container. It runs on your machine, in your cloud or in your cluster.

- **Dials out, listens on nothing.** It opens an HTTPS link to AgentKube.app and long-polls it for work. No inbound
  port, no VPN. The one exception is opt-in: app previews on port 8800, see
  [Container types](container-types.md#ports-env-and-volumes).
- **Pairs once.** A one-time code from the console. Its identity stays in its `/data` volume.
- **Signs and checks.** It signs every request with its own key, and checks every piece of work against AgentKube.app's
  key before it runs anything.
- **Runs tools in a sandbox per conversation**, as a separate user, with network only through the gateway's proxy to the
  hosts a tool lists. See [`connector/sandbox.md`](../connector/sandbox.md).
- **Keeps files on your side.** What a conversation uploads or makes stays in `/data/sessions/`. AgentKube.app keeps only
  each file's details: name, type, size and checksum.
- **Never runs as root.** User 1001 in the image. See
  [OpenShift and arbitrary user ids](container-types.md#openshift-and-arbitrary-user-ids).

## What runs where

| | Hosted (any hosted plan) | Hosted with your gateway (any hosted plan) | Self-hosted (Enterprise) |
|---|---|---|---|
| Console and widget | AgentKube.app | AgentKube.app | your runtime image |
| Turn engine | AgentKube.app | AgentKube.app | your runtime image, under your licence |
| Tool runs | AgentKube.app (HTTP tools only) | your gateway | your runtime image |
| Agent files | hosted folder or your GitHub | your GitHub | your repository |
| Conversations | AgentKube.app, encrypted per organization | messages on AgentKube.app; files on your gateway | your environment |
| Model keys | stored for your workspace | can stay in your environment | your vault |
| Accounts and licence | AgentKube.app | AgentKube.app | AgentKube.app issues; offline licence for air-gapped |

## Where data and secrets stay

| What | Where | Secret? |
|---|---|---|
| Agents, skills, tools, knowledge sources, teams | your repository (`agents/`, `skills/`, `tools/`, ...) | no |
| Runtime id and public key, the signed licence, the signed roles policy and grants | `.agentkubeapp/` in your repository | no, signed or verified |
| Runtime private key, session secret | your key vault, or a mounted secret folder (`AGENTKUBEAPP_SECRETS_DIR`) | yes |
| Model keys and tool secrets (self-hosted) | `.env` beside your files, or your vault | yes |
| Tool secrets on your gateway | the gateway's environment, or `/data/.env` | yes |
| Conversation files, tool packages, previews | the gateway's `/data` volume | no |
| Runtime state (self-hosted): policy state, log, last good licence, cached engine | the runtime's own volume, `/var/lib/agentkubeapp` | no |

Because the identity lives in the repository and the vault, a reinstall or a wiped volume comes back as the **same**
runtime. See [Files and repository](files-and-repository.md) and [Keys and secrets](../guides/keys-and-secrets.md).

## Trust: signed policy, activation and check-in

- **Signed roles policy.** `roles.md` is signed by AgentKube.app (Ed25519) and checked every time it loads. An edit that
  is not signed is ignored, and the last good copy stays in force.
- **Activation.** A new self-hosted runtime is locked. An Owner activates it once: the runtime shows a one-time code,
  the Owner signs in to AgentKube.app and confirms the organization, the runtime id and the key fingerprint.
- **Signed check-in.** The runtime checks in with requests signed by its own key. AgentKube.app answers with signed
  replies bound to that runtime id and key: the current licence and its serial. Older licences are refused.
- **Air-gapped.** AgentKube.app issues an offline licence bound to the runtime id. See
  [Self-hosted and air-gapped](../guides/self-hosted.md).

## One conversation turn

1. A visitor writes in the widget, or a member in the console.
2. The engine loads the agent's steps and the conversation, and calls the model with your key.
3. The model asks for a tool. The engine sends the job to your gateway over its link.
4. The gateway checks the work against AgentKube.app's key, runs the tool in the conversation's sandbox and sends the
   result back on the same link.
5. The engine streams the reply. A hand-off pauses the conversation for a person in the **Inbox**.

## Related

- [Container types](container-types.md)
- [Install options](../start/install-options.md)
- [Roles and access](roles-and-access.md)
