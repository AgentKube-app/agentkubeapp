#!/bin/sh
# a command tool's helper script in the sandbox, sealed and weak (helper-harness.ts). Run from the agentkubeapp
# repository root; everything runs in throwaway containers (docker run --rm), nothing on the host:
#   sh containers/gateway/checks/helper.sh [image]          (default agentkubeapp/connector:v3)
set -eu
IMAGE="${1:-agentkubeapp/connector:v3}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node containers/gateway/checks/sandbox-bundle.mjs "$OUT/check.mjs" helper-harness.ts
chmod 644 "$OUT/check.mjs"
STATUS=0
run() {
  label="$1"; shift
  echo "== $label =="
  docker run --rm --memory 2g "$@" -v "$OUT/check.mjs:/check/check.mjs:ro" "$IMAGE" node /check/check.mjs || STATUS=1
}
run "sealed (our seccomp profile)" --security-opt "seccomp=$(pwd)/containers/gateway/seccomp.json"
run "Docker defaults (weak)"
exit $STATUS
