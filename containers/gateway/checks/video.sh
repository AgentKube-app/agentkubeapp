#!/bin/sh
# FX-RT (problem 8): the live encode check in the gateway image, as an arbitrary user (--user 12345:0, as rootless Podman
# and OpenShift run it; AGENTKUBEAPP_SANDBOX_SAME_UID=1 lets such a user run tools as itself). Run from the agentkubeapp repository root, with the connector bundle built from this checkout
# (npm run bundle -w @agentkubeapp/connector):
#   sh containers/gateway/checks/video.sh [image]          (default agentkubeapp/connector:v3)
# It runs video-harness.ts twice in throwaway containers: with the image's own supervisor (before the fix: the default
# x264 encode at 1080x1920 runs out of its data-size limit, sv-21) and with this checkout's (after: both encodes work).
# Needs network (PyPI for imageio-ffmpeg 0.5.1).
set -eu
IMAGE="${1:-agentkubeapp/connector:v3}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node containers/gateway/checks/sandbox-bundle.mjs "$OUT/check.mjs" video-harness.ts
cp packages/gateway/connector/bundle/connector.mjs "$OUT/connector-new.mjs"
chmod 644 "$OUT/check.mjs" "$OUT/connector-new.mjs"
STATUS=0
run() {
  label="$1"; shift
  echo "== $label =="
  docker run --rm --user 12345:0 -e AGENTKUBEAPP_SANDBOX_SAME_UID=1 --memory 3g --tmpfs /data:exec,mode=1777,size=1500m "$@" -v "$OUT:/check:ro" "$IMAGE" node /check/check.mjs || STATUS=1
}
run "before: the image's supervisor (data size = the call's 1024 MB)" -e EXPECT=fail -e SUPERVISOR=/app/connector.mjs
run "after: this checkout's supervisor (data size backstop 4096 MB, resident limit 1024 MB)" -e SUPERVISOR=/check/connector-new.mjs
exit $STATUS
