// The ways into an organization that staff open one by one after the AI apps sign-up: its record's `access` list (console,
// cli, sdk). No list, as for every other organization: everything is open. One check for accounts, the site, the MCP door
// and the engine, so a message sends a person to the console only when the console lets them in.

/** Whether `way` is open for an organization with this `access` (absent: every way is). */
export const wayOpen = (access: readonly string[] | null | undefined, way: 'console' | 'cli' | 'sdk'): boolean => !access || access.includes(way);

/** Where a message sends people whose organization has no console, in place of a Settings page. */
export const NEEDS_CONSOLE = 'This needs the console. Ask us to turn it on: hello@agentkube.app';
export const SET_UP_GATEWAY = 'Set one up at agentkube.app/setup';
