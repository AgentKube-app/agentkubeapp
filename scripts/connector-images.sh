#!/usr/bin/env bash
# Build the customer MCP images: slim, standard (the default) and dev, each scanned
# for known vulnerabilities and given an SBOM. Run it weekly (security patches) and on every connector release.
#   scripts/connector-images.sh [version]      e.g. scripts/connector-images.sh 0.2.0
# Uses docker, or podman when CONTAINER=podman. Trivy, when installed, scans and writes the SBOMs; without it the images are
# built and the scan is skipped with a warning. It never pushes: publishing stays the founder's step.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="${1:-dev-$(date +%Y%m%d)}"
ENGINE="${CONTAINER:-docker}"
REPO="agentkubeapp/connector"
OUT="build/connector-images/${VERSION}"
mkdir -p "$OUT"

build() { # file tag [extra args...]
  local file="$1" tag="$2"; shift 2
  local ignore=()
  [ "$ENGINE" = podman ] && ignore=(--ignorefile "${file}.dockerignore")
  echo "== building ${tag} from ${file}"
  "$ENGINE" build --pull -f "$file" "${ignore[@]}" -t "$tag" "$@" .
}

build containers/gateway/Containerfile.slim "${REPO}:slim"
build containers/gateway/Containerfile "${REPO}:${VERSION}"
"$ENGINE" tag "${REPO}:${VERSION}" "${REPO}:latest"
build containers/gateway/Containerfile.dev "${REPO}:${VERSION}-dev" --build-arg "BASE=${REPO}:${VERSION}"
"$ENGINE" tag "${REPO}:${VERSION}-dev" "${REPO}:dev"

# Never root, in every tag.
for t in slim "${VERSION}" "${VERSION}-dev"; do
  user=$("$ENGINE" image inspect "${REPO}:${t}" --format '{{.Config.User}}')
  if [ "$user" != "1001" ]; then echo "FAIL: ${REPO}:${t} runs as '${user}', not 1001" >&2; exit 1; fi
done

# Use-case checks inside each image (docs/connector/images.md): every example the image is for must work.
for pair in "${VERSION}:standard" "${VERSION}-dev:dev"; do
  tag="${pair%%:*}"; which="${pair##*:}"
  echo "== use cases in ${REPO}:${tag}"
  "$ENGINE" run --rm -v "$PWD/containers/gateway/checks:/tests:ro" --entrypoint sh "${REPO}:${tag}" "/tests/usecases-${which}.sh" | tee "${OUT}/usecases-${tag}.txt"
  grep -q "ALL PASSED" "${OUT}/usecases-${tag}.txt" || { echo "FAIL: use cases in ${REPO}:${tag}" >&2; exit 1; }
done

if command -v trivy >/dev/null 2>&1; then
  for t in slim "${VERSION}" "${VERSION}-dev"; do
    echo "== scanning ${REPO}:${t}"
    trivy image --quiet --severity HIGH,CRITICAL --ignore-unfixed --exit-code 0 "${REPO}:${t}" | tee "${OUT}/scan-${t}.txt"
    trivy image --quiet --format cyclonedx --output "${OUT}/sbom-${t}.cdx.json" "${REPO}:${t}"
  done
else
  echo "WARNING: trivy is not installed; images built without a vulnerability scan or SBOM." >&2
fi

"$ENGINE" images "${REPO}" --format '{{.Repository}}:{{.Tag}}  {{.Size}}'
echo "Built ${REPO}:{slim,${VERSION},latest,${VERSION}-dev,dev}. Reports in ${OUT}. Not pushed."
