// Every tool the door offers, from the group files (each group's own file, so tool agents never edit the same one).
import type { ToolEntry } from '../tool.js';
import { ACCOUNT_TOOLS } from './account.js';
import { AGENT_TOOLS } from './agents.js';
import { WORK_TOOLS } from './work.js';

export const TOOLS: ToolEntry[] = [...ACCOUNT_TOOLS, ...AGENT_TOOLS, ...WORK_TOOLS];
