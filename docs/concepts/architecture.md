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

```mermaid
flowchart LR
  subgraph Browser["Browser"]
    Console["Console<br/>(apps/harness)"]
    Widget["Site widget w.js<br/>and hosted chat page"]
  end

  subgraph Cloud["AgentKube.app cloud: the brain"]
    API["Platform API<br/>(openapi.yaml)"]
    Engine["Turn engine and<br/>agent building"]
    Accounts["Accounts, organizations,<br/>licences"]
    Router["Model router<br/>(caching per provider)"]
  end

  subgraph Yours["Your side: the hands and your data"]
    subgraph GW["Gateway: agentkubeapp/connector"]
      Link["Connector link<br/>(dials out, HTTPS)"]
      Sandbox["Sandbox per conversation<br/>(tools user, proxy)"]
      Tools["Your tools<br/>(TOOL.md, MCP)"]
    end
    Repo[("Repository<br/>agents/, skills/, tools/,<br/>.agentkubeapp/")]
    Vault[("Key vault or<br/>mounted secrets")]
    Systems["Your systems<br/>(APIs, databases)"]
  end

  Providers["Model providers<br/>(your keys)"]

  Console --> API
  Widget --> API
  API --> Engine
  Engine --> Router --> Providers
  Engine <-->|work and results| Link
  Link --> Sandbox --> Tools --> Systems
  GW --- Repo
  GW --- Vault
  Accounts -. signed licence and check-in .- GW
```

Open source in this repository: the console, the widget, the agent file format, the gateway and connector, the
model adapters, the basic engine and the API contract. Closed: the hosted turn engine and AgentKube.app's accounts
service.

## The cloud: the brain

- **Platform API**: sign-in, organizations, environments, licences, check-in. The contract is public:
  [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml).
- **Turn engine**: runs each conversation turn. It reads the agent's steps, calls the model, and asks the gateway to
  run tools.
- **Agent building**: you describe an agent in a conversation and AgentKubeApp writes the agent file.
- **Model router**: one `cache` switch, translated for each provider (Anthropic, OpenAI, Gemini, Bedrock,
  OpenAI-compatible).
- **Accounts and licences**: who belongs to which organization, and which runtimes are licensed.

## Your gateway: the hands

The gateway is the `agentkubeapp/connector` container. It runs on your machine, in your cloud or in your cluster.

- **Dials out, listens on nothing.** It opens an HTTPS link to AgentKube.app. No inbound port, no VPN.
- **Pairs once.** A one-time code from the console. Its identity stays in its `/data` volume.
- **Runs tools in a sandbox per conversation**, as a separate `tools` user, with network only through the gateway's
  proxy to the hosts a tool lists. See [`connector/sandbox.md`](../connector/sandbox.md).
- **Never runs as root.** User 1001 in the image, any user id in group 0 on OpenShift.

## What runs where

| | Hosted (Free, Developer) | Hosted with your gateway (Business) | Self-hosted (Enterprise) |
|---|---|---|---|
| Console and widget | AgentKube.app | AgentKube.app | your runtime image |
| Turn engine | AgentKube.app | AgentKube.app | your runtime image, under your licence |
| Tool runs | AgentKube.app | your gateway | your gateway |
| Agent files | hosted folder or your GitHub | your GitHub | your repository |
| Conversations and data | AgentKube.app, encrypted per organization | your environment | your environment |
| Model keys | stored for your workspace | can stay in your environment | your vault |
| Accounts and licence | AgentKube.app | AgentKube.app | AgentKube.app issues; offline licence for air-gapped |

## Where data and secrets stay

| What | Where | Secret? |
|---|---|---|
| Agents, skills, tools, knowledge sources, teams | your repository (`agents/`, `skills/`, `tools/`, ...) | no |
| Runtime id and public key, the signed licence, the signed roles policy and grants | `.agentkubeapp/` in your repository | no, signed or verified |
| Runtime private key, session secret | your key vault, or a mounted secret folder (`AGENTKUBEAPP_SECRETS_DIR`) | yes |
| Model keys and tool secrets | `.env` beside your files, or your vault | yes |
| Sessions, caches, indexes | the gateway's data volume | no; rebuildable |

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
4. The gateway runs the tool in the conversation's sandbox and sends the result back.
5. The engine streams the reply. A hand-off pauses the conversation for a person in the **Inbox**.

## Related

- [Container types](container-types.md)
- [Install options](../start/install-options.md)
- [Roles and access](roles-and-access.md)
