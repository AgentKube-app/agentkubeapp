// An AI app's conversation (kind 'app', source 'ai-app'): an AI app's (e.g. Claude Code) work on AgentKube.app, with no
// agent and no model (no cost). Every surface (console, CLI) shows "From: <app>" where the agent would be, from this one
// rule. Guarded on "no agent → app", so a conversation or Inbox item without an agent reads safely before the gateway
// answers `kind`/`app`.
import { words, type WordSurface } from './words.js';

/** What the rule reads: a conversation (list entry, detail) or an Inbox item. */
export interface AppConversationIn { kind?: unknown; source?: unknown; agent?: unknown; app?: unknown }

/** The AI app's name when `x` is an AI app's conversation (kind 'app', source 'ai-app', or no agent), else undefined. */
export function conversationAppOf(x: AppConversationIn | null | undefined): string | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const agent = typeof x.agent === 'string' ? x.agent.trim() : '';
  if (x.kind !== 'app' && x.source !== 'ai-app' && agent) return undefined;
  // the app's name: a string, or the stored record's / Inbox item's `{ name }`
  const named = x.app && typeof x.app === 'object' ? (x.app as { name?: unknown }).name : x.app;
  const app = typeof named === 'string' ? named.trim() : '';
  return app || words('conversations.appNoName', 'console');
}

/** "From: <app>": the line shown where the agent would be. */
export function fromAppText(app: string, surface: WordSurface = 'console'): string {
  return words('conversations.fromApp', surface, { app });
}
