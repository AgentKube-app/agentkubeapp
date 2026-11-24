# The conversation sandbox: isolation modes and how to run the gateway sealed

Every conversation's tool runs happen in a sandbox of their own inside the gateway container (`agentkubeapp/connector`).
The Connector page shows which mode the gateway is in (`meta.hello` reports `isolation: "sealed"` or `"weak"`).

| Mode | When | What a tool run gets |
|---|---|---|
| **Sealed** | the container may create user namespaces: run it with AgentKubeApp's seccomp profile (below) | bubblewrap with every namespace of its own: only its own conversation's folder, its packages read-only and the system's read-only folders; no network except the gateway's proxy to the tool's listed hosts; runs as the `tools` user (1002), never as the connector |
| **Weak** | Docker's default seccomp profile, or a host that blocks user namespaces | no namespaces; each open sandbox runs as **a user of its own** (20000–20999), and its conversation's folder is open to that user alone; the same limits and the same proxy settings |

What weak mode still protects: tool code never runs as the connector's user, so it cannot read the connector's keys,
`/data/.env` or the connector's process; another conversation's folder is closed to it, whether or not that
conversation's sandbox is open; files it leaves in `/tmp` are its own; package folders are read-only.
What only sealed mode adds: a network of its own (in weak mode a tool can ignore the proxy settings and connect out
directly), and a file system that shows nothing but its own folders.

## Running the gateway sealed

AgentKubeApp's profile is Docker's default seccomp profile plus the few calls bubblewrap needs to make a sandbox's
namespaces (namespaces only together with a new user namespace; `mount`, `umount2` and `pivot_root`, which the kernel
allows only inside such a namespace). It does **not** turn the filter off: `--security-opt seccomp=unconfined` would
also work, but it removes Docker's whole system-call filter for everything in the gateway. What is in the profile and
which Docker version it follows: `containers/gateway/seccomp/README.md`.

The profile is inside the image. Save it once next to your run command:

```bash
docker run --rm --entrypoint cat agentkubeapp/connector /usr/share/agentkubeapp/seccomp.json > agentkube-seccomp.json
```

### docker run

```bash
docker run -d --name agentkubeapp-connector --restart unless-stopped \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-connector:/data agentkubeapp/connector
```

Docker reads the file when the container is created, so recreate the container (`docker rm -f`, then `docker run`) to
add or change it; a restart is not enough.

### Docker Compose

```yaml
services:
  connector:
    image: agentkubeapp/connector
    security_opt: [seccomp=./agentkube-seccomp.json]   # relative to this compose file
    volumes: [agentkubeapp-connector:/data]
volumes:
  agentkubeapp-connector:
```

Then `docker compose up -d --force-recreate connector`. Our own test stacks do the same.

### Podman (rootless or not)

```bash
podman run -d --name agentkubeapp-connector \
  --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-connector:/data docker.io/agentkubeapp/connector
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
metadata: { name: agentkubeapp-connector }
spec:
  replicas: 1
  selector: { matchLabels: { app: agentkubeapp-connector } }
  template:
    metadata: { labels: { app: agentkubeapp-connector } }
    spec:
      securityContext:
        runAsNonRoot: true
        seccompProfile:
          type: Localhost
          localhostProfile: agentkube-seccomp.json   # relative to the kubelet's seccomp folder
      containers:
        - name: connector
          image: agentkubeapp/connector
          securityContext: { allowPrivilegeEscalation: true }   # akc-drop switches to the tools user (file capabilities)
          volumeMounts: [{ name: data, mountPath: /data }]
      volumes:
        - name: data
          persistentVolumeClaim: { claimName: agentkubeapp-connector }
```

`allowPrivilegeEscalation` must stay true (the default): the helper that switches tool runs to the tools user holds
the setuid/setgid file capabilities, and nothing else. The pod still runs as user 1001.

### Checking it

The Connector page shows **Sealed**. The gateway's log says `sandbox: sealed (bubblewrap, tools user)`; weak mode
says `sandbox: weak (a user of its own for each conversation, no namespaces)`, with the reason bubblewrap could not
start just before it. If the profile is in place and the gateway is still weak, the host blocks unprivileged user
namespaces: for example `user.max_user_namespaces=0`, or Ubuntu's AppArmor setting
`kernel.apparmor_restrict_unprivileged_userns=1`. The gateway then stays in weak mode, with a user of its own for each
conversation.

### Weak mode details (per-conversation users)

- When a conversation's sandbox opens, the gateway takes the next free user id from 20000–20999 (round robin; never one
  another open sandbox holds or any process still runs as) and starts the sandbox with `akc-drop --uid=<id>`. The helper
  takes only ids in that range (or the shared tools user), and drops every capability after switching.
- The conversation's folder and the sandbox's own working folder are opened to that user alone with an ACL
  (`u:<id>:rwx`, the shared group nothing); when the sandbox closes, the ACL goes and the folder is the connector's
  alone again. Inside, files stay in the `tools` group so the connector can pick up what the tool made.
- When the sandbox closes, everything still running as its user is stopped, so nothing outlives it into the next
  conversation that gets the same id.
- `/data` must accept POSIX ACLs (ext4, xfs and Docker volumes do). Where it does not, the gateway logs
  `no per-conversation users` and open sandboxes share the tools user, as in older images.

## The strongest isolation: gVisor or sysbox

For customers who need isolation close to a virtual machine, run the whole gateway under a different container runtime
on the host. Both need the host's owner to install the runtime, and many managed platforms do not allow it.

- **gVisor (`runsc`)**: the gateway's system calls go to gVisor's own kernel in user space, not the host's, so a kernel
  bug reachable from a tool is far less likely to reach the host. Install `runsc`, register it with Docker, then
  `docker run --runtime=runsc ... agentkubeapp/connector`. On Kubernetes, a `RuntimeClass` (GKE Sandbox:
  `runtimeClassName: gvisor`). gVisor applies its own system-call filtering, so the seccomp profile above is not needed;
  check which mode the Connector page shows, and expect some I/O-heavy tools (builds, Chromium) to be slower.
- **sysbox (`sysbox-runc`)**: the container gets its own user namespace, its root mapped to an unprivileged host user,
  so even an escape from the container lands as nobody on the host. `docker run --runtime=sysbox-runc ...
  agentkubeapp/connector`; on Kubernetes, sysbox's `RuntimeClass`. Check the Connector page shows Sealed.

Either way the gateway's own rules stay the same: it runs as user 1001, writes only `/data`, and each conversation still
gets its sandbox inside.
