#!/bin/sh
# The one-line installer for the AgentKubeApp CLI (`aka`), for the current user. No root, no sudo.
#
#   curl -fsSL https://agentkube.app/install.sh | sh
#
# 1. Node.js: checks for Node.js 20 or later. It never installs Node.js.
# 2. AgentKubeApp CLI: installs the published npm package `agentkubeapp` (the latest release, or $AKA_VERSION) into a
#    user-owned npm prefix ($NPM_PREFIX, else ~/.npm-global). The same files as on npm, with provenance; no build.
# 3. Ready: adds the prefix's bin folder to your shell profile, once, and offers Tab completion (bash, zsh, fish).
#
# Safe to run again: it updates aka to the latest release (or to $AKA_VERSION). An older install that was built from
# source (~/.agentkubeapp/src) is replaced.
# Environment: AKA_VERSION (a version such as 0.1.0, or a tag; default latest), NPM_PREFIX, NO_COLOR. npm's own
# settings apply too, such as NPM_CONFIG_REGISTRY.
# To build from source instead, clone the repository and run scripts/install-cli.sh.
# The whole script is one function called on the last line, so a partly downloaded copy never runs.
set -eu

aka_install() {
  home=${HOME:?HOME is not set}
  base="$home/.agentkubeapp"
  src="$base/src"
  log="$base/install.log"
  want=${AKA_VERSION:-latest}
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
  printf '%s   %s▄▀█ %s█▀▀ %s█▀▀ %s█▄ █ %s▀█▀ %s█▄▀ %s█ █ %s█▄▄ %s█▀▀ %s  %s▄▀█ %s█▀█ %s█▀█%s        %sv0.2.0%s   %s\n' \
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
  case "$want" in ''|-*|*[!A-Za-z0-9.+-]*) fail "AKA_VERSION is not a version or tag: $want" ;; esac
  mkdir -p "$base" || fail "Cannot create $(tilde "$base")."
  mkdir -p "$prefix" || fail "Cannot create $(tilde "$prefix"). Set NPM_PREFIX to a folder you own."
  [ -w "$prefix" ] || fail "$(tilde "$prefix") is not writable. Set NPM_PREFIX to a folder you own."
  pkg="$prefix/lib/node_modules/agentkubeapp"
  # An older install built from source is a link into ~/.agentkubeapp/src: remove the link and that copy first.
  if [ -L "$pkg" ]; then
    rm -f "$pkg" "$bin/aka" "$bin/agentkubeapp" || fail "Cannot remove the previous install in $(tilde "$prefix")."
  fi
  rm -rf "$src" || fail "Cannot remove the previous copy in $(tilde "$src")."
  # npm's output goes to the log; stdin is /dev/null so nothing reads the rest of this script from the pipe. The prefix
  # is given for this one command only (in its environment), so no npm config, user or global, is changed.
  if ! NPM_CONFIG_PREFIX="$prefix" npm install --global --no-fund --no-audit --no-update-notifier "agentkubeapp@$want" >"$log" 2>&1 </dev/null; then
    tail -n 20 "$log" >&2 || true
    fail "Installing agentkubeapp@$want from npm failed. The full log is in $(tilde "$log")."
  fi
  [ -x "$bin/aka" ] || fail "aka was not installed into $(tilde "$bin"). The full log is in $(tilde "$log")."
  ver=$(node -p "require(process.argv[1]).version" "$pkg/package.json" 2>/dev/null </dev/null) || ver=''
  ok "Installed aka${ver:+ $ver} in $(tilde "$bin")"

  # ---- [3/3] Ready ----------------------------------------------------------------------------------------------------
  step 3/3 'Ready'
  # shellcheck disable=SC2016 # $PATH is written to the profile as is, for the shell to expand there
  line=$(printf 'export PATH="%s:$PATH"' "$bin")
  case "${SHELL:-}" in
    */zsh) profile="$home/.zshrc" ;;
    */bash) if [ "$(uname -s 2>/dev/null)" = Darwin ]; then profile="$home/.bash_profile"; else profile="$home/.bashrc"; fi ;;
    # fish never reads ~/.profile: it gets its own file in conf.d, which every fish shell reads at start.
    */fish) profile="$home/.config/fish/conf.d/aka.fish"; line=$(printf 'fish_add_path "%s"' "$bin") ;;
    *) profile="$home/.profile" ;;
  esac
  if [ -f "$profile" ] && grep -qF "$line" "$profile"; then
    ok "aka is already on your PATH in $(tilde "$profile")"
  else
    { mkdir -p "${profile%/*}" && printf '\n# AgentKubeApp CLI (aka)\n%s\n' "$line" >>"$profile"; } \
      || fail "Cannot write to $(tilde "$profile"). Add this line to your shell profile: $line"
    ok "Added aka to your PATH in $(tilde "$profile") (open a new terminal)"
  fi

  # Tab completion: asked once, yes by default, only when someone is at a terminal (piped from curl, the question goes
  # to /dev/tty); with nobody to ask it is skipped. bash and zsh get one line in the same profile; fish reads its own
  # completions folder, so the script is written there.
  comp_file=''; comp_line=''
  case "${SHELL:-}" in
    */zsh) comp_file=$profile
      # shellcheck disable=SC2016 # written to the profile as is, for zsh to run there
      comp_line='(( $+functions[compdef] )) || { autoload -Uz compinit && compinit; }; source <(aka completion zsh)' ;;
    */bash) comp_file=$profile; comp_line='source <(aka completion bash)' ;;
    */fish) comp_file="$home/.config/fish/completions/aka.fish" ;;
  esac
  if [ -n "$comp_file" ]; then
    if { [ -n "$comp_line" ] && grep -qF "$comp_line" "$comp_file" 2>/dev/null; } || { [ -z "$comp_line" ] && [ -f "$comp_file" ]; }; then
      ok "Tab completion is already on in $(tilde "$comp_file")"
    elif [ -t 1 ] && { : </dev/tty; } 2>/dev/null; then
      printf '  Turn on Tab completion for aka commands and agent names? [Y/n] '
      answer=''; read -r answer </dev/tty || answer=n
      case "$answer" in
        ''|[Yy]|[Yy][Ee][Ss])
          if [ -n "$comp_line" ]; then
            { printf '# AgentKubeApp CLI (aka) Tab completion\n%s\n' "$comp_line"; } >>"$comp_file" \
              || fail "Cannot write to $(tilde "$comp_file"). Add this line to it: $comp_line"
          else
            mkdir -p "${comp_file%/*}" && "$bin/aka" completion fish >"$comp_file" </dev/null \
              || fail "Cannot write $(tilde "$comp_file"). Run: aka completion fish > $(tilde "$comp_file")"
          fi
          ok "Turned on Tab completion in $(tilde "$comp_file") (open a new terminal)" ;;
        *) ok 'Tab completion skipped (see aka help completion)' ;;
      esac
    fi
  fi
  printf '\n  Type %saka%s to start.\n\n' "$B" "$R"
}

aka_install "$@"
