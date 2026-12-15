# Run the gateway on Azure Container Instances

From an empty Azure subscription to a gateway online, step by step. Azure Container Instances (ACI) runs one container
for you, with no servers or cluster to manage. The gateway only makes outbound HTTPS calls, so it needs no public IP
address and no open port.

> **Not yet tested live**
> Microsoft documents that an Azure Files volume mount "requires the Linux container run as root". The gateway runs as
> user 1001 and refuses to run as root. We haven't yet confirmed on ACI that the share is writable for user 1001. If the
> log says `cannot use the data folder /data`, this is the likely cause; see [If it does not
> connect](#if-it-does-not-connect).

**On this page**

- [What you need](#what-you-need)
- [Where /data lives](#where-data-lives)
- [1. Get a pairing code and the two scripts](#1-get-a-pairing-code-and-the-two-scripts)
- [2. Fill in the names and run the script](#2-fill-in-the-names-and-run-the-script)
- [3. Check it's online](#3-check-its-online)
- [Update to a new version](#update-to-a-new-version)
- [Remove it](#remove-it)
- [Costs](#costs)
- [Security](#security)
- [Deploy with GitHub](#deploy-with-github)
- [If it does not connect](#if-it-does-not-connect)
- [Related](#related)

## What you need

- An Azure subscription.
- The [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) (`az`), signed in with `az login`, and a
  shell (`sh`, `bash` or `zsh`). Pick the subscription with `az account set --subscription <subscription-id>`.
- The **Contributor** role on the subscription (the script registers two resource providers and creates the resource
  group), or on an existing resource group if someone else registered the providers. Giving other people roles, as in
  [Security](#security), needs **Owner** or **User Access Administrator**.
- In AgentKubeApp: a role that may get a pairing code (Owner, Admin or Release manager on a protected environment, write
  access on **Deploy** elsewhere).

## Where /data lives

The gateway keeps its identity, its keys and every conversation's folder in `/data`. **`/data` must persist**: a
container without it forgets its pairing at the next restart. On ACI, `/data` is an **Azure Files share**, the only
persistent volume ACI mounts. The script creates a storage account (`Standard_LRS`, TLS 1.2, no public blob access)
and a 10 GB share in it; a gateway uses a few hundred MB.

## 1. Get a pairing code and the two scripts

**Console:** **Settings** › **Execution & Gateway** › **Add a gateway**. Under **Where will it run**, pick **Azure
Container Instances**, give it a name, environment and tags, pick the **Image**, then **Get a new code**. Step 3 of the
panel shows the commands and the two scripts, with **Copy** and **Download**.

**CLI:** from any machine, with your sign-in:

```bash
aka gateway add --target aci --image standard --out ./gateway-aci
```

It prints the commands and saves two scripts in `./gateway-aci`, readable by you only:

| Script | What it does |
|---|---|
| `gateway-aci.sh` | Asks for the pairing code, registers the providers, creates the resource group, the storage account and the share (if they don't exist yet), then the container group |
| `gateway-aci-update.sh` | Replaces the container group with a new image, on the same share; no code needed |

The SDK returns the same with `addGateway({ target: 'aci', … })`. All three ask the same server route, so the scripts
are the same.

The code works once, for a short time: run step 2 soon after. Neither script contains the code.

## 2. Fill in the names and run the script

Open `gateway-aci.sh` and fill in the names in `<angle brackets>`. The script writes them in single quotes, for example
`'<resource-group>'`; keep the quotes and replace only the text inside:

| Name | What to put |
|---|---|
| `<resource-group>` | The resource group for this gateway, new or existing |
| `<region>` | An Azure region, for example `westeurope` |
| `<storage-account>` | 3 to 24 lowercase letters and digits, unique across Azure |

Then run the saved script (with `sh`, `bash` or `zsh`):

```bash
sh gateway-aci.sh
```

It asks `Pairing code:` and reads it without showing it, so the code isn't in your shell history; an empty code is
refused. Or export `AGENTKUBEAPP_PAIR` first (for example
`read -r AGENTKUBEAPP_PAIR && export AGENTKUBEAPP_PAIR`, so the code isn't in your history) and it doesn't ask. The container group it creates looks like this:

```bash
az container create --resource-group '<resource-group>' --name agentkubeapp-gateway \
  --image agentkubeapp/gateway:<version> --os-type Linux --cpu 1 --memory 2 --restart-policy Always \
  --environment-variables AGENTKUBEAPP_URL=https://agentkube.app \
  --secure-environment-variables "AGENTKUBEAPP_PAIR=$AGENTKUBEAPP_PAIR" \
  --azure-file-volume-account-name '<storage-account>' \
  --azure-file-volume-account-key "$(az storage account keys list --resource-group '<resource-group>' --account-name '<storage-account>' --query '[0].value' --output tsv)" \
  --azure-file-volume-share-name agentkubeapp-gateway --azure-file-volume-mount-path /data
```

- The image is pinned to the gateway version AgentKubeApp runs today: `<version>` for **Standard**, `<version>-dev`
  for **Standard + app development**, `<version>-slim` for **Slim**.
- The code is a secure variable: it isn't shown in the container group's properties.
- The storage key is read from Azure when the script runs; it's never written into a file.
- There is no `--ports` or `--ip-address`: the gateway gets no public address.

The script can be run again: what exists is kept, and the container group with that name is replaced. That's how you
pair again: if the code expired, get a new one and run the script again. 

For a **second gateway**, give it its own name and its own share (`aka gateway add --name <name> --volume <share>`; in
the console, step 2): the same name replaces the first container group, and the same share gives both the same
`/data`, and so the same identity.

## 3. Check it's online

```bash
az container show --resource-group '<resource-group>' --name agentkubeapp-gateway --query instanceView.state --output tsv
az container logs --resource-group '<resource-group>' --name agentkubeapp-gateway --follow
```

The state is `Running`, and the log shows `paired: gateway <id>`, then the sandbox mode (see [Security](#security)).
**Settings** › **Execution & Gateway** › **Connection** shows the gateway as connected; `aka gateway status` says the
same.

## Update to a new version

An update keeps the **same name and the same share**, with a new image: the gateway reconnects as itself, with no new
pairing and no code.

Fill in the same names and the new `<version>` (with `-dev` or `-slim` if your image has one) in
`gateway-aci-update.sh`, then run it:

```bash
sh gateway-aci-update.sh
```

It deletes the container group and creates it again with the new image and the same share. (Azure can't change some
settings in place, and an in-place update may not work with a storage mount, so the script doesn't try.) The gateway is
offline for the minute or two that takes. `aka gateway update` is for gateways in Docker only; for ACI, the update
script is the way.

> **Note**
> AgentKubeApp never updates your container on its own. You decide when to update.

## Remove it

1. Disconnect it in AgentKubeApp, so its identity no longer works: **Settings** › **Execution & Gateway** ›
   **Disconnect**, or `aka gateway disconnect`.
2. Delete the container group. The share and its data stay:

   ```bash
   az container delete --resource-group '<resource-group>' --name agentkubeapp-gateway --yes
   ```

3. To delete everything, the share and its data included, delete the resource group. This can't be undone:

   ```bash
   az group delete --name '<resource-group>' --yes
   ```

## Costs

About **$36 a month** for the container at 1 vCPU and 2 GB running all month, plus a little for the Azure Files share
(billed per GB stored and per operation). These are approximate; check the [ACI pricing
page](https://azure.microsoft.com/pricing/details/container-instances/) for your region. `az container stop` stops the
billing while the gateway is stopped; `az container start` starts it again with the same share.

## Security

**Sandbox: weaker isolation.** Azure Container Instances can't take the gateway's seccomp profile, so the gateway
doesn't run sealed there: each conversation runs as a user of its own, and tools can reach the network directly. The
gateway card in **Settings** › **Execution & Gateway** and the log's `sandbox:` line show what it picked once it pairs.
See [Cloud hosts](../connector/sandbox.md#cloud-hosts-cloud-run-azure-container-instances) in the sandbox page for what
each mode means. If you need sealed tool runs, run the gateway on a VM with Docker ([Connect your
gateway](connect-gateway.md)). Don't turn on `AGENTKUBEAPP_SANDBOX_SAME_UID=1` unless every tool is trusted, because
tools can then read the gateway's keys.

**The share holds the gateway's identity.** On ACI, all of `/data` lives on the Azure Files share: the gateway's
identity (the keys it signs in with), its `.env` and every conversation's folder. The [sandbox
page](../connector/sandbox.md#cloud-hosts-cloud-run-azure-container-instances) advises keeping the identity and `.env`
off network shares where the gateway isn't sealed. On ACI there is no other persistent place for them, so:

- Anyone who can read the share (anyone with the storage account key, or Contributor on the resource group) can copy
  the gateway's identity and act as this gateway. Protect the storage account like a password: no public access, keys
  only for the release team, and rotate the key if it leaks (then run the update script, which reads the new key).
- Azure Files mounts have no per-file owners or permissions, so every user in the container can read every file on the
  share. With weaker isolation, treat what is in `/data` (the gateway's keys and `.env`) as readable by tools.
- If a copy of the identity may have leaked, disconnect the gateway (see [Remove it](#remove-it)) and pair a new one.

Keep tool secrets in AgentKubeApp (see [Keys and secrets](keys-and-secrets.md)), not in files on the share.

**Who has cloud permissions.** Anyone with Contributor on the gateway's resource group can change its image, read its
storage key or delete it, whatever their role in AgentKubeApp. The update script is only a gate if the cloud
permissions match:

- Only the release team gets **Contributor** on the gateway's resource group, for example:

  ```bash
  az role assignment create --assignee-object-id '<release-team-group-object-id>' \
    --assignee-principal-type Group --role Contributor \
    --scope '/subscriptions/<subscription-id>/resourceGroups/<resource-group>'
  ```

  `--assignee-object-id` with `--assignee-principal-type Group` takes the Entra group's object id directly, without a
  directory lookup.

- Builders and developers get **Reader** at most.
- Use one resource group per gateway environment (dev, prod), so prod can have a narrower team.

In AgentKubeApp, updates and pairing codes on protected environments are limited to Owner, Admin and Release manager,
and a version change made directly in Azure shows on the gateway as **Updated outside AgentKube** in the audit log.

## Deploy with GitHub

Instead of running the scripts yourself, a GitHub workflow can run them. When GitHub is connected in **Settings** ›
**Deployment & Pipelines**, **+ Add a gateway** › **How** offers **Deploy with GitHub**: AgentKube.app opens a pull
request in your repository with the workflow (or lets you download it). The same from the CLI,
`aka gateway add --via github --repo <owner/repo> --env dev,prod --target aci`, and the SDK,
`addGateway(aka, { target: 'aci', via: 'github', alm: { repo, environments: ['dev', 'prod'] } })`.

Merging the pull request deploys the first environment (dev). Every other environment starts from **Start deploy**
(`aka gateway deploy <gateway> --env prod`, `deployGateway()`), pressed by an Owner, Admin or Release manager:
AgentKube.app then starts the workflow run, and a protected environment also waits for your GitHub environment's
required reviewers. GitHub Actions signs in to Azure with your own trust (OIDC); AgentKube.app holds no Azure keys. See
[Deploy a gateway with GitHub](deploy-gateway-with-github.md).

## If it does not connect

| What you see | What to do |
|---|---|
| State `Waiting` or `Pending` for a long time | `az container show … --query instanceView.events` shows why, for example the image pull or the share mount. |
| `not paired yet` | The container started without a code. Get a new code and run `gateway-aci.sh` again. |
| `pairing refused (...): the code may be used or expired` | Get a new code and run `gateway-aci.sh` again. |
| `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app` (for example in a virtual network's firewall). It retries on its own. |
| `cannot use the data folder /data` | The share isn't writable for user 1001. First check the storage account and share names in the script. If they're right, the cause is likely that Microsoft documents Azure Files mounts as requiring the container to run as root, while the gateway runs as 1001 and refuses root. This isn't tested live yet: run the gateway on [Google Cloud Run](google-cloud-run.md) or on a VM with Docker ([Connect your gateway](connect-gateway.md)) instead, and tell us. Don't start it as root: the gateway refuses to. |
| A share mount error in the events | The storage account or share name is wrong. Check them in the script and run it again. |

More log lines: [Connect your gateway](connect-gateway.md#if-it-does-not-connect).

## Related

- [Connect your gateway](connect-gateway.md)
- [Google Cloud Run](google-cloud-run.md)
- [The conversation sandbox](../connector/sandbox.md)
- [Keys and secrets](keys-and-secrets.md)
