// Capability 11, Repository files: the Save dialog's diff (the console's Repository editor), one source for every harness:
// the console draws it as you type, the CLI prints it before asking. A plain line comparison: the common head and tail are
// kept, the lines between are removed and added (no reordering). Moved unchanged from the console's groups.ts.

/** One changed line: `- old` (del) or `+ new` (add). */
export interface DiffLine { t: string; kind: 'del' | 'add' }

/** The removed and added lines between `before` and `after`; none when they are the same. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length - 1;
  let eb = b.length - 1;
  while (ea >= s && eb >= s && a[ea] === b[eb]) { ea--; eb--; }
  return [...a.slice(s, ea + 1).map((t) => ({ t: `- ${t}`, kind: 'del' as const })), ...b.slice(s, eb + 1).map((t) => ({ t: `+ ${t}`, kind: 'add' as const }))];
}
