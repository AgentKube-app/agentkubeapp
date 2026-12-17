// What an AI app reads about a tool: the CLI registry entry's own `does` (its first clause), then whether it changes things
// (from the tool's hint), the same command in the CLI and the tool's place in docs/mcp.md. No second copy of the registry's
// words: the rest of `does` is in `aka help <command>` and the docs.
import { helpLabel } from 'agentkubeapp/dist/commands.js';
import { registryEntry } from './adapter.js';
import type { Hint, ToolEntry } from './tool.js';

/** The MCP guide; each tool has an anchor there named after it (`#whoami`). */
export const MCP_DOCS_URL = 'https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/mcp.md';
/** The longest description a tool gets. */
export const DESCRIPTION_MAX = 300;

const EFFECT: Record<Hint, string> = { read: 'Read only.', write: 'Changes things; asks first.', destructive: 'Changes things; asks first.' };

/** The first clause of `does` (up to its first ` (` or `; `), cut at a word with … when it would pass `room`. */
function firstClause(does: string, room: number): string {
  const s = does.split(/ \(|; /)[0].replace(/[.:,\s]+$/, '');
  if (s.length + 1 <= room) return `${s}.`;
  return `${s.slice(0, room - 1).replace(/\s+\S*$/, '').replace(/[.:,\s]+$/, '')}…`;
}

/** The same command in the CLI, e.g. `aka whoami`. */
export const cliFormOf = (t: ToolEntry): string => `aka ${helpLabel(registryEntry(t))}`;
/** The tool's place in docs/mcp.md. */
export const docsLinkOf = (t: ToolEntry): string => `${MCP_DOCS_URL}#${t.name}`;

/** The tool's description: the first clause of `does` and, on the next line, read only or changes things, the CLI form and
 *  the docs link; at most DESCRIPTION_MAX characters. */
export const descriptionOf = (t: ToolEntry): string => {
  const c = registryEntry(t);
  const rest = `\n${EFFECT[t.hint]} Same as \`${cliFormOf(t)}\` in the CLI. Docs: ${docsLinkOf(t)}`;
  return `${firstClause(t.does ?? c.does, DESCRIPTION_MAX - rest.length)}${rest}`;
};
