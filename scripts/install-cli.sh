#!/bin/sh
# Installs the AgentKubeApp CLI (`aka` and `agentkubeapp`) from this folder, for the current user. No root, no sudo.
#
#   sh scripts/install-cli.sh
#
# It checks Node 20 or later, runs `npm ci` and `npm run build`, then links the CLI into a user-owned npm prefix:
# $NPM_PREFIX if set, else ~/.npm-global. The global npm prefix is never changed. At the end it prints the one
# `export PATH=...` line to add to your shell profile.
set -eu

die() { printf 'install-cli: %s\n' "$1" >&2; exit 1; }

if [ "$(id -u)" = "0" ]; then
  printf 'install-cli: running as root is not needed; this installs for the current user only.\n' >&2
fi

command -v node >/dev/null 2>&1 || die "Node.js 20 or later is needed: https://nodejs.org"
command -v npm >/dev/null 2>&1 || die "npm is needed (it comes with Node.js)."
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 20 ] 2>/dev/null || die "Node.js 20 or later is needed; this is $(node -v)."

root=$(cd "$(dirname "$0")/.." && pwd)
prefix=${NPM_PREFIX:-"$HOME/.npm-global"}
mkdir -p "$prefix" || die "cannot create $prefix"
[ -w "$prefix" ] || die "$prefix is not writable by $(id -un); set NPM_PREFIX to a folder you own."

cd "$root"
npm ci
npm run build
# A fresh build writes bin.js without the execute bit, and `npm link` only sets it when it makes the link, so a re-run
# over a new copy of the source (the one-line installer does this) would leave aka unrunnable.
chmod +x packages/cli/dist/bin.js
# The prefix is given for this one command only (in its environment), so no npm config, user or global, is changed.
NPM_CONFIG_PREFIX="$prefix" npm link -w packages/cli

bin="$prefix/bin"
[ -x "$bin/aka" ] || die "aka was not linked into $bin"

printf '\nInstalled aka and agentkubeapp in %s.\n' "$bin"
# shellcheck disable=SC2016 # $PATH is printed as is, for the profile line
case ":${PATH}:" in
  *":$bin:"*) printf 'It is already on your PATH. Try: aka help\n' ;;
  *) printf 'Add this line to your shell profile (~/.profile, ~/.bashrc or ~/.zshrc), then run aka help:\n\n  export PATH="%s:$PATH"\n\n' "$bin" ;;
esac
