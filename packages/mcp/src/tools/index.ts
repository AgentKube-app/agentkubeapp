// Every tool the door offers, from the group files (each group's own file, so tool agents never edit the same one).
import type { ToolEntry } from '../tool.js';
import { ACCOUNT_TOOLS } from './account.js';
import { AGENT_TOOLS } from './agents.js';
import { WORK_TOOLS } from './work.js';
import { AGENT_MORE_TOOLS } from './agents-more.js';
import { BUILD_MORE_TOOLS } from './build-more.js';
import { ORG_TOOLS } from './org.js';
import { MONITOR_TOOLS } from './monitor.js';
import { MORE_TOOLS } from './more.js';
import { CHAT_TOOLS } from './chat.js';

export const TOOLS: ToolEntry[] = [...ACCOUNT_TOOLS, ...AGENT_TOOLS, ...WORK_TOOLS, ...AGENT_MORE_TOOLS, ...BUILD_MORE_TOOLS, ...ORG_TOOLS, ...MONITOR_TOOLS, ...MORE_TOOLS, ...CHAT_TOOLS];
