// The messages for things that aren't right (cli-look-and-feel.md §22), from what the API answers.
import type { Ui } from '../ui/index.js';

/** The API says the person's gateway (their connector, "My MCP server") isn't reachable. */
export const isGatewayOffline = (message: string) => /\b(MCP server|gateway|connector) is offline\b/i.test(message);

/** The API refused because of the plan: a `limit` in the answer, or the plan's limit or allowance in the message. */
export function isPlanLimit(message: string, body?: unknown): boolean {
  if (body && typeof body === 'object' && 'limit' in body) return true;
  return /plan'?s limit|allowance for your plan|upgrade your plan|upgrade to keep/i.test(message);
}

/** `✗ Your gateway is offline, so <tool> can't run.` and how to start it. */
export const gatewayOffline = (ui: Ui, what = 'this') =>
  `${ui.fail(`Your gateway is offline, so ${what} can't run.`)}\n  Start it: ${ui.blue('aka gateway start')} ${ui.grey('· or check: aka gateway status')}`;

/** `┃ You've reached your plan's limit.` with what the API said, and where to upgrade. */
export const planLimit = (ui: Ui, message: string) =>
  `${ui.needs("You've reached your plan's limit.")} ${ui.grey(`${message.replace(/\.$/, '')}. Upgrade in Settings › Plan and billing.`)}`;
