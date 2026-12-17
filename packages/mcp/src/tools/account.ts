// The door's own check tools: who the connection acts as (`aka whoami --json`), and the AI-app actions approved in the
// Inbox (check_approvals: the pick-up every tool call starts with, on its own; the CLI's place for them is `aka inbox`).
import { words } from '@agentkubeapp/core';
import { tool, type ToolEntry } from '../tool.js';

export const ACCOUNT_TOOLS: ToolEntry[] = [
  tool({ name: 'whoami', command: 'whoami', scope: 'account:read', hint: 'read', input: {}, line: () => ({ words: ['whoami'] }) }),
  // not read only: it runs the approved actions (each may reach outside AgentKube.app)
  tool({ name: 'check_approvals', command: 'inbox', scope: 'account:read', hint: 'write', world: true, input: {}, approvals: true,
    does: words('approvalRules.checkTool', 'sdk'), line: () => ({ words: ['inbox'] }) }),
];
