// A start that created nothing because the person already has an open chat with the agent, or with the lead of its team: what
// the AI app's model reads and the card's line. The chat's own words (its last message, its app's name) are data.
import { words, type AgentChatNotStarted } from '@agentkubeapp/core';
import { teamAge } from '@agentkubeapp/spec';
import { line } from './team.js';

/** A tool's inputs as the model sends them: { name: "support", new: true }. */
const inputOf = (o: Record<string, unknown>): string => `{ ${Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')} }`;
const chatOf = (c: { conversation: string; app: string; updated: string }, now: number): string => words('openChat.app.chat', 'sdk', {
  id: line(c.conversation), app: line(c.app), saved: Number.isNaN(Date.parse(c.updated)) ? '' : words('openChat.app.saved', 'sdk', { age: teamAge(c.updated, now) }),
});

/** Which chat is open, then what to do: continue it (or start the agent in its lead's chat), and when to start another. */
export function openChatTextOf(r: AgentChatNotStarted, asked: { name: string; project?: string }, now = Date.now()): string {
  const { open, lead } = r;
  const agent = asked.name;
  const project = asked.project?.trim() || undefined;
  return [
    ...(open ? [
      words('openChat.app.found', 'sdk', { agent }), chatOf(open, now),
      ...(open.last ? [words('openChat.app.last', 'sdk'), `> ${line(open.last)}`] : []),
      '', words('openChat.app.continue', 'sdk', { input: inputOf({ conversation: line(open.conversation), project }) }),
    ] : lead ? [
      words('openChat.app.foundLead', 'sdk', { agent, lead: line(lead.agent) }), chatOf(lead, now),
      '', words('openChat.app.lead', 'sdk', { agent, input: inputOf({ name: agent, parent: line(lead.conversation), task: words('openChat.app.leadTask', 'sdk'), project }) }),
    ] : []),
    words('openChat.app.another', 'sdk', { input: inputOf({ name: agent, new: true, project }) }),
  ].join('\n');
}

/** The card's line: "Open chat found: pulse-mobile, from Codex"; undefined: the answer is not such a one. */
export function openChatSummaryOf(answer: Record<string, unknown>, name?: string): string | undefined {
  if (answer.created !== false) return undefined;
  const { open, lead } = answer as unknown as AgentChatNotStarted;
  const chat = open ?? lead;
  return chat && words('openChat.app.card', 'sdk', { agent: line(open ? name : lead?.agent), app: line(chat.app) });
}
