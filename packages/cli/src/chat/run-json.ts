// `aka agent <name> run "…" --json` (cli-look-and-feel.md §10): one JSON object with the agent, the conversation, the reply,
// the files and the cost.
import { jsonText } from '../ui/json.js';
import { getContext, inboxApprovalWaitText, type AgentKubeApp } from '@agentkubeapp/core';

export async function runJson(api: AgentKubeApp, agent: string, message: string, o: { yes?: boolean }, io: { out: (t: string) => void; err: (t: string) => void; tty?: boolean; env?: NodeJS.ProcessEnv }): Promise<number> {
  // (--yes answers the turn's own approvals only: a tool's request, such as packages held for an advisory, stays in the Inbox)
  // Without --yes an approval is not answered: the reply so far is printed and the exit code is 1.
  const r = await api.run(agent, message, o.yes ? { onApproval: () => true } : {});
  let cost: number | null = null;
  try { cost = (await getContext(api, r.session)).usage?.totals.cost ?? null; } catch { /* the cost stays null */ }
  io.out(jsonText({ agent, conversation: r.session, reply: r.text, files: [...new Set(r.files.map((f) => f.name))], cost }, io));
  for (const e of r.errors) io.err(`${e}\n`);
  // a tool run's own approval request is decided in the Inbox (--yes never answers it)
  if (r.approval?.request) io.err(`${inboxApprovalWaitText(r.approval.request.title)} (aka inbox · aka conversation ${r.session})\n`);
  else if (r.approval) io.err(`Waiting for approval: ${r.approval.items.map((i) => i.skill).join(', ') || 'a step'} (add --yes to approve)\n`);
  return r.errors.length || r.approval ? 1 : 0;
}
