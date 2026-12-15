# Run the gateway on Google Cloud Run

From an empty Google Cloud project to a gateway online, step by step. The gateway runs as a Cloud Run **worker pool**:
one instance, always on, with no port and no URL. That fits the gateway, which only makes outbound HTTPS calls. (A Cloud
Run *service* doesn't fit: it needs a listening port and stops the CPU between requests.)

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

- A Google Cloud project with billing turned on.
- The [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) (`gcloud`), signed in with `gcloud auth login`,
  and a shell (`sh`, `bash` or `zsh`).
- For the first setup, roles that turn on the APIs and create a bucket, a secret, a service account and a worker pool:
  **Owner** or **Editor** on the project, or **Cloud Run Admin**, **Storage Admin**, **Secret Manager Admin**,
  **Service Account Admin**, **Service Account User** and **Service Usage Admin** (to turn on the APIs). Day to day,
  less is needed (see [Security](#security)).
- In AgentKubeApp: a role that may get a pairing code (Owner, Admin or Release manager on a protected environment, write
  access on **Deploy** elsewhere).

## Where /data lives

The gateway keeps its identity, its keys and every conversation's folder in `/data`. **`/data` must persist**: Cloud
Run's own disk is in memory and is gone at every restart, and with it the gateway's pairing.

Cloud Run mounts two kinds of persistent volume:

| | Cloud Storage bucket (recommended) | Filestore (NFS) |
|---|---|---|
| Set up | One bucket; no network to configure | A Filestore instance and a VPC network the worker pool joins |
| Cost | A few cents a month for a gateway's data | Much more than the gateway itself: Filestore is sold in large minimum sizes |
| Behaviour | Not a full POSIX file system; no file locking (the last write wins) | A real file system; NFS on Cloud Run has no file locking either |

**We recommend a Cloud Storage bucket**, and the script uses one: it's cheap, needs no network setup, and the gateway
runs as one instance only, so nothing else writes to its files.

## 1. Get a pairing code and the two scripts

**Console:** **Settings** › **Execution & Gateway** › **Add a gateway**. Under **Where will it run**, pick **Google Cloud
Run**, give it a name, environment and tags, pick the **Image**, then **Get a new code**. Step 3 of the panel shows the
commands and the two scripts, with **Copy** and **Download**.

**CLI:** from any machine, with your sign-in:

```bash
aka gateway add --target cloudrun --image standard --out ./gateway-cloudrun
```

It prints the commands and saves two scripts in `./gateway-cloudrun`, readable by you only:

| Script | What it does |
|---|---|
| `gateway-cloudrun.sh` | Asks for the pairing code, turns on the APIs, creates the gateway's service account, the secret and the bucket (if they don't exist yet), adds the code as a new secret version, then deploys the worker pool |
| `gateway-cloudrun-update.sh` | Deploys a new image to the same worker pool; no code needed |

The SDK returns the same with `addGateway({ target: 'cloudrun', … })`. All three ask the same server route, so the
scripts are the same.

The code works once, for a short time: run step 2 soon after. Neither script contains the code.

## 2. Fill in the names and run the script

Open `gateway-cloudrun.sh` and fill in the names in `<angle brackets>`. The script writes them in single quotes, for
example `'<project-id>'` and `'gs://<bucket>'`; keep the quotes and replace only the text inside:

| Name | What to put |
|---|---|
| `<project-id>` | Your Google Cloud project's id |
| `<region>` | A Cloud Run region, for example `europe-west1` |
| `<bucket>` | A bucket name, unique across Cloud Storage |

Then run the saved script (with `sh`, `bash` or `zsh`):

```bash
sh gateway-cloudrun.sh
```

It asks `Pairing code:` and reads it without showing it, so the code isn't in your shell history; an empty code is
refused. Or export `AGENTKUBEAPP_PAIR` first (for example
`read -r AGENTKUBEAPP_PAIR && export AGENTKUBEAPP_PAIR`, so the code isn't in your history) and it doesn't ask. The code goes into Secret Manager as a new version of
the secret `agentkubeapp-gateway-pair`, not into the worker pool's settings. The worker pool it deploys looks like
this:

```bash
gcloud run worker-pools deploy agentkubeapp-gateway --region '<region>' \
  --image docker.io/agentkubeapp/gateway:<version> \
  --service-account 'agentkubeapp-gateway@<project-id>.iam.gserviceaccount.com' \
  --cpu 1 --memory 2Gi --instances 1 \
  --set-env-vars AGENTKUBEAPP_URL=https://agentkube.app \
  --set-secrets AGENTKUBEAPP_PAIR=agentkubeapp-gateway-pair:<secret-version> \
  --add-volume 'name=data,type=cloud-storage,bucket=<bucket>,mount-options=uid=1001;gid=0' \
  --add-volume-mount volume=data,mount-path=/data
```

- The image is pinned to the gateway version AgentKubeApp runs today: `<version>` for **Standard**, `<version>-dev`
  for **Standard + app development**, `<version>-slim` for **Slim**.
- The secret is pinned to the version the script just added (`<secret-version>` is filled in by the script), not
  `latest`.
- One instance: the gateway has one identity, so it never runs twice.
- The gateway runs as a service account of its own, named after the worker pool (`agentkubeapp-gateway` by default). It
  may read the code's secret and write the bucket, nothing else.
- The bucket is mounted as the gateway's user (`uid=1001`, `gid=0`). Cloud Run mounts volumes as root otherwise, and
  the gateway never runs as root.

The script can be run again: what exists is kept, and a new code is added as a new secret version. That's how you pair
again: if the code expired, get a new one and run the script again. If a permission step fails right after the script
created the service account (the script retries for about a minute first; Google Cloud can take a moment to know a new
account), run the script again.

For a **second gateway**, give it its own name (`aka gateway add --name <name>`; in the console, step 2) and its own
`<bucket>`: the same name deploys over the first worker pool, and the same bucket gives both the same `/data`, and so
the same identity.

Cloud Run pulls the public image from Docker Hub directly. To avoid Docker Hub's limits, you can mirror it through an
Artifact Registry remote repository and use that image name instead.

## 3. Check it's online

```bash
gcloud run worker-pools describe agentkubeapp-gateway --region '<region>'
gcloud run worker-pools logs read agentkubeapp-gateway --region '<region>'
```

The log shows `paired: gateway <id>`, then the sandbox mode (see [Security](#security)). `gcloud run worker-pools logs
tail agentkubeapp-gateway --region '<region>'` follows it. **Settings** › **Execution & Gateway** › **Connection** shows the
gateway as connected; `aka gateway status` says the same.

## Update to a new version

An update keeps the **same worker pool and the same bucket**, with a new image: the gateway reconnects as itself, with
no new pairing and no code.

Fill in the same names and the new `<version>` (with `-dev` or `-slim` if your image has one) in
`gateway-cloudrun-update.sh`, then run it:

```bash
sh gateway-cloudrun-update.sh
```

It changes the image only:

```bash
gcloud run worker-pools deploy agentkubeapp-gateway --region '<region>' --image docker.io/agentkubeapp/gateway:<version>
```

Cloud Run starts a new revision with the new image and keeps the other settings (the volume, the secret, the service
account, the size). `aka gateway update` is for gateways in Docker only; for Cloud Run, the update script is the way.

> **Note**
> AgentKubeApp never updates your worker pool on its own. You decide when to update.

## Remove it

1. Disconnect it in AgentKubeApp, so its identity no longer works: **Settings** › **Execution & Gateway** ›
   **Disconnect**, or `aka gateway disconnect`.
2. Delete the worker pool and the secret. The bucket and its data stay:

   ```bash
   gcloud run worker-pools delete agentkubeapp-gateway --region '<region>'
   gcloud secrets delete agentkubeapp-gateway-pair
   ```

3. To delete the data too, delete the bucket and the service account. This can't be undone:

   ```bash
   gcloud storage rm --recursive 'gs://<bucket>'
   gcloud iam service-accounts delete 'agentkubeapp-gateway@<project-id>.iam.gserviceaccount.com'
   ```

## Costs

About **$58 a month** for the worker pool at 1 vCPU and 2 GiB running all month, plus a few cents for the bucket and
the secret. These are approximate; check the [Cloud Run pricing page](https://cloud.google.com/run/pricing) for your
region.

## Security

**Sandbox: not sealed.** Cloud Run turns off privilege escalation in every container, so the gateway can't switch tool
runs to its tools user. Until a sealed sandbox for Cloud Run ships, tool runs may be refused or not kept apart from the
gateway. The gateway card in **Settings** › **Execution & Gateway** and the log's `sandbox:` line show what it picked
once it pairs. See [Cloud hosts](../connector/sandbox.md#cloud-hosts-cloud-run-azure-container-instances) in the sandbox
page for what each mode means. If you need sealed tool runs, run the gateway on a VM with Docker ([Connect your
gateway](connect-gateway.md)). Don't turn on `AGENTKUBEAPP_SANDBOX_SAME_UID=1` unless every tool is trusted, because
tools can then read the gateway's keys.

**The bucket holds the gateway's identity.** On Cloud Run, all of `/data` lives in the bucket: the gateway's identity
(the keys it signs in with), its `.env` and every conversation's folder. The [sandbox
page](../connector/sandbox.md#cloud-hosts-cloud-run-azure-container-instances) advises keeping the identity and `.env`
off network shares where the gateway isn't sealed. On Cloud Run there is no other persistent place for them, so:

- Anyone who can read the bucket's objects (a storage role on the bucket, or project-wide Owner or Editor) can copy the
  gateway's identity and act as this gateway. Grant the bucket to the gateway's service account only, and keep
  public access prevention on.
- Files in the bucket take the mount's owner (the gateway's user), not per-file permissions. Where tool runs aren't kept
  apart from the gateway, treat what is in `/data` (the gateway's keys and `.env`) as readable by tools.
- If a copy of the identity may have leaked, disconnect the gateway (see [Remove it](#remove-it)) and pair a new one.

Keep tool secrets in AgentKubeApp (see [Keys and secrets](keys-and-secrets.md)), not in files in the bucket.

**Who has cloud permissions.** Anyone who may deploy the worker pool can change its image or its settings, whatever
their role in AgentKubeApp. The update script is only a gate if the cloud permissions match:

- Only the release team gets **Cloud Run Developer** on the worker pool, and **Service Account User** on its service
  account (both are needed to deploy it), for example:

  ```bash
  gcloud run worker-pools add-iam-policy-binding agentkubeapp-gateway --region '<region>' \
    --member 'group:<release-team>@<your-domain>' --role roles/run.developer
  gcloud iam service-accounts add-iam-policy-binding 'agentkubeapp-gateway@<project-id>.iam.gserviceaccount.com' \
    --member 'group:<release-team>@<your-domain>' --role roles/iam.serviceAccountUser
  ```

- Builders and developers get viewer roles at most. Project-wide Owner and Editor can do everything, so keep those few.
- Use one project per gateway environment (dev, prod), so prod can have a narrower team.

In AgentKubeApp, updates and pairing codes on protected environments are limited to Owner, Admin and Release manager,
and a version change made directly in Google Cloud shows on the gateway as **Updated outside AgentKube** in the audit
log.

## Deploy with GitHub

Instead of running the scripts yourself, a GitHub workflow can run them. When GitHub is connected in **Settings** ›
**Deployment & Pipelines**, **+ Add a gateway** › **How** offers **Deploy with GitHub**: AgentKube.app opens a pull
request in your repository with the workflow (or lets you download it). The same from the CLI,
`aka gateway add --via github --repo <owner/repo> --env dev,prod --target cloudrun`, and the SDK,
`addGateway(aka, { target: 'cloudrun', via: 'github', alm: { repo, environments: ['dev', 'prod'] } })`.

Merging the pull request deploys the first environment (dev). Every other environment starts from **Start deploy**
(`aka gateway deploy <gateway> --env prod`, `deployGateway()`), pressed by an Owner, Admin or Release manager:
AgentKube.app then starts the workflow run, and a protected environment also waits for your GitHub environment's
required reviewers. GitHub Actions signs in to Google Cloud with your own trust (Workload Identity Federation);
AgentKube.app holds no Google Cloud keys. See [Deploy a gateway with GitHub](deploy-gateway-with-github.md).

## If it does not connect

| What you see | What to do |
|---|---|
| The worker pool doesn't start, with a volume error | The service account can't use the bucket, or the bucket name is wrong. Check `<bucket>` in the script and run it again. |
| A secret error | The service account can't read the secret. Run the script again; it adds the binding. |
| `not paired yet` | The container started without a code. Get a new code and run `gateway-cloudrun.sh` again. |
| `pairing refused (...): the code may be used or expired` | Get a new code and run `gateway-cloudrun.sh` again. |
| `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app` (for example in a VPC's firewall, if the worker pool joins one). It retries on its own. |
| `cannot use the data folder /data` | The bucket is mounted as root: the volume needs `mount-options=uid=1001;gid=0`, as in the script. |
| `tools cannot run: …` | Cloud Run blocks what the sandbox needs, so the gateway refuses tool runs rather than run them as itself. See [Security](#security). |
| `refusing to run as root` | The image's user was changed. Run the image's own user (1001). |

More log lines: [Connect your gateway](connect-gateway.md#if-it-does-not-connect).

## Related

- [Connect your gateway](connect-gateway.md)
- [Azure Container Instances](azure-container-instances.md)
- [The conversation sandbox](../connector/sandbox.md)
- [Keys and secrets](keys-and-secrets.md)
