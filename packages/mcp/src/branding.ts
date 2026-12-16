// What a tool's answer and its confirm question say, from the tool entry and the CLI registry only (one code path, no
// per-tool text): a short AgentKube.app header above the command's own output, and the question asked before a change.
import { createHash } from 'node:crypto';
import type { AgentKubeApp } from '@agentkubeapp/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { cliFormOf, docsLinkOf } from './describe.js';
import type { ToolEntry } from './tool.js';

export const PRODUCT = 'AgentKube.app';
/** The answer when the person said no to the confirm question (a plain result, not an error). */
export const NOT_DONE = 'Not done: you said no.';

/** The tool's name as words: save_agent_file → "Save agent file". */
export const nameTitleOf = (t: ToolEntry): string => {
  const s = t.name.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const changes = (t: ToolEntry) => t.hint !== 'read';

/** The header (at most 3 lines): product and tool, read only or changes with the CLI form and the docs link, and for a
 *  change where it was done. */
export function headerOf(t: ToolEntry, project?: string): string {
  const lines = [
    `${PRODUCT} · ${nameTitleOf(t)}`,
    `${changes(t) ? 'Changes things' : 'Read only'} · Same as \`${cliFormOf(t)}\` · Docs: ${docsLinkOf(t)}`,
  ];
  if (changes(t)) lines.push(`Done${project ? ` in the ${project} project` : ''} on ${PRODUCT}.`);
  return lines.join('\n');
}

/** A successful result with the header above the command's output (unchanged); structuredContent is kept. */
export function branded(t: ToolEntry, result: CallToolResult, project?: string): CallToolResult {
  const head = headerOf(t, project);
  const [first, ...rest] = result.content;
  const content: CallToolResult['content'] = first?.type === 'text'
    ? [{ ...first, text: `${head}\n\n${first.text}` }, ...rest]
    : [{ type: 'text', text: head }, ...result.content];
  return { ...result, content };
}

/** The confirm question: the tool's title, the inputs it names (an id or a path as it is, an agent's or other name after
 *  "for"), the project when known, always ending "on AgentKube.app?". */
export function confirmMessageOf(t: ToolEntry, input: Record<string, unknown>, project?: string): string {
  const own: string[] = [];
  const named: string[] = [];
  for (const [key, kind] of Object.entries(t.names ?? {})) {
    const v = input[key];
    if (typeof v !== 'string' || !v.trim()) continue;
    (kind === 'agent' || kind === 'name' ? named : own).push(v.trim());
  }
  return `${nameTitleOf(t)}${own.map((v) => ` ${v}`).join('')}${named.length ? ` for ${named.join(', ')}` : ''}${project ? ` in the ${project} project` : ''} on ${PRODUCT}?`;
}

// ---- project names: GET /api/projects (account:read), per connection, reused for a minute --------------------------
const NAME_MS = 60_000;
const known = new Map<string, { at: number; names: Map<string, string>; current?: string }>();

/** The display name of `slug` (else of the connection's current project); the slug when the names cannot be read;
 *  undefined when no project is known. Never throws: a refused or failed lookup only means no name. */
export async function projectNameOf(sdk: AgentKubeApp, token: string, base: string, slug?: string): Promise<string | undefined> {
  const key = createHash('sha256').update(`${base}\n${token}`).digest('hex');
  let hit = known.get(key);
  if (!hit || Date.now() - hit.at > NAME_MS) {
    try {
      const r = await sdk.projects();
      const names = new Map<string, string>();
      for (const p of r.projects ?? []) {
        const s = typeof p.slug === 'string' ? p.slug : typeof p.name === 'string' ? p.name : '';
        if (s) names.set(s, typeof p.name === 'string' && p.name.trim() ? p.name : s);
      }
      hit = { at: Date.now(), names, ...(typeof r.default === 'string' && r.default ? { current: r.default } : {}) };
      if (known.size > 5000) known.clear();
      known.set(key, hit);
    } catch {
      hit = undefined;
    }
  }
  const s = slug ?? hit?.current;
  return s ? hit?.names.get(s) ?? s : undefined;
}
