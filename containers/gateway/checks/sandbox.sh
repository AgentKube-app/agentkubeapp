#!/bin/sh
# The conversation sandbox's Docker check (item 6a, AgentKubeApp's internal notes). Run from the repository
# root, on the Mac or any Docker host; everything runs in throwaway containers (docker run --rm), nothing on the host:
#   sh containers/gateway/checks/sandbox.sh [image]        (default agentkubeapp/gateway:item6-test)
# It bundles sandbox-harness.ts (the connector's own Runner and SandboxManager) and runs it in the image:
#   1. Docker's defaults: the default seccomp profile refuses user namespaces, so bubblewrap cannot start: weak isolation
#      (each open sandbox runs as a user of its own from the pool 20000-20999, the same limits and proxy; F5 D);
#   2. --security-opt seccomp=containers/gateway/seccomp.json, our profile (Docker's default plus what bubblewrap needs;
#      F5 C): user namespaces allowed, so each conversation is sealed in bubblewrap.
#   CLOUD=1 adds the hosts where akc-drop cannot switch users (TP12, TP13; docs/connector/sandbox.md):
#   3. our profile + --security-opt no-new-privileges (what Cloud Run enforces): sealed in a user namespace (sealed-userns);
#   4. our profile + --cap-drop ALL: sealed-userns;
#   5. Docker's defaults + no-new-privileges: no user namespaces either, so every tool run is refused (refused);
#   6. as 5 with AGENTKUBEAPP_SANDBOX_SAME_UID=1: tools run as the gateway's own user, as opted in (same-uid).
# UNCONFINED=1 adds a run with seccomp=unconfined (sealed too), for comparison.
# Each prints PASS / FAIL / INFO lines. Needs network (OSV, npm and PyPI for ms@2.1.3 and six==1.17.0; example.com).
set -eu
IMAGE="${1:-agentkubeapp/gateway:item6-test}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node containers/gateway/checks/sandbox-bundle.mjs "$OUT/check.mjs"
chmod 644 "$OUT/check.mjs"
STATUS=0
PROFILE="$(pwd)/containers/gateway/seccomp.json"
run() {
  label="$1"; expect="$2"; mode="$3"; shift 3
  echo "== $label (expect $expect, $mode) =="
  docker run --rm --memory 3g "$@" -e EXPECT_ISOLATION="$expect" -e EXPECT_MODE="$mode" -v "$OUT/check.mjs:/app/check.mjs:ro" "$IMAGE" node /app/check.mjs || STATUS=1
}
run "Docker defaults" weak weak
run "seccomp=containers/gateway/seccomp.json" sealed sealed --security-opt "seccomp=$PROFILE"
if [ "${CLOUD:-}" = 1 ]; then
  run "our profile, no-new-privileges" sealed sealed-userns --security-opt "seccomp=$PROFILE" --security-opt no-new-privileges
  run "our profile, --cap-drop ALL" sealed sealed-userns --security-opt "seccomp=$PROFILE" --cap-drop ALL
  run "Docker defaults, no-new-privileges" weak refused --security-opt no-new-privileges
  run "Docker defaults, no-new-privileges, AGENTKUBEAPP_SANDBOX_SAME_UID=1" weak same-uid --security-opt no-new-privileges -e AGENTKUBEAPP_SANDBOX_SAME_UID=1
fi
if [ "${UNCONFINED:-}" = 1 ]; then run "seccomp=unconfined" sealed sealed --security-opt seccomp=unconfined; fi
exit $STATUS
