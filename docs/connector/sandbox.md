# The conversation sandbox: isolation modes and how to run the gateway sealed

Every conversation's tool runs happen in a sandbox of their own inside the gateway container (`agentkubeapp/gateway`,
the standard and dev tags; the slim tag has no sandbox). **Settings** › **Execution & Gateway** shows which mode each
gateway is in: **Sealed**, or **Weaker isolation: this host does not allow sandboxes**. `aka gateway status` shows it too.

| Mode | When | What a tool run gets |
|---|---|---|
| **Sealed** | the container may create user namespaces: run it with AgentKubeApp's seccomp profile (below) | bubblewrap with every namespace of its own: only its own conversation's folder, its packages read-only and the system's read-only folders; no network except the gateway's proxy to the tool's listed hosts; runs as the `tools` user (1002), never as the gateway |
| **Sealed, user namespace** | the helper that switches users (`akc-drop`) cannot work, because the container runs with `no-new-privileges` (Cloud Run always does) or with every capability dropped (`--cap-drop ALL`), but the container may create user namespaces (our seccomp profile) | the same bubblewrap sandbox, started by the gateway itself: user 1002 **inside its own user namespace**; on the host it is still the gateway's user id, but nothing of the gateway's is mounted in (`/data` is not there) and it has no rights over the gateway's processes (another user namespace); the same network rules (only the gateway's proxy) |
| **Weak** | Docker's default seccomp profile, or a host that blocks user namespaces | no namespaces; each open sandbox runs as **a user of its own** (20000–20999), and its conversation's folder is open to that user alone; the same limits and the same proxy settings |
| **Refused** | `akc-drop` cannot work **and** the host blocks user namespaces (for example `no-new-privileges` with Docker's default seccomp) | no tool runs at all: each one fails with `tools cannot run: …` and the reason. The gateway never falls back to running tools as itself, unless you opt in (below) |
| **Same user (opt-in)** | as Refused, with **`AGENTKUBEAPP_SANDBOX_SAME_UID=1`** | tools run as the gateway's own user: **they can read everything it can, its keys and `/data/.env` included**. Only where every tool is trusted |

The console and `aka gateway status` show Sealed for both sealed rows, and **weak** for the last three; the gateway's log
says which one and why (see [Checking it](#checking-it)), and in the Refused mode every tool run says why too.

Two limits of the last modes:
- **.NET tools are refused in the sealed user-namespace mode.** A .NET tool's sandbox has to share the container's
  process namespace, which is safe only as a user of its own, and only `akc-drop` can switch to one; the run fails with
  a message that says so. Run the gateway where `akc-drop` works (privilege escalation allowed) for .NET tools.
- **Same user mode shares the 256-process limit with the gateway's user.** Each call's limit of 256 processes counts
  every process and thread of the gateway's user id on that host (other containers running as user 1001 included), so
  a busy host can make tool runs fail with `Cannot fork`.

What weak mode still protects: tool code never runs as the gateway's user, so it cannot read the gateway's identity
files, the `/data/.env` file or the gateway's process; another conversation's folder is closed to it, whether or not that
conversation's sandbox is open; files it leaves in `/tmp` are its own; package folders are read-only.
In every mode a command tool's process gets the gateway's environment: every variable of the container and every
value in `/data/.env`, not only the `${VAR}` names it uses (see [Keys and secrets](../guides/keys-and-secrets.md#tool-secrets)).
What only sealed mode adds: a network of its own (in weak mode a tool can ignore the proxy settings and connect out
directly), and a file system that shows nothing but its own folders.

## Running the gateway sealed

AgentKubeApp's profile is Docker's default seccomp profile plus the few calls bubblewrap needs to make a sandbox's
namespaces (namespaces only together with a new user namespace; `mount`, `umount2` and `pivot_root`, which the kernel
allows only inside such a namespace). It does **not** turn the filter off: `--security-opt seccomp=unconfined` would
also work, but it removes Docker's whole system-call filter for everything in the gateway. What is in the profile and
which Docker version it follows: `containers/gateway/seccomp/README.md`.

The **Docker command** and **Podman command** from **Pair a gateway** already save the profile and use it (the standard
tag always; the dev tag when **Seccomp sandbox** is ticked), and so does `aka gateway install`. To add it by hand: the
profile is inside the image. Save it once next to your run command:

```bash
docker run --rm --entrypoint cat agentkubeapp/gateway /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
```

### docker run

```bash
docker run -d --name agentkubeapp-gateway --restart unless-stopped \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-gateway:/data agentkubeapp/gateway
```

Docker reads the file when the container is created, so recreate the container (`docker rm -f`, then `docker run`) to
add or change it; a restart is not enough.

### Docker Compose

```yaml
services:
  gateway:
    image: agentkubeapp/gateway
    security_opt: [seccomp=./agentkube-seccomp.json]   # relative to this compose file
    volumes: [agentkubeapp-gateway:/data]
volumes:
  agentkubeapp-gateway:
```

Then `docker compose up -d --force-recreate gateway`.

### Podman (rootless or not)

```bash
podman run -d --name agentkubeapp-gateway \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-gateway:/data docker.io/agentkubeapp/gateway
```

The image never runs as root, so rootless Podman works; the host must allow unprivileged user namespaces (rootless
Podman needs them anyway).

### Kubernetes

The kubelet loads Localhost profiles from its seccomp folder on each node (`/var/lib/kubelet/seccomp/` by default).
Copy `agentkube-seccomp.json` there on every node that may run the gateway (by hand, a DaemonSet, or the Security
Profiles Operator), then:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: agentkubeapp-gateway }
spec:
  replicas: 1
  selector: { matchLabels: { app: agentkubeapp-gateway } }
  template:
    metadata: { labels: { app: agentkubeapp-gateway } }
    spec:
      securityContext:
        runAsNonRoot: true
        seccompProfile:
          type: Localhost
          localhostProfile: agentkube-seccomp.json   # relative to the kubelet's seccomp folder
      containers:
        - name: gateway
          image: agentkubeapp/gateway
          securityContext: { allowPrivilegeEscalation: true }   # akc-drop switches to the tools user (file capabilities)
          volumeMounts: [{ name: data, mountPath: /data }]
      volumes:
        - name: data
          persistentVolumeClaim: { claimName: agentkubeapp-gateway }
```

`allowPrivilegeEscalation: true` (the default) lets the helper that switches tool runs to the tools user use its
setuid/setgid file capabilities, and nothing else. The pod still runs as user 1001. With `allowPrivilegeEscalation:
false` the helper cannot switch users: the gateway is then sealed in a user namespace (the profile above allows them), or
refuses tool runs where the node blocks user namespaces.

### Checking it

**Settings** › **Execution & Gateway** shows **Sealed**. The gateway's log says `sandbox: sealed (bubblewrap, tools user)`; weak mode
says `sandbox: weak (a user of its own for each conversation, no namespaces)`, with the reason bubblewrap could not
start just before it. The other modes' lines:

| Log line | Mode |
|---|---|
| `sandbox: sealed (bubblewrap in a user namespace, uid 1002 inside; <why akc-drop cannot work>)` | Sealed, user namespace |
| `sandbox: tools cannot run: …` then `sandbox: weak (tool runs refused: <why>)` | Refused |
| `sandbox: weak (the gateway's own user, AGENTKUBEAPP_SANDBOX_SAME_UID=1: tools can read /data and the gateway's keys; <why>)` | Same user (opt-in) |

If the profile is in place and the gateway is still weak, the host blocks unprivileged user
namespaces: for example `user.max_user_namespaces=0`, or Ubuntu's AppArmor setting
`kernel.apparmor_restrict_unprivileged_userns=1`. The gateway then stays in weak mode, with a user of its own for each
conversation.

### Weak mode details (per-conversation users)

- When a conversation's sandbox opens, the gateway takes the next free user id from 20000–20999 (round robin; never one
  another open sandbox holds or any process still runs as) and starts the sandbox with `akc-drop --uid=<id>`. The helper
  takes only ids in that range (or the shared tools user), and drops every capability after switching.
- The conversation's folder and the sandbox's own working folder are opened to that user alone with an ACL
  (`u:<id>:rwx`, the shared group nothing); when the sandbox closes, the ACL goes and the folder is the gateway's
  alone again. Inside, files stay in the `tools` group so the gateway can pick up what the tool made.
- When the sandbox closes, everything still running as its user is stopped, so nothing outlives it into the next
  conversation that gets the same id.
- `/data` must accept POSIX ACLs (ext4, xfs and Docker volumes do). Where it does not, the gateway logs
  `no per-conversation users` and open sandboxes share the tools user, as in older images.

## Limits of one tool call (memory, video)

Each call runs with these limits (the gateway's sandbox settings change the first two):

- **Memory: `callMemoryMb`, default 1024 MB.** This is the resident memory of the call's whole process tree, checked
  every 0.4 s; a call over it is stopped with "the tool used more than … MB of memory".
- **Time: `callSeconds`, default 300 s.**
- **Data size (address space reserved): 4 × the memory limit, at least 4 GB, at most 32 GB** (`prlimit --data`). It is
  only a backstop against a runaway allocation. It used to equal the memory limit, which counts reserved address space,
  not memory in use: x264 encoding 1080×1920 with its default threads reserves well over 1 GB while using about 700 MB,
  and short videos failed with `x264 [error]: malloc … failed`.
  The caveat: the resident check runs every 0.4 s, so a call that allocates very fast can go past `callMemoryMb` for up
  to that long before it is stopped, as far as the data-size limit (4 × the memory limit) allows. Size the gateway's own
  memory (and `budgetPct`) with that burst in mind.
- **File size 200 MB, 256 processes**, no core files.

Video tools: a 15-second 1080×1920 captioned slideshow (5 slides, 3 s each) encodes within the default limits with
x264's defaults (about 700 MB resident on a 10-core host; more cores mean more threads and more memory). For headroom,
encode with `-preset veryfast -threads 2 -tune stillimage` (about 240 MB, the same 9 s). Checked live in the image as
`--user 12345:0`: `sh containers/gateway/checks/video.sh`.

## State that outlives a conversation

A tool finds its agent's own folder in **`AGENTKUBEAPP_STATE_DIR`** (`/data/state/<project>/<agent>/`, the project's
slug and the agent's name; `default` for the default project). It is kept across all of that agent's conversations (a
bookings ledger, the counter for booking numbers), unlike the conversation's work folder, which is new for each
conversation. Agents of the same name in two projects get two folders. Every conversation of that agent may write there
(group `tools`); a sealed sandbox binds that agent's folder only, read-write, so a tool never sees another agent's state.
In weak mode (no namespaces) the folders are not hidden from each other in the same way: every sandbox user is in the
group `tools`. Change it only with the atomic helper, which holds a lock on the file while it changes:

    agentkube-block state next bookings --prefix TB- --start 1001     # {"value": "TB-1001"}, then TB-1002, … never repeated
    echo '{"id": "TB-1001", "name": "Ana"}' | agentkube-block state append bookings
    agentkube-block state read bookings --last 20

A tool's own helper files (`tools/<name>/render.py`) are copied, as installed now, to **`AGENTKUBEAPP_TOOL_DIR`** for
each run (under the work folder's `.tmp/`, removed after the run), so a tool calls `python3 "$AGENTKUBEAPP_TOOL_DIR/render.py"`.

A gateway started as an arbitrary user id that is not in the group `tools` (for example `docker run --user 12345:0`)
cannot hand a conversation's folder to the tools user, so it cannot run tools as a separate user. By default every tool
run is then refused with a message that says so (`tools cannot run: this gateway runs as user id …`). Run the image's own
user (the default), or opt in with **`AGENTKUBEAPP_SANDBOX_SAME_UID=1`**: tools then run as the
gateway's own user (weak, logged as `sandbox: weak (the gateway's own user, …)`), which means **a tool can read everything that
user can, including the gateway's keys and secrets under `/data`**. Use it only where every tool is trusted.

The same refusal and the same opt-in apply wherever the gateway cannot run tools apart from itself: `akc-drop` cannot
switch users (`no-new-privileges`, `--cap-drop ALL`, or no helper in the image) and the host blocks user namespaces.
With `--cap-drop ALL` the helper cannot even start (`spawn EPERM`); the refusal says so instead of the bare error. The
opt-in never weakens a gateway that can be sealed: where user namespaces work, it is sealed whatever the variable says.

## Cloud hosts (Cloud Run, Azure Container Instances)

What each host gets depends on two things: whether privilege escalation is allowed (for `akc-drop`) and whether the
container may create user namespaces (for bubblewrap).

| Host | Privilege escalation | User namespaces | Mode |
|---|---|---|---|
| Docker, Podman, Kubernetes with our seccomp profile | allowed | allowed | Sealed |
| The same with `no-new-privileges` / `allowPrivilegeEscalation: false`, or `--cap-drop ALL` | no | allowed | Sealed, user namespace |
| Docker's default seccomp profile | allowed | blocked | Weak |
| Docker's default seccomp profile with `no-new-privileges` | no | blocked | Refused (or Same user, opted in) |
| Google Cloud Run | never (Cloud Run disables it) | not documented: check the mode it shows | Sealed, user namespace, or Refused |
| Azure Container Instances | not documented for the Standard SKU | not documented | check the mode it shows |

Measured in Docker only (the first four rows); the cloud rows are untested. After deploying to a cloud host, look at
**Settings** › **Execution & Gateway** and the gateway's log: if it says the tool runs are refused, the host blocks both
ways; then either run the gateway where it can be sealed, or opt in with `AGENTKUBEAPP_SANDBOX_SAME_UID=1` knowing that
tools can then read the gateway's keys. Keep the gateway's identity and `.env` off network shares there.

## The strongest isolation: gVisor or sysbox

For customers who need isolation close to a virtual machine, run the whole gateway under a different container runtime
on the host. Both need the host's owner to install the runtime, and many managed platforms do not allow it.

- **gVisor (`runsc`)**: the gateway's system calls go to gVisor's own kernel in user space, not the host's, so a kernel
  bug reachable from a tool is far less likely to reach the host. Install `runsc`, register it with Docker, then
  `docker run --runtime=runsc ... agentkubeapp/gateway`. On Kubernetes, a `RuntimeClass` (GKE Sandbox:
  `runtimeClassName: gvisor`). gVisor applies its own system-call filtering, so the seccomp profile above is not needed;
  check which mode **Settings** › **Execution & Gateway** shows, and expect some I/O-heavy tools (builds, Chromium) to be slower.
- **sysbox (`sysbox-runc`)**: the container gets its own user namespace, its root mapped to an unprivileged host user,
  so even an escape from the container lands as nobody on the host. `docker run --runtime=sysbox-runc ...
  agentkubeapp/gateway`; on Kubernetes, sysbox's `RuntimeClass`. Check that **Settings** › **Execution & Gateway** shows Sealed.

Either way the gateway's own rules stay the same: it runs as user 1001, writes only `/data`, and each conversation still
gets its sandbox inside.
