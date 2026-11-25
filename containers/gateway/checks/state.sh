#!/bin/sh
# the agent state folder's Docker check. Run from the agentkubeapp repository root; everything runs in
# throwaway containers (docker run --rm), nothing on the host:
#   sh containers/gateway/checks/state.sh [image]          (default agentkubeapp/connector:v3)
# It bundles state-harness.ts (the connector's own Runner and SandboxManager) and runs it in the image four times:
#   1. sealed (our seccomp profile, the image's own user): each agent sees only /data/state/<project>/<agent>;
#   2. --user 12345:0 (an arbitrary user id, not in the group tools): every tool run is refused, saying why;
#   3. the same with AGENTKUBEAPP_SANDBOX_SAME_UID=1: tools run as that user;
#   4. Docker's defaults (weak, the image's own user): tools keep their state as before.
set -eu
IMAGE="${1:-agentkubeapp/connector:v3}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node containers/gateway/checks/sandbox-bundle.mjs "$OUT/check.mjs" state-harness.ts
chmod 644 "$OUT/check.mjs"
STATUS=0
run() {
  label="$1"; shift
  echo "== $label =="
  docker run --rm --memory 2g "$@" -v "$OUT/check.mjs:/check/check.mjs:ro" "$IMAGE" node /check/check.mjs || STATUS=1
}
run "sealed: each agent's own state folder" -e EXPECT=sealed --security-opt "seccomp=$(pwd)/containers/gateway/seccomp.json"
run "an arbitrary user id: refused" -e EXPECT=refused --user 12345:0 --tmpfs /data:exec,mode=1777
run "an arbitrary user id with AGENTKUBEAPP_SANDBOX_SAME_UID=1" -e EXPECT=sameuid -e AGENTKUBEAPP_SANDBOX_SAME_UID=1 --user 12345:0 --tmpfs /data:exec,mode=1777
run "Docker defaults (weak)" -e EXPECT=weak
exit $STATUS
