#!/bin/sh
# aka, run in a container. Put this file on your PATH as `aka`:
#   docker run --rm --entrypoint cat agentkubeapp/cli:0.2.0 /usr/local/share/aka/aka > ~/.local/bin/aka
#   chmod +x ~/.local/bin/aka
# Each run starts a fresh container with docker (or podman when docker is absent): the sign-in is kept in the named
# volume aka-home, the current folder is mounted at /work, and every argument is passed to aka.
# AKA_IMAGE picks another image; AGENTKUBEAPP_BASE, when set, is passed through. `aka login` and `aka signup` publish
# the sign-in port (47100, or AKA_LOGIN_PORT) on 127.0.0.1 while they wait.
set -e
image="${AKA_IMAGE:-agentkubeapp/cli:0.2.0}"
if command -v docker >/dev/null 2>&1; then engine=docker
elif command -v podman >/dev/null 2>&1; then engine=podman
else echo "aka: this needs docker or podman" >&2; exit 127
fi
# -t only on a terminal, so pipes and scripts work too.
tty=-i
if [ -t 0 ] && [ -t 1 ]; then tty=-it; fi
# login and signup: the browser comes back to http://127.0.0.1:<port>/callback, so that one port is published, on this
# machine's 127.0.0.1 only, while the sign-in waits. AKA_LOGIN_PORT picks another port (47100 unless set).
port=""
case "${1:-}" in
  login|signup)
    p="${AKA_LOGIN_PORT:-47100}"
    port="-p 127.0.0.1:$p:$p -e AGENTKUBEAPP_CALLBACK_PORT=$p" ;;
esac
base=""
if [ -n "${AGENTKUBEAPP_BASE:-}" ]; then base="-e AGENTKUBEAPP_BASE"; fi
# shellcheck disable=SC2086
exec "$engine" run --rm $tty $port $base -v aka-home:/home/aka -v "$PWD:/work" -w /work "$image" "$@"
