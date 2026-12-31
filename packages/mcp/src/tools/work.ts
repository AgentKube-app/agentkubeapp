// Work group: knowledge, conversations, the Inbox and Go live. One entry per tool (see ../tool.ts and account.ts's whoami).
// Contract: docs/plans/mcp-oauth/p1a-tools.md rows 11-20. Each runs its `aka` command in-process with --json.
// Names the CLI would route as a command (`aka agent approve knowledge …` would run approve) or read as an option are
// refused by the adapter's name guard (`names`, adapter.ts), so a tool can never reach a command of another scope.
import { z } from 'zod/v3';
import { decideInboxItem, words } from '@agentkubeapp/core';
import { leadOf, teamTextOf, type TeamAnswer } from '../team.js';
import { tool, type ToolEntry } from '../tool.js';

const id = z.string().min(1);

export const WORK_TOOLS: ToolEntry[] = [
  tool<{ name: string }>({
    name: 'list_knowledge', command: 'agent knowledge', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().min(1) }, names: { name: 'agent' },
    line: (i) => ({ words: ['agent', i.name, 'knowledge'] }),
  }),
  tool<{ name: string; question: string }>({
    name: 'test_knowledge', command: 'agent knowledge test', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().min(1), question: z.string().min(1) }, names: { name: 'agent' },
    line: (i) => ({ words: ['agent', i.name, 'knowledge', 'test', i.question] }),
  }),
  tool<{ name: string; source: string }>({
    name: 'attach_knowledge', command: 'agent knowledge attach', scope: 'agents:write', hint: 'write', project: true,
    input: { name: z.string().min(1), source: z.string().min(1) }, names: { name: 'agent', source: 'option' },
    line: (i) => ({ words: ['agent', i.name, 'knowledge', 'attach', i.source] }),
  }),
  tool<{ source?: string; agent?: string; channel?: string; environment?: string; status?: string; date?: string; search?: string }>({
    name: 'list_conversations', command: 'conversations', scope: 'agents:read', hint: 'read', project: true,
    does: 'The Conversations list of one project, with the console\'s filters. Name the project (project); without it, only the default project\'s chats are listed',
    input: {
      source: z.string().optional(), agent: z.string().optional(), channel: z.string().optional(), environment: z.string().optional(),
      status: z.string().optional(), date: z.enum(['30d', '7d', 'today', 'all']).optional(), search: z.string().optional(),
    },
    line: (i) => ({ words: ['conversations'], flags: { source: i.source, agent: i.agent, channel: i.channel, environment: i.environment, status: i.status, date: i.date, search: i.search } }),
  }),
  tool<{ id: string }>({
    name: 'show_conversation', whole: true, command: 'conversation', scope: 'agents:read', hint: 'read', project: true,
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['conversation', i.id] }),
    // a team's lead: what each worker is doing first, then the conversation as before
    team: true, first: (d, i) => { const r = (d ?? {}) as TeamAnswer & { agent?: unknown }; return teamTextOf(r, leadOf(r.agent) || i.id); },
  }),
  tool<{ filter?: string; search?: string }>({
    name: 'list_inbox', command: 'inbox', scope: 'inbox:read', hint: 'read',
    input: { filter: z.enum(['all', 'forme', 'team', 'done']).optional(), search: z.string().optional() },
    line: (i) => ({ words: ['inbox'], flags: { filter: i.filter, search: i.search } }),
  }),
  // not read-only: opening an item marks it read, as the console does
  tool<{ id: string }>({
    name: 'show_inbox_item', whole: true, command: 'inbox item', scope: 'inbox:read', hint: 'write',
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['inbox', i.id] }),
  }),
  // a decision resumes the agent and cannot be undone: the chat app asks the person first
  // `press`: from the card only, the server's proof that a person pressed Approve on a held package (held.ts); the same
  // route and body as the command, with it
  tool<{ id: string; note?: string; press?: string }>({
    name: 'approve_inbox_item', command: 'approve', scope: 'inbox:decide', hint: 'destructive', world: true,
    input: { id, note: z.string().optional(), press: z.string().min(1).optional().describe(words('heldApproval.app.pressInput', 'sdk')) }, names: { id: 'option' },
    line: (i) => ({ words: ['inbox', 'approve', i.id, ...(i.note?.trim() ? [i.note.trim()] : [])] }),
    card: { when: (i) => !!i.press, call: ({ client, input: i }) => decideInboxItem(client, i.id, '', 'approved', i.note?.trim() || undefined, i.press) },
  }),
  tool<{ id: string; note?: string }>({
    name: 'request_changes', command: 'changes', scope: 'inbox:decide', hint: 'destructive', world: true,
    input: { id, note: z.string().optional() }, names: { id: 'option' },
    line: (i) => ({ words: ['inbox', 'changes', i.id, ...(i.note?.trim() ? [i.note.trim()] : [])] }),
  }),
  tool<{ name?: string; env?: string }>({
    name: 'golive_snippet', command: 'golive', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().optional(), env: z.string().optional() }, names: { name: 'agent' },
    line: (i) => ({ words: i.name ? ['agent', i.name, 'golive'] : ['golive'], flags: { env: i.env } }),
  }),
];
