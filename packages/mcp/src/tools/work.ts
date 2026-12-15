// Work group: knowledge, conversations, the Inbox and Go live. One entry per tool (see ../tool.ts and account.ts's whoami).
// Contract: docs/plans/mcp-oauth/p1a-tools.md rows 11-20. Each runs its `aka` command in-process with --json.
import { z } from 'zod';
import { COMMANDS } from 'agentkubeapp/dist/commands.js';
import { FIRST_WORDS } from 'agentkubeapp/dist/cli.js';
import { tool, type ToolEntry } from '../tool.js';

/** Words the CLI routes as a command rather than an agent name (`aka agent approve knowledge …` would run approve): an
 *  agent tool refuses them, so a tool can never reach a command of another scope. */
const ROUTED = new Set([...FIRST_WORDS, ...COMMANDS.flatMap((c) => c.name.split(' ')), 'new', 'list', 'unpublish']);
function agentName(name: string): string {
  if (!name.trim() || ROUTED.has(name) || name.startsWith('-')) throw new Error(`"${name}" is not an agent name`);
  return name;
}

const id = z.string().min(1);

export const WORK_TOOLS: ToolEntry[] = [
  tool<{ name: string }>({
    name: 'list_knowledge', command: 'agent knowledge', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().min(1) },
    line: (i) => ({ words: ['agent', agentName(i.name), 'knowledge'] }),
  }),
  tool<{ name: string; question: string }>({
    name: 'test_knowledge', command: 'agent knowledge test', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().min(1), question: z.string().min(1) },
    line: (i) => ({ words: ['agent', agentName(i.name), 'knowledge', 'test', i.question] }),
  }),
  tool<{ name: string; source: string }>({
    name: 'attach_knowledge', command: 'agent knowledge attach', scope: 'agents:write', hint: 'write', project: true,
    input: { name: z.string().min(1), source: z.string().min(1) },
    line: (i) => ({ words: ['agent', agentName(i.name), 'knowledge', 'attach', i.source] }),
  }),
  tool<{ source?: string; agent?: string; channel?: string; environment?: string; status?: string; date?: string; search?: string }>({
    name: 'list_conversations', command: 'conversations', scope: 'agents:read', hint: 'read', project: true,
    input: {
      source: z.string().optional(), agent: z.string().optional(), channel: z.string().optional(), environment: z.string().optional(),
      status: z.string().optional(), date: z.enum(['30d', '7d', 'today', 'all']).optional(), search: z.string().optional(),
    },
    line: (i) => ({ words: ['conversations'], flags: { source: i.source, agent: i.agent, channel: i.channel, environment: i.environment, status: i.status, date: i.date, search: i.search } }),
  }),
  tool<{ id: string }>({
    name: 'show_conversation', command: 'conversation', scope: 'agents:read', hint: 'read', project: true,
    input: { id },
    line: (i) => ({ words: ['conversation', i.id] }),
  }),
  tool<{ filter?: string; search?: string }>({
    name: 'list_inbox', command: 'inbox', scope: 'inbox:read', hint: 'read',
    input: { filter: z.enum(['all', 'forme', 'team', 'done']).optional(), search: z.string().optional() },
    line: (i) => ({ words: ['inbox'], flags: { filter: i.filter, search: i.search } }),
  }),
  // not read-only: opening an item marks it read, as the console does
  tool<{ id: string }>({
    name: 'show_inbox_item', command: 'inbox item', scope: 'inbox:read', hint: 'write',
    input: { id },
    line: (i) => ({ words: ['inbox', i.id] }),
  }),
  // a decision resumes the agent and cannot be undone: the chat app asks the person first
  tool<{ id: string; note?: string }>({
    name: 'approve_inbox_item', command: 'approve', scope: 'inbox:decide', hint: 'destructive',
    input: { id, note: z.string().optional() },
    line: (i) => ({ words: ['inbox', 'approve', i.id, ...(i.note?.trim() ? [i.note.trim()] : [])] }),
  }),
  tool<{ id: string; note?: string }>({
    name: 'request_changes', command: 'changes', scope: 'inbox:decide', hint: 'destructive',
    input: { id, note: z.string().optional() },
    line: (i) => ({ words: ['inbox', 'changes', i.id, ...(i.note?.trim() ? [i.note.trim()] : [])] }),
  }),
  tool<{ name?: string; env?: string }>({
    name: 'golive_snippet', command: 'golive', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().optional(), env: z.string().optional() },
    line: (i) => ({ words: i.name ? ['agent', agentName(i.name), 'golive'] : ['golive'], flags: { env: i.env } }),
  }),
];
