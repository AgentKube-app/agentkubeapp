#!/bin/sh
# The automatic dependency installer's Docker check (2-3a): deps-harness.ts (the connector's own Runner and SandboxManager)
# in a throwaway container of the dev image, sealed with our seccomp profile, the 200 MB file-size limit as shipped.
# Run from the repository root (agentkubeapp/) in a container that has the docker CLI, or anywhere with Docker:
#   sh containers/gateway/checks/deps.sh [dev image]        (default agentkubeapp/connector:dev)
# Needs network (OSV, registry.npmjs.org, api.nuget.org). Prints PASS / FAIL / INFO lines.
set -eu
IMAGE="${1:-agentkubeapp/connector:dev}"
OUT="${OUT:-$(mktemp -d)}"
node containers/gateway/checks/sandbox-bundle.mjs "$OUT/deps-check.mjs" deps-harness.ts
chmod 644 "$OUT/deps-check.mjs"
docker run --rm --memory 4g --security-opt "seccomp=$(pwd)/containers/gateway/seccomp.json" -v "$OUT/deps-check.mjs:/app/deps-check.mjs:ro" "$IMAGE" node /app/deps-check.mjs
