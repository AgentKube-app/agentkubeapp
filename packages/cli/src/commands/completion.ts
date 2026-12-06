// `aka completion bash|zsh|fish`: a shell completion script, and the hidden `aka __complete <words…>` it calls. Both are
// made from the one registry (COMMANDS in ../commands.ts), so completion never drifts from `aka help`: each command's
// words and --flags come from its usage string. `<agent>`, `<agentname>`, `<name>` after `agent` or `build`, `<project>`,
// `<slug>` and `<name>` after `project` complete live from the server (the agents and projects lists, cached 60 seconds in
// a temp file); signed out, offline or slow (2 seconds), they complete to nothing and print nothing.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import nodePath from 'node:path';
import { AgentKubeApp, configDir, configSessionStore, loadKey, readConfig, resolveBase } from '@agentkubeapp/core';
import { COMMANDS, type CommandInfo } from '../commands.js';
import type { Io } from '../cli.js';
import type { Ui } from '../ui/index.js';

export const SHELLS = ['bash', 'zsh', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];
export const COMPLETION_USAGE = 'Usage: aka completion bash|zsh|fish';
/** How long the live agents and projects lists are reused, and how long one may take. */
export const CACHE_MS = 60_000;
export const LOOKUP_TIMEOUT_MS = 2_000;
/** The options every command takes (as `aka help` lists them). */
const GLOBAL_USAGE = '[--base <url>] [--project <slug>] [--yes] [--plain] [--help]';

type Kind = 'agent' | 'project';
/** One position of a command's words: fixed words (one of), a live list (plus fixed words, as `<agent>|all`), or free. */
type Tok = { words: string[]; kind?: Kind; free?: boolean };
type Flag = { name: string; value?: Tok };
interface Spec { seq: Tok[]; flags: Flag[] }

const PURE = /^<([a-z][a-z-]*)>$/i;
const WORD = /^[a-z0-9][a-z0-9-]*$/i;

/** A token with `<…>` in it: a live list, or free text (a path, a message, `<provider>[/<model>]`). */
function placeholder(t: string, prev: string | undefined, path: string[]): Tok {
  const parts = t.split('|');
  if (!parts.every((p) => PURE.test(p) || WORD.test(p))) return { words: [], free: true };
  const names = parts.map((p) => PURE.exec(p)?.[1]).filter(Boolean) as string[];
  const fixed = parts.filter((p) => !PURE.test(p));
  const creates = path.includes('new') || path.includes('create');
  let kind: Kind | undefined;
  if (names.some((n) => n === 'agent' || n === 'agentname')) kind = 'agent';
  else if (names.some((n) => n === 'project' || n === 'slug')) kind = 'project';
  else if (names.includes('name') && (prev === 'agent' || prev === 'build') && !creates) kind = 'agent';
  else if (names.includes('name') && prev === 'project' && !creates) kind = 'project';
  return kind ? { words: fixed, kind } : { words: fixed, free: true };
}

/** The flags in a usage string: `--json`, or `--window 7d|30d|90d|all`, `--agent <name>` with what their value can be. */
function flagsOf(usage: string): Flag[] {
  const toks = usage.split(/\s+/);
  const out: Flag[] = [];
  toks.forEach((t, i) => {
    const m = /^[[(]*--([a-z][a-z-]*)(=.*)?[\])]*$/.exec(t);
    if (!m) return;
    const next = (toks[i + 1] ?? '').replace(/[\])]+$/, '');
    const closes = /[\])]$/.test(t);
    if (closes || !next || /^[-[|(]/.test(next) || next === '·') { out.push({ name: m[1] }); return; }
    out.push({ name: m[1], value: next.includes('<') ? placeholder(next, m[1], []) : next.split('|').every((p) => WORD.test(p)) ? { words: next.split('|') } : { words: [], free: true } });
  });
  return out;
}

/** A command's words as positions, from its usage: `aka project <name> repo [--json]` → project, <project>, repo. */
export function specOf(c: Pick<CommandInfo, 'usage'>): Spec {
  const first = c.usage.split(' | aka ')[0];
  const toks = first.split(/\s+/).slice(1); // after `aka`
  const seq: Tok[] = [];
  const path: string[] = [];
  for (const t of toks) {
    if (!t || /^[-["'(·|]/.test(t)) break;
    if (t.includes('<')) { seq.push(placeholder(t, path[path.length - 1], path)); continue; }
    const words = t.split('|');
    if (!words.every((w) => WORD.test(w))) break;
    seq.push({ words });
    if (words.length === 1) path.push(t);
  }
  return { seq, flags: flagsOf(c.usage) };
}

const specs = (commands: CommandInfo[]) => commands.map(specOf);
/** The first words of the commands: what an empty line completes to (besides agent names), and what the scripts carry. */
export const firstWords = (commands: CommandInfo[] = COMMANDS) => [...new Set(specs(commands).flatMap((s) => (s.seq[0] && !s.seq[0].kind && !s.seq[0].free ? s.seq[0].words : [])))];

/** Does a spec's first n positions take these words? Loosely: a placeholder takes any word. */
const loose = (s: Spec, pos: string[], n: number) => s.seq.length >= n && pos.slice(0, n).every((w, i) => (s.seq[i].kind || s.seq[i].free ? true : s.seq[i].words.includes(w)));
/** Strictly: a placeholder does not take a word another command has fixed there (`files` is never an agent's name). */
function strict(all: Spec[], s: Spec, pos: string[], n: number): boolean {
  if (!loose(s, pos, n)) return false;
  for (let i = 0; i < n; i++) {
    const t = s.seq[i];
    if (!(t.kind || t.free) || t.words.includes(pos[i])) continue;
    if (all.some((o) => loose(o, pos, i) && o.seq[i] && !o.seq[i].kind && !o.seq[i].free && o.seq[i].words.includes(pos[i]))) return false;
  }
  return true;
}

export type Lookup = (kind: Kind) => Promise<string[]>;

/** `aka __complete <words…>`: the candidates for the last word (the one being typed; '' for a new one), one per line. */
export async function completeWords(words: string[], lookup: Lookup, commands: CommandInfo[] = COMMANDS): Promise<string[]> {
  const all = specs(commands);
  const global = flagsOf(GLOBAL_USAGE);
  const cur = words.length ? words[words.length - 1] : '';
  const done = words.slice(0, -1);
  const flagSpec = (name: string) => [...all.flatMap((s) => s.flags), ...global].find((f) => f.name === name && f.value);
  // the positional words typed so far (flags and their values left out)
  const pos: string[] = [];
  for (let i = 0; i < done.length; i++) {
    const w = done[i];
    if (w.startsWith('-')) { if (!w.includes('=') && flagSpec(w.replace(/^--/, '')) && i + 1 < done.length) i++; continue; }
    pos.push(w);
  }
  const fill = async (toks: Tok[]) => {
    const out = toks.flatMap((t) => t.words);
    for (const kind of new Set(toks.map((t) => t.kind).filter(Boolean) as Kind[])) out.push(...(await lookup(kind)));
    return out;
  };
  let cands: string[];
  const prev = done[done.length - 1];
  const valueOf = prev && /^--[a-z-]+$/.test(prev) ? flagSpec(prev.slice(2)) : undefined;
  if (valueOf && !cur.startsWith('-')) cands = await fill([valueOf.value!]);
  else if (cur.startsWith('-')) {
    const n = pos.length;
    const fits = all.filter((s) => s.seq.length <= n && strict(all, s, pos, s.seq.length));
    const longest = Math.max(-1, ...fits.map((s) => s.seq.length));
    const best = fits.filter((s) => s.seq.length === longest);
    cands = [...best.flatMap((s) => s.flags), ...global].map((f) => `--${f.name}`);
  } else {
    const n = pos.length;
    cands = await fill(all.filter((s) => s.seq.length > n && strict(all, s, pos, n)).map((s) => s.seq[n]));
  }
  return [...new Set(cands)].filter((c) => c.startsWith(cur));
}

/** The live lists: the agents and projects lists (as `aka agents --json` / `aka projects --json`), cached 60 seconds in a
 *  temp file per user, server, organization and project; nothing when signed out, offline or slow. */
export function liveLookup(io: Pick<Io, 'env' | 'fetch'>, words: string[], now = () => Date.now()): Lookup {
  const opt = (name: string) => { const i = words.findIndex((w) => w === `--${name}` || w.startsWith(`--${name}=`)); return i < 0 ? undefined : words[i].includes('=') ? words[i].split('=').slice(1).join('=') : words[i + 1]; };
  return async (kind) => {
    try {
      const dir = configDir(io.env);
      const cfg = readConfig(dir);
      if (!cfg.token) return [];
      const base = resolveBase({ flag: opt('base'), env: io.env, config: cfg });
      const project = opt('project') ?? cfg.project;
      let uid = 'u'; try { uid = String(userInfo().uid); } catch { /* none */ }
      const key = createHash('sha256').update(JSON.stringify([dir, base, cfg.org, project, kind])).digest('hex').slice(0, 16);
      const file = nodePath.join(tmpdir(), `aka-complete-${uid}-${key}.json`);
      try {
        const c = JSON.parse(readFileSync(file, 'utf8')) as { at: number; names: string[] };
        if (now() - c.at < CACHE_MS && Array.isArray(c.names)) return c.names;
      } catch { /* none yet */ }
      const api = new AgentKubeApp({ channel: 'cli', base, token: cfg.token, privateKey: loadKey(dir), project, fetch: io.fetch, session: configSessionStore(dir) });
      const call = kind === 'agent'
        ? api.agents().then((l) => l.map((a) => String(a.name ?? '')))
        : api.projects().then((r) => (r.projects ?? []).map((p) => String(p.slug ?? p.name ?? '')));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), LOOKUP_TIMEOUT_MS); timer.unref?.(); });
      const names = await Promise.race([call.catch(() => null), late]);
      clearTimeout(timer);
      if (!names) return [];
      const clean = names.filter((n) => n && !/\s/.test(n));
      try { const tmp = `${file}.${process.pid}`; writeFileSync(tmp, JSON.stringify({ at: now(), names: clean }), { mode: 0o600 }); renameSync(tmp, file); } catch { /* no cache */ }
      return clean;
    } catch { return []; }
  };
}

/** `aka __complete <words…>`: never fails and never writes to stderr. */
export async function completeCommand(words: string[], io: Io, lookup: Lookup = liveLookup(io, words)): Promise<number> {
  try { const c = await completeWords(words, lookup); if (c.length) io.out(`${c.join('\n')}\n`); } catch { /* quiet */ }
  return 0;
}

/** The completion script for a shell. Each one asks `aka __complete` (stdin from /dev/null, errors dropped) and falls back
 *  to the first words it carries when `aka` gives nothing for the first word. */
export function completionScript(shell: Shell, commands: CommandInfo[] = COMMANDS): string {
  const first = firstWords(commands).join(' ');
  if (shell === 'bash') return `# aka shell completion for bash. Install: add  source <(aka completion bash)  to ~/.bashrc
_aka_commands='${first}'
_aka() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" out
  out=$(aka __complete "\${COMP_WORDS[@]:1:COMP_CWORD}" </dev/null 2>/dev/null)
  if [ -z "$out" ] && [ "$COMP_CWORD" -eq 1 ]; then out=$(printf '%s\\n' $_aka_commands); fi
  local IFS=$'\\n'
  COMPREPLY=($(compgen -W "$out" -- "$cur"))
}
complete -o default -F _aka aka agentkubeapp
`;
  if (shell === 'zsh') return `#compdef aka agentkubeapp
# aka shell completion for zsh. Install: aka completion zsh > ~/.zfunc/_aka (with fpath+=(~/.zfunc); autoload -U compinit; compinit in ~/.zshrc)
typeset -g _aka_commands='${first}'
_aka() {
  local -a cands
  cands=(\${(f)"$(aka __complete "\${(@)words[2,CURRENT]}" </dev/null 2>/dev/null)"})
  if (( \${#cands} == 0 && CURRENT == 2 )); then cands=(\${=_aka_commands}); fi
  if (( \${#cands} == 0 )); then _default; return; fi
  compadd -a cands
}
if [[ "\${funcstack[1]}" == "_aka" ]]; then _aka "$@"; else compdef _aka aka agentkubeapp; fi
`;
  return `# aka shell completion for fish. Install: aka completion fish > ~/.config/fish/completions/aka.fish
function __fish_aka_complete
    set -l tokens (commandline -opc)
    set -e tokens[1]
    set -l cur (commandline -ct)
    aka __complete $tokens "$cur" </dev/null 2>/dev/null
end
complete -c aka -f -n 'test (count (commandline -opc)) -eq 1' -a '${first}'
complete -c aka -f -a '(__fish_aka_complete)'
complete -c agentkubeapp -w aka
`;
}

/** `aka completion bash|zsh|fish`. */
export function completion(shell: string | undefined, io: Io, ui: Ui): number {
  if (!shell || !(SHELLS as readonly string[]).includes(shell)) { io.err(`${ui.fail(COMPLETION_USAGE)}\n`); return 2; }
  io.out(completionScript(shell as Shell));
  return 0;
}
