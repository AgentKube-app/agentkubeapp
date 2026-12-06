#!/bin/sh
# The one-line installer for the AgentKubeApp CLI (`aka`), for the current user. No root, no sudo.
#
#   curl -fsSL https://agentkube.app/install.sh | sh
#
# 1. Node.js: checks for Node.js 20 or later. It never installs Node.js.
# 2. AgentKubeApp CLI: downloads this repository as a tarball into ~/.agentkubeapp/src and runs scripts/install-cli.sh
#    from it, which builds the CLI and links it into a user-owned npm prefix ($NPM_PREFIX, else ~/.npm-global).
# 3. Ready: adds the prefix's bin folder to your shell profile, once.
#
# Safe to run again: it replaces ~/.agentkubeapp/src with the latest copy and rebuilds in place.
# Environment: AKA_REPO_TARBALL (the tarball's address, for testing), NPM_PREFIX, NO_COLOR.
# The whole script is one function called on the last line, so a partly downloaded copy never runs.
set -eu

AKA_DEFAULT_TARBALL='https://codeload.github.com/AgentKube-app/agentkubeapp/tar.gz/refs/heads/main'

aka_install() {
  home=${HOME:?HOME is not set}
  base="$home/.agentkubeapp"
  src="$base/src"
  log="$base/install.log"
  tarball=${AKA_REPO_TARBALL:-$AKA_DEFAULT_TARBALL}
  prefix=${NPM_PREFIX:-"$home/.npm-global"}
  bin="$prefix/bin"

  # ---- colour: only on a terminal, and never with NO_COLOR ------------------------------------------------------------
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != "dumb" ]; then
    e=$(printf '\033')
    R="${e}[0m"; G="${e}[90m"; W="${e}[1;97m"; OK="${e}[32m"; BAD="${e}[31m"
    case "${COLORTERM:-}" in
      truecolor|24bit)
        B="${e}[38;2;127;156;240m"
        # The letters' sweep, blue through violet to pink, one colour per letter (13: AGENTKUBE.APP).
        L1="${e}[38;2;127;156;240m"; L2="${e}[38;2;134;153;242m"; L3="${e}[38;2;140;150;243m"; L4="${e}[38;2;147;148;245m"
        L5="${e}[38;2;154;145;247m"; L6="${e}[38;2;160;142;248m"; L7="${e}[38;2;167;139;250m"; L8="${e}[38;2;180;135;239m"
        L9="${e}[38;2;193;131;227m"; L10="${e}[38;2;206;127;216m"; L11="${e}[38;2;218;122;205m"; L12="${e}[38;2;231;118;193m"
        L13="${e}[38;2;244;114;182m" ;;
      *)
        # 16 colours: a single blue.
        B="${e}[94m"; L1=$B; L2=$B; L3=$B; L4=$B; L5=$B; L6=$B; L7=$B; L8=$B; L9=$B; L10=$B; L11=$B; L12=$B; L13=$B ;;
    esac
  else
    R=''; G=''; W=''; OK=''; BAD=''; B=''
    L1=''; L2=''; L3=''; L4=''; L5=''; L6=''; L7=''; L8=''; L9=''; L10=''; L11=''; L12=''; L13=''
  fi

  # shellcheck disable=SC2088 # the ~ is only shown to the person, never expanded
  tilde() { case "$1" in "$home"/*) printf '~/%s' "${1#"$home"/}" ;; *) printf '%s' "$1" ;; esac; }
  step() { printf '%s[%s]%s %s%s%s\n' "$B" "$1" "$R" "$W" "$2" "$R"; }
  ok() { printf '  %s✓%s %s\n' "$OK" "$R" "$1"; }
  fail() { printf '  %s✗%s %s\n' "$BAD" "$R" "$1" >&2; exit 1; }

  # ---- the brand header, install form ---------------------------------------------------------------------------------
  v="$B│$R"
  printf '\n'
  printf '%s╭──────────────────────────────────────────────────────────────────────╮%s\n' "$B" "$R"
  printf '%s                                                                      %s\n' "$v" "$v"
  printf '%s   %s▄▀█ %s█▀▀ %s█▀▀ %s█▄ █ %s▀█▀ %s█▄▀ %s█ █ %s█▄▄ %s█▀▀ %s  %s▄▀█ %s█▀█ %s█▀█%s        %sv0.1.0%s   %s\n' \
    "$v" "$L1" "$L2" "$L3" "$L4" "$L5" "$L6" "$L7" "$L8" "$L9" "$L10" "$L11" "$L12" "$L13" "$R" "$G" "$R" "$v"
  printf '%s   %s█▀█ %s█▄█ %s██▄ %s█ ▀█ %s █  %s█ █ %s█▄█ %s█▄█ %s██▄ %s▄ %s█▀█ %s█▀▀ %s█▀▀%s                 %s\n' \
    "$v" "$L1" "$L2" "$L3" "$L4" "$L5" "$L6" "$L7" "$L8" "$L9" "$L10" "$L11" "$L12" "$L13" "$R" "$v"
  printf '%s   %sMake any application agentic%s                                       %s\n' "$v" "$G" "$R" "$v"
  printf '%s                                                                      %s\n' "$v" "$v"
  printf '%s   %sInstall the CLI%s %s· 3 steps%s                                          %s\n' "$v" "$W" "$R" "$G" "$R" "$v"
  printf '%s                                                                      %s\n' "$v" "$v"
  printf '%s╰──────────────────────────────────────────────────────────────────────╯%s\n' "$B" "$R"
  printf '\n'

  # ---- [1/3] Node.js --------------------------------------------------------------------------------------------------
  step 1/3 'Node.js'
  need_node='Node.js 20 or later is needed. Install it from https://nodejs.org, then run this again.'
  command -v node >/dev/null 2>&1 || fail "$need_node"
  nv=$(node -p 'process.versions.node' 2>/dev/null </dev/null) || fail "$need_node"
  major=${nv%%.*}
  case "$major" in ''|*[!0-9]*) fail "$need_node" ;; esac
  [ "$major" -ge 20 ] || fail "$need_node"
  command -v npm >/dev/null 2>&1 || fail 'npm is needed (it comes with Node.js). Install Node.js from https://nodejs.org, then run this again.'
  ok "Node.js $(printf '%s' "$nv" | cut -d. -f1-2) found"

  # ---- [2/3] AgentKubeApp CLI -----------------------------------------------------------------------------------------
  step 2/3 'AgentKubeApp CLI'
  mkdir -p "$base" || fail "Cannot create $(tilde "$base")."
  tmp=$(mktemp -d "$base/download.XXXXXX") || fail "Cannot create a folder in $(tilde "$base")."
  trap 'rm -rf "$tmp"' EXIT
  trap 'rm -rf "$tmp"; exit 1' INT TERM
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$tarball" -o "$tmp/src.tar.gz" </dev/null || fail "The download failed: $tarball"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$tmp/src.tar.gz" "$tarball" </dev/null || fail "The download failed: $tarball"
  else
    fail 'curl or wget is needed to download the CLI.'
  fi
  mkdir "$tmp/src"
  tar -xzf "$tmp/src.tar.gz" -C "$tmp/src" --strip-components=1 </dev/null || fail "The download is not a readable tarball: $tarball"
  [ -f "$tmp/src/scripts/install-cli.sh" ] || fail "The download has no scripts/install-cli.sh: $tarball"
  # Replace the previous copy only once the new one is complete.
  rm -rf "$src" || fail "Cannot remove the previous copy in $(tilde "$src")."
  mv "$tmp/src" "$src" || fail "Cannot move the new copy to $(tilde "$src")."
  # The build's own output goes to the log; stdin is /dev/null so nothing reads the rest of this script from the pipe.
  if ! NPM_PREFIX="$prefix" sh "$src/scripts/install-cli.sh" >"$log" 2>&1 </dev/null; then
    tail -n 20 "$log" >&2 || true
    fail "The build failed. The full log is in $(tilde "$log")."
  fi
  [ -x "$bin/aka" ] || fail "aka was not linked into $(tilde "$bin"). The full log is in $(tilde "$log")."
  ver=$(node -p "require(process.argv[1]).version" "$src/packages/cli/package.json" 2>/dev/null </dev/null) || ver=''
  ok "Installed aka${ver:+ $ver} in $(tilde "$bin")"

  # ---- [3/3] Ready ----------------------------------------------------------------------------------------------------
  step 3/3 'Ready'
  case "${SHELL:-}" in
    */zsh) profile="$home/.zshrc" ;;
    */bash) if [ "$(uname -s 2>/dev/null)" = Darwin ]; then profile="$home/.bash_profile"; else profile="$home/.bashrc"; fi ;;
    *) profile="$home/.profile" ;;
  esac
  # shellcheck disable=SC2016 # $PATH is written to the profile as is, for the shell to expand there
  line=$(printf 'export PATH="%s:$PATH"' "$bin")
  if [ -f "$profile" ] && grep -qF "$line" "$profile"; then
    ok "aka is already on your PATH in $(tilde "$profile")"
  else
    { printf '\n# AgentKubeApp CLI (aka)\n%s\n' "$line"; } >>"$profile" || fail "Cannot write to $(tilde "$profile"). Add this line to your shell profile: $line"
    ok "Added aka to your PATH in $(tilde "$profile") (open a new terminal)"
  fi
  printf '\n  Type %saka%s to start.\n\n' "$B" "$R"
}

aka_install "$@"
