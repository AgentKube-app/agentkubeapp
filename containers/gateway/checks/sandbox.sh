#!/bin/sh
# The conversation sandbox's Docker check (item 6a, AgentKubeApp's internal notes). Run from the repository
# root, on the Mac or any Docker host; everything runs in throwaway containers (docker run --rm), nothing on the host:
#   sh containers/gateway/checks/sandbox.sh [image]        (default agentkubeapp/connector:item6-test)
# It bundles sandbox-harness.ts (the connector's own Runner and SandboxManager) and runs it in the image twice:
#   1. Docker's defaults: the default seccomp profile refuses user namespaces, so bubblewrap cannot start: weak isolation
#      (each open sandbox runs as a user of its own from the pool 20000-20999, the same limits and proxy; F5 D);
#   2. --security-opt seccomp=containers/gateway/seccomp.json, our profile (Docker's default plus what bubblewrap needs;
#      F5 C): user namespaces allowed, so each conversation is sealed in bubblewrap.
# UNCONFINED=1 adds a third run with seccomp=unconfined (sealed too), for comparison.
# Each prints PASS / FAIL / INFO lines. Needs network (OSV, npm and PyPI for ms@2.1.3 and six==1.17.0; example.com).
set -eu
IMAGE="${1:-agentkubeapp/connector:item6-test}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node containers/gateway/checks/sandbox-bundle.mjs "$OUT/check.mjs"
chmod 644 "$OUT/check.mjs"
STATUS=0
run() {
  label="$1"; expect="$2"; shift 2
  echo "== $label (expect $expect) =="
  docker run --rm --memory 3g "$@" -e EXPECT_ISOLATION="$expect" -v "$OUT/check.mjs:/app/check.mjs:ro" "$IMAGE" node /app/check.mjs || STATUS=1
}
run "Docker defaults" weak
run "seccomp=containers/gateway/seccomp.json" sealed --security-opt "seccomp=$(pwd)/containers/gateway/seccomp.json"
if [ "${UNCONFINED:-}" = 1 ]; then run "seccomp=unconfined" sealed --security-opt seccomp=unconfined; fi
exit $STATUS
