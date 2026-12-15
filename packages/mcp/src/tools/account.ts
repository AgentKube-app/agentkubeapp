// The door's own check tool: who the connection acts as. `aka whoami --json`.
import { tool, type ToolEntry } from '../tool.js';

export const ACCOUNT_TOOLS: ToolEntry[] = [
  tool({ name: 'whoami', command: 'whoami', scope: 'account:read', hint: 'read', input: {}, line: () => ({ words: ['whoami'] }) }),
];
