// The AI apps a chat can run in, one entry each: its name (as its sign-in records it), whose account its answers use, and
// whether the app saves messages by itself (none does today: the app calls save_chat_turn). Every surface reads this list,
// so a new app is one entry here. How an app is recognized at sign-in stays with the sign-in (control's oauth-clients.ts).
import { words } from './words.js';

export interface AiApp {
  /** The From name ("Claude Code"). */
  name: string;
  /** Whose account the app's answers use, as it reads in a sentence ("your Claude account"). */
  account: string;
  /** The app saves every message to AgentKube.app by itself. */
  autoSave: boolean;
}

export const AI_APPS = {
  claudeCode: { name: 'Claude Code', account: 'your Claude account', autoSave: false },
  claude: { name: 'Claude', account: 'your Claude account', autoSave: false },
  chatgpt: { name: 'ChatGPT', account: 'your ChatGPT account', autoSave: false },
  codex: { name: 'Codex', account: 'your ChatGPT account', autoSave: false },
  copilot: { name: 'GitHub Copilot', account: 'your GitHub Copilot account', autoSave: false },
  cli: { name: 'CLI', account: 'your own model', autoSave: false },
  sdk: { name: 'SDK', account: 'your own model', autoSave: false },
} as const satisfies Record<string, AiApp>;

/** The app by its recorded name. One that is not in the list keeps its own name; no name at all: "Your AI app". */
export function aiAppOf(name?: string | null): AiApp {
  const n = (name ?? '').trim();
  const known = Object.values(AI_APPS).find((a) => a.name === n);
  return known ? { ...known } : { name: n || words('agentChat.appNoName', 'console'), account: words('agentChat.accountUnknown', 'console'), autoSave: false };
}
