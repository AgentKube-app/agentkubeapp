// Agents group: agents, agent files, skills and tools. One entry per tool (see ../tool.ts and account.ts's whoami), e.g.
//   tool({ name: 'show_agent', command: 'show', scope: 'agents:read', hint: 'read', project: true,
//          input: { name: z.string() }, line: (i: { name: string }) => ({ words: ['agent', i.name, 'show'] }) }),
import type { ToolEntry } from '../tool.js';

export const AGENT_TOOLS: ToolEntry[] = [];
