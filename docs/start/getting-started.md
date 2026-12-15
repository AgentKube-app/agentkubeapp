# Getting started

## Two ways to start

### From your terminal: the `aka` CLI

**[CLI quick start](cli-quickstart.md)** · Install in one line:

```bash
curl -fsSL https://agentkube.app/install.sh | sh
```

Then type `aka`. Sign up, build an agent from a conversation, and chat with it, all in the terminal.

![The aka 0.3.0 home after /whoami, /gateway status and /audit 4, with the / menu open](../assets/cli/slash-commands.png)

### In your browser: the console

**[Quick setup in the console](#quick-setup)** · Sign up at [agentkube.app](https://agentkube.app), describe your agent
in the Build chat, then try it.

![The console: an agent's Build tab, where you describe a change, with the agent file beside it](../assets/screenshots/build.png)

The rest of this page walks through the console. For the terminal, follow the
[CLI quick start](cli-quickstart.md).

---

It takes about 10 minutes to sign up, build your first agent, try it and put it on a web page. You need no
infrastructure for this: AgentKube.app hosts it. Running your own gateway, to keep tools and data on your machine, is
an optional step at the end.

**On this page**

- [What you need](#what-you-need)
- [Quick setup](#quick-setup)
  1. [Create a free or developer account](#1-create-a-free-or-developer-account)
  2. [Name your workspace](#2-name-your-workspace)
  3. [Add a model key](#3-add-a-model-key)
  4. [Build your first agent](#4-build-your-first-agent)
  5. [Try it](#5-try-it)
  6. [Go live](#6-go-live)
  7. [Optional: connect your gateway](#7-optional-connect-your-gateway)
  8. [Self-hosted: activate your runtime](#8-self-hosted-activate-your-runtime)
- [If setup does not work](#if-setup-does-not-work)
- [What to do next](#what-to-do-next)
- [Related](#related)

## What you need

- A browser and an email address.
- An API key from a model provider (Anthropic, OpenAI, Google, or any OpenAI-compatible provider). You bring your own
  model keys.
- Optional, for your own gateway: Docker or Podman on a Linux, macOS or Windows machine.

## Quick setup

### 1. Create a free or developer account

1. Go to [agentkube.app/signup](https://agentkube.app/signup).
2. Pick **Free** and select **Start free**. No card is needed.
   Building agents for yourself or for clients? Use [agentkube.app/signup/developer](https://agentkube.app/signup/developer)
   instead and pick **Developer**.
3. Answer the short questions, then create your account (**Create your account**).
4. Check your email and open the verification link.

> **Tip**
> Not sure which account to choose? See [Accounts](accounts.md). You can move to a paid plan later without starting
> over.

### 2. Name your workspace

After sign-up you land on **Name your workspace**.

1. Enter a **Workspace name**. Your company name is filled in when you gave one.
2. Under **Start**, pick **Start empty**, or **Start from the example** to get the Northwind sample agents.
3. Under **Where your agent files live**, pick **Your GitHub repository** (every change becomes a commit there) or
   **Skip for now**. You can connect GitHub later from the console.
4. Select **Continue**. The console opens.

### 3. Add a model key

1. In the console, open **Settings** › **Models and providers**.
2. On your provider's card, select **Add key** and paste the key.

The key is stored for your workspace only. It is never shown again in full. See [Keys and secrets](../guides/keys-and-secrets.md).

### 4. Build your first agent

1. Open **New agent** and describe the agent you want in a sentence, for example
   "Answer billing questions and hand refunds over to the billing team".
2. The **Build** chat asks a few questions, then writes the agent. You see the agent file on the right while it is
   written.
3. Open **Steps** to read or change the steps, tools, knowledge and hand-offs.

Every change is saved as a markdown file, `agents/<name>.md`. See [Projects and agents](../concepts/projects-and-agents.md).

![Build: the agent file next to the build chat](../assets/screenshots/build.png)

### 5. Try it

1. Open the agent and select the **Use** tab.
2. Send a message as a customer would.
3. Open **Conversations** to see every conversation, with tool calls and hand-offs.

![Conversations](../assets/screenshots/conversations.png)

### 6. Go live

1. Open **Go live**.
2. Copy the widget snippet and paste it into your site, before `</body>`. **Go live** fills in your address:

   ```html
   <script src="https://<your-address>/w.js" data-agent="billing-questions"></script>
   ```

3. Or turn on the **Hosted chat page** and share its link.
4. Limit where the widget may run in **Settings** › **Domain restrictions**.

See [Go live](../guides/go-live.md) for every widget option.

### 7. Optional: connect your gateway

The gateway (the `agentkubeapp/gateway` container) runs your tools on your own machine, next to your data. It connects out to
AgentKube.app over HTTPS and listens on no port (unless you turn on local app previews).

1. Open **Settings** › **Execution & Gateway** and select **Pair a gateway**. You get a one-time pairing code and a
   Docker or Podman command.
2. Run the command on your machine:

   ```bash
   docker run -d --name agentkubeapp-gateway --restart unless-stopped \
     -e AGENTKUBEAPP_PAIR=<code> \
     -v agentkubeapp-gateway:/data agentkubeapp/gateway
   ```

3. Check that it is running:

   ```bash
   docker logs agentkubeapp-gateway
   ```

4. Back in **Settings** › **Execution & Gateway**, **Connection** shows the gateway as connected.

From the terminal, `aka gateway install` does the same in one step (it pairs and starts the container), and
`aka gateway status` shows whether it is online.

The code is used once. After pairing, the gateway keeps its identity in the `/data` volume and reconnects as itself.
See [Connect your gateway](../guides/connect-gateway.md) for the sealed sandbox and the image tags.

The gateway can also run in your cloud: **+ Add a gateway** › **Where will it run** offers **Azure Container Instances**
and **Google Cloud Run** (`aka gateway add --target aci|cloudrun`), and with GitHub connected it can be deployed from a
workflow in your repository. See [Azure Container Instances](../guides/azure-container-instances.md),
[Google Cloud Run](../guides/google-cloud-run.md) and [Deploy a gateway with GitHub](../guides/deploy-gateway-with-github.md).

### 8. Self-hosted: activate your runtime

Running AgentKubeApp on your own infrastructure (Enterprise)? A new runtime is locked until an Owner activates it.

1. Sign in to the runtime's console as the Owner.
2. In **Settings**, select **Connect to AgentKubeApp**.
3. The runtime registers a one-time activation code and sends you to agentkube.app to sign in.
4. Check the organization, the runtime id and the key fingerprint shown, and confirm.

The runtime then gets its licence and unlocks. See [Self-hosted and air-gapped](../guides/self-hosted.md).

## If setup does not work

| What you see | What to do |
|---|---|
| No verification email | Check your spam folder. The link comes back to agentkube.app/signup/verify. |
| The agent answers with a provider error | The model key is missing or wrong. Open **Settings** › **Models and providers** and replace it. |
| The widget does not appear on your site | Check the browser console. A 403 means the site is not in **Settings** › **Domain restrictions**. |
| The gateway log says `not paired yet` | Start it with `AGENTKUBEAPP_PAIR` set to a fresh code from **Pair a gateway**. |
| The gateway log says `refusing to run as root` | Run the image as its own user (1001). Do not pass `--user 0`. |
| The gateway log says `pairing refused` | The code was used or expired. Select **Pair a gateway** again and start the container with the new code. |
| The gateway log says `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app`. The gateway retries on its own. |

More: [Troubleshooting](../reference/troubleshooting.md).

## What to do next

| | |
|---|---|
| **[Architecture](../concepts/architecture.md)** | What runs in the cloud, what runs on your side, where data stays |
| **[Agent file format](../reference/agent-file-format.md)** | Write and review agents as markdown |
| **[Connect your gateway](../guides/connect-gateway.md)** | Run tools next to your data |
| **[Roles and access](../concepts/roles-and-access.md)** | Invite your team with the right roles |
| **[Deploy](../guides/deploy.md)** | Environments from local to production |

## Related

- [Accounts](accounts.md)
- [Install options](install-options.md)
- [Container types](../concepts/container-types.md)
