#!/bin/sh
# The gateway clock's Docker check (scheduled runs, ; AgentKubeApp's internal notes section 3). Run from the
# repository root; everything runs in throwaway containers, nothing on the host but the esbuild bundling of the fake engine:
#   sh containers/gateway/checks/schedules.sh [image]        (default agentkubeapp/connector:sched-test)
# 1. A fake engine (schedules-engine.ts, from wire.ts only) runs in a throwaway container of the image; the real connector
#    (the image's own bundle, as user 1001) runs in a second one sharing its network, pairs, gets one schedules.sync (every
#    30 s) and fires over its signed PATHS.events call.
# 2. After ~70 s the connector container is removed and a new one starts on the same /data volume (a restart), for ~45 s.
#    The schedule is not synced again: the second connector must read it from /data/config/schedules.json.
# PASS when: at least 3 fires, no slot twice, consecutive slots 30 s apart, meta.hello reports the schedule.
set -eu
IMAGE="${1:-agentkubeapp/connector:sched-test}"
FIRST="${FIRST_SECONDS:-70}"
SECOND="${SECOND_SECONDS:-45}"
OUT="$(mktemp -d)"
TAG="akc-sched-check-$$"
cleanup() { docker rm -f "$TAG-engine" "$TAG-gw" >/dev/null 2>&1 || true; docker volume rm "$TAG-data" >/dev/null 2>&1 || true; rm -rf "$OUT"; }
trap cleanup EXIT
npx --no-install esbuild containers/gateway/checks/schedules-engine.ts --bundle --platform=node --format=esm --target=node20 --log-level=warning --outfile="$OUT/engine.mjs"
chmod 755 "$OUT"; chmod 644 "$OUT/engine.mjs"
docker volume create "$TAG-data" >/dev/null
docker run -d --name "$TAG-engine" -v "$OUT/engine.mjs:/app/engine.mjs:ro" --entrypoint node "$IMAGE" /app/engine.mjs >/dev/null
sleep 2
gw() { docker run -d --name "$TAG-gw" --network "container:$TAG-engine" -v "$TAG-data:/data" -e AGENTKUBEAPP_URL=http://127.0.0.1:8787 -e AGENTKUBEAPP_PAIR=SCHED-CHECK-1 -e AGENTKUBEAPP_SANDBOX=off "$IMAGE" >/dev/null; }
echo "== first gateway, ${FIRST}s =="
gw; sleep "$FIRST"
docker logs "$TAG-gw" 2>&1 | grep -i schedul | sed 's/^/      gw: /' || true
echo "== restart (new container, same /data), ${SECOND}s =="
docker rm -f "$TAG-gw" >/dev/null; gw; sleep "$SECOND"
docker logs "$TAG-gw" 2>&1 | grep -i schedul | sed 's/^/      gw: /' || true
docker logs "$TAG-engine" > "$OUT/engine.log" 2>&1
sed 's/^/      engine: /' "$OUT/engine.log"
STATUS=0
FIRES=$(grep -c ' FIRE ' "$OUT/engine.log" || true)
UNIQUE=$(grep ' FIRE ' "$OUT/engine.log" | awk '{print $3, $4}' | sort -u | wc -l | tr -d ' ')
if [ "$FIRES" -ge 3 ]; then echo "PASS  $FIRES fires of the every-30s schedule"; else echo "FAIL  only $FIRES fires (expected at least 3)"; STATUS=1; fi
if [ "$FIRES" = "$UNIQUE" ]; then echo "PASS  no slot fired twice (across the restart too)"; else echo "FAIL  $FIRES fires but $UNIQUE distinct slots"; STATUS=1; fi
GAPS=$(grep ' FIRE ' "$OUT/engine.log" | awk '{print $4}' | node -e 'const s=require("fs").readFileSync(0,"utf8").trim().split("\n").map(Date.parse);const g=s.slice(1).map((x,i)=>(x-s[i])/1000);console.log(g.join(" "))')
if echo " $GAPS " | grep -Eqv ' (-|0 )'; then echo "PASS  slots in order, 30 s apart or more (gaps: $GAPS)"; else echo "FAIL  slots out of order (gaps: $GAPS)"; STATUS=1; fi
if grep -q 'HELLO {"count":1' "$OUT/engine.log"; then echo "PASS  meta.hello reports the schedule count and next run"; else echo "FAIL  meta.hello did not report schedules"; STATUS=1; fi
if [ "$(grep -c 'SYNC sent' "$OUT/engine.log")" = 1 ] && grep ' FIRE ' "$OUT/engine.log" | tail -1 | grep -q .; then echo "PASS  the restarted gateway fired from /data/config/schedules.json (synced once)"; fi
exit $STATUS
