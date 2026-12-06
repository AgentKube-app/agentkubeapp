# providers.yaml v0

```yaml
default: openrouter/meta-llama/llama-3.3-70b-instruct:free
providers:
  openrouter:
    protocol: openai-chat
    base_url: https://openrouter.ai/api/v1
    api_key: ${OPENROUTER_KEY}
    headers:
      HTTP-Referer: http://localhost:4000
      X-Title: AgentKubeApp
  azure:
    protocol: openai-chat
    base_url: https://acme.openai.azure.com/openai/v1
    auth: { type: header, name: api-key }
    api_key: ${AZURE_OPENAI_KEY}
```

`embedding: <provider>/<model>` names the model that embeds knowledge sources (docs/public/reference/agent-file.md "Knowledge"); without it the `default` provider's embedding model is used (`text-embedding-3-small` for `openai-chat`, `gemini-embedding-001` for `gemini`), or the provider's `embedding_model:` when set. A folder whose default provider cannot embed (Anthropic has no embeddings endpoint) must name an `embedding:` model on a provider that can.

```yaml
default: anthropic/claude-sonnet-4-5
embedding: openai/text-embedding-3-small
providers:
  openai:
    protocol: openai-chat
    base_url: https://api.openai.com/v1
    api_key: ${OPENAI_API_KEY}
    embedding_model: text-embedding-3-small   # optional; used when `embedding:` is absent and this is the default provider
```

`${VAR}` reads an environment variable at load time. The runtime also loads `.env` files (`<folder>/.env`, then the working directory's `.env`) into the environment at start, without overriding variables already set, so keys never need to be written into `providers.yaml`. `builder:` names the model AgentKubeApp's own agents use (the builder); it falls back to `default`. A model reference is `<provider>/<model id>`; `default` resolves to the `default` key. Implemented protocols: `openai-chat`, `gemini`, `anthropic-messages` and `bedrock-converse` (the adapters are in `@agentkubeapp/providers`). Capability flags (`tools`, `json_schema`, `streaming`) may be set per provider and default to true.

## Gemini

```yaml
providers:
  gemini:
    protocol: gemini
    base_url: https://generativelanguage.googleapis.com/v1beta
    api_key: ${GEMINI_API_KEY}
```

Model references look like `gemini/gemini-2.5-flash-lite`. Embeddings use `models/<model>:batchEmbedContents`, in batches of 32 texts. The adapter speaks the `generateContent` / `streamGenerateContent?alt=sse` protocol and sends the key as `x-goog-api-key` by default; set `auth: { type: bearer }` for Vertex-style OAuth tokens, or `auth: { type: header, name: ... }` to rename the header. `listModels` filters the `/models` listing to Gemini 2.5+ text models that support `generateContent`; if that call fails it falls back to `models:` from the config, or to `gemini-2.5-flash-lite`, `gemini-2.5-flash`, `gemini-2.5-pro`.

## Anthropic

```yaml
providers:
  anthropic:
    protocol: anthropic-messages
    base_url: https://api.anthropic.com      # optional; also works with Messages-compatible proxies
    api_key: ${ANTHROPIC_API_KEY}
```

Model references look like `anthropic/claude-sonnet-5-5`. The adapter speaks the Messages API: `POST {base_url}/v1/messages` with `x-api-key` and `anthropic-version: 2023-06-01` headers (set `auth: { type: bearer }` for OAuth-style tokens), `system` as the top-level field (system messages joined), tools as `{ name, description, input_schema }`, tool calls and results as `tool_use` / `tool_result` content blocks, `tool_choice` left to auto, `max_tokens` from the request (8192 when the engine does not set one). Streaming reads the SSE events `message_start`, `content_block_start`, `content_block_delta` (`text_delta`, and `input_json_delta` buffered per block index until `content_block_stop`), `message_delta` (stop reason and output usage). Usage maps `cache_read_input_tokens` to `cachedTokens`. There is no `response_format`: capabilities declare `json_schema: false` and a `json_schema` request becomes a trailing system instruction asking for raw JSON. Errors are mapped by the body's `error.type`: `overloaded_error` and `api_error` → overloaded, `rate_limit_error` → rate_limited (with `retry-after`), `authentication_error` / `permission_error` → auth, `not_found_error` → not_found, `invalid_request_error` → invalid_request, or context_too_long when the message mentions the prompt length or token limits. `listModels` reads `GET /v1/models`; if that fails it falls back to `models:` from the config, then to `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`. `countTokens` uses `POST /v1/messages/count_tokens` once a model has been used, else an estimate.

## Amazon Bedrock

```yaml
providers:
  bedrock:
    protocol: bedrock-converse
    region: us-east-1                        # the endpoint is https://bedrock-runtime.{region}.amazonaws.com
    # base_url: https://vpce-....amazonaws.com   # optional override (VPC endpoint)
    # aws: { access_key_id: ${AWS_ACCESS_KEY_ID}, secret_access_key: ${AWS_SECRET_ACCESS_KEY}, session_token: ${AWS_SESSION_TOKEN} }
    models: [anthropic.claude-sonnet-4-5-20250929-v1:0, amazon.nova-pro-v1:0]
```

Model references look like `bedrock/anthropic.claude-haiku-4-5-20251001-v1:0` (cross-region ids such as `us.anthropic....` work too). Credentials come from `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and the optional `AWS_SESSION_TOKEN` in the environment or `.env`, or from the `aws:` fields (usually `${...}` references); `region` falls back to `AWS_REGION` / `AWS_DEFAULT_REGION`, then `us-east-1`. No AWS SDK: requests are signed with **SigV4** in `packages/providers/src/auth/sigv4.ts` using `node:crypto` (canonical request with sorted lower-case headers and a double-encoded path, string to sign, the four-round signing key for service `bedrock`; `host`, `x-amz-date`, `x-amz-content-sha256` and, with a session token, `x-amz-security-token` are signed). The adapter calls `POST /model/{modelId}/converse` and `/converse-stream`. System messages become the top-level `system` list; tools become `toolConfig.tools[].toolSpec` with `inputSchema.json`; tool calls and results are `toolUse` / `toolResult` blocks; consecutive same-role turns are merged because Converse requires alternation. Base64 `data:` images become `image` blocks (remote image URLs are passed as text, since Converse takes bytes only). ConverseStream returns AWS event-stream binary frames (prelude: total length, headers length, prelude CRC; headers with `:event-type`, `:message-type`, `:exception-type`; JSON payload; message CRC). The decoder reassembles frames across chunks and skips the CRCs; events `messageStart`, `contentBlockStart` (toolUse), `contentBlockDelta` (text or toolUse input, buffered per `contentBlockIndex`), `contentBlockStop`, `messageStop` (`stopReason`) and `metadata` (`usage`) are mapped to the canonical stream; an `exception` frame becomes a ProviderError of the matching kind. Errors use the HTTP status and the `x-amzn-ErrorType` header: `ThrottlingException` → rate_limited, `ServiceUnavailableException` / `ModelNotReadyException` → overloaded, `AccessDeniedException` → auth, `ResourceNotFoundException` → not_found, `ValidationException` → invalid_request or context_too_long when the message says the input is too long. Capabilities come from the model id prefix: `anthropic.` tools + vision; `amazon.nova` tools (+ vision except micro); `meta.` tools (vision on the 3.2 11B/90B and Llama 4 ids); `mistral.` tools on the large models (vision on Pixtral); other families report no tool support. `listModels` returns `models:` from the config or a shipped default list (the listing API lives on the Bedrock control plane, which the runtime does not call).

## Shipped registry

`packages/providers/src/registry/*.yaml` ships one entry per well-known provider: `anthropic`, `openai`, `gemini`, `bedrock`, `openrouter`, `azure-openai`, `groq`, `together`, `ollama`. Each has `name`, `protocol`, `base_url`, `api_key_env` (the variable the snippet references), optional `auth`, `headers`, `capabilities`, `region`, `models`, and a `note` with setup hints. They are documentation and defaults, not configuration: `GET /api/providers/registry` returns them with a ready `yaml` snippet, and the Models page's **Add another provider** picker prefills `protocol` and `base_url` (or `region` for Bedrock) from them and drops the snippet into the providers.yaml editor for review and Save. `providers.yaml` itself keeps referencing providers by `protocol` and `base_url` as before.

## Add key on a provider card

**Add key** (or **Replace key**) on a card under Settings › Models and Providers takes a pasted key and sends it to `POST /api/providers/{id}/key` `{ key, registry?, base_url?, region? }`. The runtime writes it into `.env` under the variable the provider's `api_key: ${VAR}` references (else the registry entry's `api_key_env`, else `<ID>_API_KEY`), sets it in the process environment, reloads providers and re-checks the card. A provider that is not in `providers.yaml` yet is added from the shipped registry entry (`registry` names it; the picker under "Also available" takes a key too, so adding a provider and keying it is one step). The key never enters `providers.yaml` and is never shown again. Bedrock cards point at the AWS variables instead.

## Sign-in flows

`GET /api/providers/signin` → `{ flows: [{ id, label, preview? }] }`: `openrouter` always; `openai` ("Sign in with ChatGPT", preview) when `AGENTKUBEAPP_OPENAI_SIGNIN=1` and `OPENAI_OAUTH_CLIENT_ID` are set on the runtime. The card shows the flow's button; `POST /api/providers/{id}/connect/start` → `{ url, state }` and `GET /api/providers/{id}/callback` complete it. The OpenAI flow is OAuth 2.0 authorization code with PKCE against `auth.openai.com`; the access token (and refresh token) go to `.env` as `OPENAI_ACCESS_TOKEN` / `OPENAI_REFRESH_TOKEN` and the `openai` provider references the former. It needs AgentKubeApp's acceptance into OpenAI's partner program for a client id; until then the flag stays off and API keys are the path.

## Connect OpenRouter (OAuth PKCE)

The Models page's **Connect OpenRouter** button gets a key without copying one by hand. `POST /api/providers/openrouter/connect/start` creates a PKCE verifier (kept in memory for ten minutes under a random `state`) and returns `https://openrouter.ai/auth?callback_url=<origin>/api/providers/openrouter/callback?state=…&code_challenge=<S256>&code_challenge_method=S256&state=…`; the UI opens it in a popup (same window when popups are blocked). OpenRouter redirects to the callback with `code`; the runtime exchanges it at `https://openrouter.ai/api/v1/auth/keys` with `{ code, code_verifier, code_challenge_method: 'S256' }`, writes `OPENROUTER_KEY=<key>` into the first existing `.env` among the usual candidates (`<folder>/.env`, then the working directory and its parents) or creates `<folder>/.env`, sets it in the process environment, adds or updates the `openrouter` provider in `providers.yaml` with `api_key: ${OPENROUTER_KEY}` (the yaml package preserves everything else, comments included; a missing `default` is set to `openrouter/openai/gpt-4o-mini`), reloads providers and redirects to `/#/settings/models?connected=openrouter` (`&error=…` on failure). The key never reaches the browser. The callback origin comes from `AGENTKUBEAPP_PUBLIC_URL` when set, else from `Host` / `X-Forwarded-Host` and `X-Forwarded-Proto`.
## `search:` for web search

```yaml
search:
  provider: brave            # brave | serpapi
  api_key: ${BRAVE_SEARCH_KEY}
```

Used only by AgentKubeApp's own agent-building service; customer agents never see this block. `provider` must be `brave` or `serpapi` and `api_key` is required (an error in the file otherwise).

## `email:` for handoff packets

```yaml
email:
  host: smtp.northwind.health
  port: 587                      # 587 uses STARTTLS; 465 connects with TLS; other ports upgrade when the server advertises STARTTLS
  user: ${SMTP_USER}
  password: ${SMTP_PASSWORD}
  from: AgentKubeApp <handoff@northwind.health>
```

Used only when a handoff goes to a team whose `channels` include `email` (docs/public/reference/agent-file.md "teams.yaml and handoff"). The runtime speaks SMTP itself over `node:net` / `node:tls`: EHLO, STARTTLS, AUTH LOGIN (or PLAIN when LOGIN is not offered), MAIL FROM, RCPT TO, DATA, QUIT. No mail service and no dependency; the packet goes to the customer's own mail server as plain text with the summary, the facts, where the agent stopped, the transcript, and a link to the Inbox item. `host`, `from` are required; `port` defaults to 587; `user` and `password` are optional (no AUTH without them). Without an `email:` block, handoffs to email teams are still queued in the Inbox and the item records `emailed: false` with a notice; a failed send records the error the same way and never blocks the handoff.

## Forced tool calls and the customer reply

`CompletionRequest.toolChoice` forces a tool: `{ name }` (that tool), `'required'` (any), `'auto'`. Wire forms: Gemini `toolConfig.functionCallingConfig { mode: ANY, allowedFunctionNames }`, OpenAI `tool_choice { type: function, function: { name } }` or `'required'`, Anthropic `tool_choice { type: tool, name }` or `{ type: any }`, Bedrock `toolConfig.toolChoice { tool: { name } }` or `{ any: {} }`.

Customer turns use it: the engine sends the reply schema as the parameters of one tool named `reply` and forces it (`TurnDeps.replyVia: 'tool'`, set by the server). Measured on Gemini 3.8 Flash with the Northwind billing step: the JSON response format leaked the model's reasoning into string values and dropped keys (1 good reply in 4); the forced tool call filled every field (4 in 4). A provider whose adapter refuses tools (`capabilities.tools: false`) is remembered and gets the JSON response format from then on. Tests keep the JSON path by default.

After the reply, when the step still lacks a declared fact, the engine makes one narrow extraction call (`TurnDeps.extractMissing`, also set by the server): a tool named `capture` whose parameters are only the missing keys, with the customer's last message and the known facts, temperature 0. "Marcus, 24020 is the invoice", "it's marcus lee here, bill number INV-24020", "24020" and "I don't have the number, my name is Dana Whitfield" all capture what they contain and ask for the rest.
