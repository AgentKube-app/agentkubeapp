// One grammar for the CLI: area or thing, then which one, then the verb (`aka agent <name> run`, `aka project new <name>`,
// `aka inbox approve <id>`). The forms people type are translated here, in one place, to the routes the commands already
// have; nothing below changes. The older forms (`aka <agent> run`, `aka build <name>`, `aka new project`, `aka approve <id>`
// …) are refused with the new form, never run, since nothing was published with them.

import { CLI_FORM } from '@agentkubeapp/core';

/** What can follow `aka agent <name>`. */
export const AGENT_VERBS = ['show', 'chat', 'run', 'edit', 'delete', 'steps', 'check', 'packages', 'knowledge', 'memory', 'schedules', 'test', 'deploy', 'promote', 'rollback', 'golive', 'publish', 'chat-setup', 'a2a'] as const;
/** Verbs the commands below take with the agent's name first (`<agent> <verb>`). */
const NAME_FIRST = new Set(['show', 'chat', 'run', 'delete', 'steps', 'check', 'packages', 'knowledge', 'memory', 'schedules', 'chat-setup', 'a2a']);
/** Verbs the commands below take as `<verb> <agent>`. */
const VERB_FIRST: Record<string, string> = { edit: 'build', test: 'test', deploy: 'deploy', promote: 'promote', rollback: 'rollback', golive: 'golive', publish: 'publish' };
/** Words an agent can't be called, so `aka agent <name>` never reads as a verb. */
export const RESERVED_AGENT_NAMES: ReadonlySet<string> = new Set(['new', 'list', 'help', ...AGENT_VERBS]);

export class GrammarError extends Error {}

/** How a command is written, for every hint the CLI prints ("Next: aka agent support chat"): the shared CLI_FORM, so the
 *  builder and the console write commands the same way. With the translation below, the one place a form changes. */
export const form = CLI_FORM;

const hint = (now: string) => new GrammarError(`That form is gone. Use: ${now}`);

/**
 * Translate the words people type to the routes the commands take. `firstWords`: the first word of every command in the
 * list (so `aka <agent> <verb>` is told apart from a command). Throws GrammarError for an old form, with the new form.
 */
export function translate(words: string[], firstWords: ReadonlySet<string>): string[] {
  const [w0, w1, w2, ...rest] = words;
  if (!w0) return words;
  // ---- the new forms --------------------------------------------------------------------------------------------------
  if (w0 === 'agent') {
    if (!w1 || w1 === 'list') return ['agents', ...words.slice(2)];
    if (w1 === 'new') return ['build', 'agent', ...words.slice(2)];
    if (!w2) return [w1, 'show'];
    if (w2 === 'schedules' && (rest[0] === 'pause' || rest[0] === 'resume')) return ['schedule', w1, ...rest];
    if (NAME_FIRST.has(w2)) return [w1, w2, ...rest];
    if (VERB_FIRST[w2]) return [VERB_FIRST[w2], w1, ...rest];
    throw new GrammarError(`aka agent ${w1} ${w2}: not an agent command. The agent commands are: ${AGENT_VERBS.join(', ')}.`);
  }
  if (w0 === 'project' && w1 === 'new') return ['new', 'project', ...words.slice(2)];
  if (w0 === 'inbox' && (w1 === 'pick' || w1 === 'approve' || w1 === 'changes')) return [w1, ...words.slice(2)];
  // ---- the old forms: refused with the new one -----------------------------------------------------------------------
  const tail = (from: number) => (words.slice(from).length ? ` ${words.slice(from).join(' ')}` : '');
  if (w0 === 'build') return fail(w1 === 'agent' ? `aka agent new${tail(2)}` : `aka agent new${tail(1)}  (or aka agent ${w1 ?? '<name>'} edit to change one)`);
  if (w0 === 'new' && w1 === 'project') return fail(`aka project new${tail(2)}`);
  if (w0 === 'pick' || w0 === 'approve' || w0 === 'changes') return fail(`aka inbox ${w0}${tail(1)}`);
  if (w0 === 'schedule') return fail(`aka agent ${w1 ?? '<name>'} schedules${tail(2)}`);
  if (w0 === 'test' || w0 === 'publish' || w0 === 'promote' || w0 === 'rollback') return fail(`aka agent ${w1 ?? '<name>'} ${w0}${tail(2)}`);
  if (w0 === 'deploy' && w1 && w1 !== 'all') return fail(`aka agent ${w1} deploy${tail(2)}`);
  if (w0 === 'golive' && w1 && !w1.startsWith('-') && w1 !== 'publish' && w1 !== 'unpublish') return fail(`aka agent ${w1} golive${tail(2)}`);
  if (!firstWords.has(w0) && w1 && NAME_FIRST.has(w1)) return fail(`aka agent ${w0} ${w1}${tail(2)}`);
  return words;
}

function fail(now: string): never { throw hint(now); }

/** `aka agent <name> chat` on a terminal opens the app (the logo box, the chat, the bar under the input), as `aka`
 *  alone does. Read through the grammar, so the screen follows the command's form wherever it is written. */
export function opensChatApp(argv: readonly string[], firstWords: ReadonlySet<string>): boolean {
  if (argv.some((a) => a === '--plain' || a === '--help' || a === '-h')) return false;
  try { return translate(argv.filter((a) => !a.startsWith('-')), firstWords)[1] === 'chat'; } catch { return false; }
}
