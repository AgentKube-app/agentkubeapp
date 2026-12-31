# Keys and secrets

About 3 minutes to read. Three kinds of secrets, and where each one stays.

**On this page**

- [Model keys](#model-keys)
- [Tool secrets](#tool-secrets)
- [Runtime secrets (self-hosted)](#runtime-secrets-self-hosted)
- [API keys for the widget and MCP](#api-keys-for-the-widget-and-mcp)
- [Rules](#rules)
- [Related](#related)

## Model keys

You bring your own model keys.

1. Open **Settings** › **Models and providers**.
2. On a provider's card, select **Add key** (or **Replace key**) and paste the key.

On a runtime with an agent folder, the key is written to `.env` beside your files and `providers.yaml` refers to it as
`${VAR}`:

```yaml
# providers.yaml
default: gemini/gemini-3.8-flash
providers:
  gemini:
    protocol: gemini
    base_url: https://generativelanguage.googleapis.com/v1beta
    api_key: ${GEMINI_API_KEY}
```

See [`public/reference/providers.md`](../public/reference/providers.md) for every provider.

## Tool secrets

Tool files name the secrets they need as `${VAR}`. The values stay on your gateway. It reads them at run time from its
container's environment (`-e VAR=...`) first, then from `/data/.env` in its volume (read on every use, so an edit needs
no restart). A key vault is not read yet.

**Settings** › **Secrets & Credentials** lists every `${VAR}` your agents, tools, MCP servers and channels use, and
whether your gateway has a value for it. It never shows a value. `aka gateway secrets` prints the same list.

**Add value** saves a value from that page. It is locked in your browser with a key only your gateway can open, passed on
locked, and written by the gateway to its `/data/.env`. AgentKube.app never sees or stores it. **Change value** replaces it.
From a terminal, the value is typed hidden, or piped:

```bash
aka gateway secrets set STRIPE_API_KEY
```

- Only names your files use can be saved, by an **Owner** or **Admin**. The audit log records the name, the gateway, the
  person and the time, never the value.
- The gateway must be online, on version 0.5.0 or later. Until then, set the value by hand in `/data/.env`.
- A value given to the container with `-e` wins over the saved one. The page says so.
- This protects the value while it is stored and passed on. It does not protect it from someone who controls the page
  itself: if you need that, set the value by hand on the gateway.
- Names that change how the gateway or its tools run can't be saved here (`LD_PRELOAD`, `BASH_ENV`, `SSL_CERT_FILE`,
  `GIT_SSH_COMMAND` and others like them). A line you write by hand in `/data/.env` still works.
- An AI app is never given a value. It gets the missing names and a link to this page.

### Keys of MCP servers

`.mcp.json` is kept in your repository, so it holds a key's name and your gateway holds the value. When you add a server,
give its name and address. If it refuses without a key and offers no sign-in, its row says **Key needed**: press **Add key**,
say which header the key goes in (`Authorization: Bearer`, or `x-api-key`) when the server doesn't, and add the value in the box
that opens. The file gets `${MY_CRM_KEY}`. If you know the header already, press **Add a header (optional)** in the form and leave
**This is a secret** ticked. Untick it for a header that is not a secret
(`X-Region: eu`): it is written as you typed it. From a terminal:

```bash
aka mcp add my-crm --url https://mcp.example.com/mcp --header "Authorization: Bearer"
aka gateway secrets set MY_CRM_KEY
aka mcp add maps --url https://maps.example.com/mcp --header "X-Region: eu" --not-secret
```

- A header's value is at most 8,192 characters. A key of a well-known format is refused in a plain header, in the web
  address and in `.mcp.json`.
- The key can only be sent to the address the server has when you save the value. The box shows it: "Can only be sent to
  https://mcp.example.com". Your gateway and AgentKube.app both keep that address, and a new value does not change it.
- When the server's address in `.mcp.json` changes, the key is not sent there. An Owner or Admin sees the old and the new
  address in **Secrets & Credentials** and presses **Confirm address**, or runs
  `aka gateway secrets set MY_CRM_KEY --confirm-address`. It then holds for all your gateways. An API key or an AI app can't
  confirm it.
- A value you set by hand (`-e` or `/data/.env`) has no address yet, so confirm its first address the same way.
- Servers at different addresses can't share one key name. Give each its own.
- The key is taken out of a server's answers before they leave your gateway. A value shorter than 8 characters is not.
- A server whose key is still written in `.mcp.json` keeps working. Its row in **Settings** › **MCP** says how to move it.

### Signing in to an MCP server's company

Some MCP servers let you sign in instead of giving a key. AgentKube.app finds that out itself when the server is added or
connected, and only then shows **Sign in** on its row in **Settings** › **MCP**, and in a chat when a tool needs it. A public
server shows nothing more.

- An **Owner** or **Admin** signs in, on the company's own page. The sign-in is for the whole organization: every agent uses
  it.
- Your gateway makes the sign-in's one-time secret, keeps the sign-in in its private file on `/data`, renews it, and adds it
  only to calls to that server's address. AgentKube.app never sees it. It keeps who signed in, when, and on which gateway.
- Only reading is asked for, as far as the company's published permissions say which those are.
- **Sign out** deletes it on the gateway and cancels it at the company, if the company offers that. A changed address in
  `.mcp.json` ends it too.
- A website visitor's chat never uses it.
- The gateway must be online, on version 0.5.0 or later. The audit log records every sign-in and sign-out.

```bash
aka mcp sign-in producthunt
aka mcp sign-out producthunt
```

What tool code can read:

- An **HTTP tool** never runs code of yours: the gateway puts the `${VAR}` values into the request itself.
- A **command tool** runs with the gateway's whole environment: every variable of the gateway's container and every
  value in `/data/.env`, not only the `${VAR}` names it uses. Any command tool on a gateway can read every secret kept
  on that gateway.
- In the sandbox, tool code runs as a separate user, so it can't open the `/data/.env` file or the gateway's identity
  files directly (see [the sandbox](../connector/sandbox.md)). In the opt-in same-user mode it runs as the gateway's
  own user and can read those files too.

So keep on a gateway only the secrets its tools may see. Tools that must not see each other's secrets belong on separate
gateways.

## Runtime secrets (self-hosted)

A self-hosted runtime (Enterprise; the runtime image is not publicly available) has two secrets of its own:

| Secret | Environment variable | File in `AGENTKUBEAPP_SECRETS_DIR` |
|---|---|---|
| The runtime's private key | `AGENTKUBEAPP_RUNTIME_PRIVATE_KEY` | `runtime-private-key` |
| The console session secret | `AGENTKUBEAPP_SESSION_SECRET` | `session-secret` |

The runtime reads them from the container's environment (set by you or your vault's secret driver), then from a mounted
folder named by `AGENTKUBEAPP_SECRETS_DIR`. The folder must be outside the agent folder and outside the data volume:
the runtime refuses to start otherwise. On a first local install, a writable folder there receives a new key.

A `.env` in the agent folder never sets these. Keep them in Azure Key Vault, AWS Secrets Manager, Google Secret Manager
or your own secret store.

## API keys for the widget and MCP

**Settings** › **API keys** creates keys with a scope:

- `widget`: the snippet carries it with `data-key`. It is public by design; **Domain restrictions** is what stops other
  sites.
- `mcp`: protects your business MCP server (`Authorization: Bearer <key>`).
- `api`: for scripts and backends calling the AgentKubeApp API, hosted at AgentKube.app or on a self-hosted runtime
  (`Authorization: Bearer <key>`, or the SDK's `token`). Hosted or self-hosted, a key may only run and chat with agents,
  read conversations, answer approvals and list or read agents; the builder, settings, files, keys, members, roles,
  policy and providers need a person signed in (the embedded builder: a `builder` key). Revoking a key stops it on its
  next call. See [SDK](../reference/sdk.md#sign-in).
- `builder`: the embedded builder's key, `<agent-builder key="…">` (`aka keys create --label embed --scope builder`). It
  reaches only the builder chat, what the element reads to show itself (agents, the folder, the runtime's state) and the
  builder's own Create and Apply of the files it proposed; members, policy, keys, the licence, settings and the agent
  actions answer 403. An `api` key never reaches the builder. A builder key limited to some agents is refused the
  builder, which works across agents. The key sits in your page, so put the builder only where the people you mean to
  build agents can open it.

- `full`: full access, everything an Owner can do through `/api/*` (settings, members, roles, policy, running and
  changing agents) **except managing API keys**: creating or revoking keys, domain restrictions and the keys list answer
  403, so a leaked key cannot make new ones. Only an Owner can make one, alone and for every agent, and it always
  expires: `aka keys create --label ops --scope full --expires 30` (90 days unless `--expires`, at most 365). An expired
  key answers 401; revoking it stops it on its next call. Every call is logged with the key's id and label. Before it is
  made you are asked:

  > Full access: this key can do almost everything an Owner can — change settings, members, roles and policy, run and
  > change agents — except manage API keys. Treat it like an Owner's password; it expires on &lt;date&gt;.

**All scopes** is a convenience, not a new power: `aka keys create --scope all` asks for `widget`, `mcp`, `api` and
`builder` (never `full`), made as two keys (the public widget key and one secret key). Before it is made you are asked:

> This key can open chats from websites, call your MCP servers, run your agents and change them with the builder. Keep
> it secret; prefer one scope per use.

`--yes` answers both questions for scripts.

An `mcp`, `api`, `builder` or `full` key is shown once, when it is made. A `widget` key stays visible, because **Go live** puts it in the
snippet. As soon as any key exists, the widget needs a `widget` key (see [Go live](go-live.md)). The MCP server and the
API ask for a key once a key with their scope exists.

## Rules

- Never commit `.env`, `*.key` or `*.pem`. This repository's `.gitignore` already ignores them.
- The private key and the session secret never live in the repository or the data volume.
- AgentKubeApp shows costs from your keys and never displays a stored model key or secret key again.

## Related

- [Self-hosted and air-gapped](self-hosted.md)
- [Files and repository](../concepts/files-and-repository.md)
