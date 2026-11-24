# The gateway's seccomp profile (F5, option C)

`../seccomp.json` is the profile the gateway (`agentkubeapp/connector`) runs with so that each conversation's sandbox is
**sealed** in bubblewrap. How to use it: `docs/connector/sandbox.md`.

## Source

- `docker-default.json` is Docker's default seccomp profile, copied unchanged from
  **moby/profiles `seccomp/v0.2.3`** (`seccomp/default.json`), the version Docker Engine **29.8.2** vendors
  (`github.com/moby/profiles/seccomp v0.2.3` in moby's `go.mod`, tag `docker-v29.8.2`; the two files are identical).
  Copied 2026-11-19. License: Apache 2.0 (moby/profiles).
- `make.mjs` builds `../seccomp.json` from it: the default profile, unchanged, plus four rules at the end (each has a
  `comment` starting `agentkubeapp:`).

## The four added rules

| Rule | Why bubblewrap needs it | Limit |
|---|---|---|
| `clone` when the flags include `CLONE_NEWUSER` | bubblewrap makes the sandbox's namespaces (user, mount, pid, network, ipc, uts, cgroup) in one `clone` | Only together with a new user namespace (`SCMP_CMP_MASKED_EQ` on `0x10000000`). Docker's own rule (no namespace flags at all) stays. A namespace without a user namespace is still refused. |
| the same for s390 / s390x | the argument order differs there | as above |
| `unshare` when the flags include `CLONE_NEWUSER` | the same, for code that unshares instead of cloning | as above |
| `mount`, `umount2`, `pivot_root` | bubblewrap builds the sandbox's file system in its own mount namespace | No argument filter. The kernel allows them only with `CAP_SYS_ADMIN` in the user namespace that owns the mount namespace. The gateway runs without `CAP_SYS_ADMIN`, so they can only touch mounts in a namespace the process made itself, never the container's. |

Not added, because bubblewrap does not need them for our arguments: `setns`, `clone3` (Docker's rule answers `ENOSYS`,
so the C library falls back to `clone`), `sethostname`, the new mount API (`fsopen`, `open_tree`, `move_mount`, ...),
`keyctl`, `bpf`.

## Refreshing it for a new Docker release

1. Find the version Docker vendors: `github.com/moby/profiles/seccomp` in moby's `go.mod` at the engine's tag
   (`docker-v<version>`).
2. Copy that version's `seccomp/default.json` from github.com/moby/profiles over `docker-default.json` and update the
   Source section above.
3. From the repository root, in a throwaway container:
   `docker run --rm -v "$PWD/containers/gateway:/w" -w /w node:24-alpine node seccomp/make.mjs`
4. Run `sh containers/gateway/checks/sandbox.sh <image>`: Docker's defaults must report **weak**, the profile
   **sealed**, and every check must pass.
