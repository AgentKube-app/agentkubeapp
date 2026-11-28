// The CLI's commands (open-source-cli.md §5b): the channel commands (api-operations.md, "Commands from channels"),
// each wired to its operation. `operation: null` marks one whose operation is "new" (not built) in api-operations.md: the
// command says "not available yet" and does nothing else.
export interface CommandInfo {
  /** The words that select it, e.g. ['schedule']. */
  name: string;
  usage: string;
  does: string;
  /** The API calls it makes, for help and tests; null: not available yet. */
  operation: string | null;
}

export const NOT_AVAILABLE = 'not available yet';

export const COMMANDS: CommandInfo[] = [
  { name: 'help', usage: 'aka help', does: 'list the commands', operation: 'local' },
  { name: 'signup', usage: 'aka signup', does: 'sign up in the browser; this device gets a token', operation: 'browser /signup → POST /api/cli/token' },
  { name: 'login', usage: 'aka login', does: 'sign in in the browser; this device gets a token', operation: 'browser /signin → POST /api/cli/token' },
  { name: 'logout', usage: 'aka logout', does: 'revoke this device\'s token and forget it', operation: 'DELETE /api/cli/token' },
  { name: 'status', usage: 'aka status', does: 'projects, agents, environments, what is waiting on me', operation: 'GET /api/projects, /api/agents, /api/org/environments/defined, /api/inbox' },
  { name: 'new project', usage: 'aka new project <name> [--type steps] [--agent <name>] [--example]', does: 'create a project (the console\'s New project)', operation: 'POST /api/projects' },
  { name: 'project', usage: 'aka project <name>', does: 'show a project', operation: 'GET /api/projects/:slug' },
  { name: 'project requirements', usage: 'aka project <name> requirements [update <text> | approve]', does: 'requirements', operation: null },
  { name: 'project team', usage: 'aka project <name> team add <email> <role> [envs]', does: 'add a team member', operation: null },
  { name: 'agents', usage: 'aka agents', does: 'list agents', operation: 'GET /api/agents' },
  { name: 'chat', usage: 'aka <agent> chat [--file agents/<agent>.md]', does: 'a conversation: streamed, y/n approvals, Ctrl-C stops the turn', operation: 'POST /api/sessions, /messages, /approval, /stop' },
  { name: 'run', usage: 'aka <agent> run "message" [--yes]', does: 'one message, one answer and its files', operation: 'POST /api/sessions, /messages, /approval' },
  { name: 'build', usage: 'aka build <agentname> [description] [--yes]', does: 'the builder chat; approve proposals like Apply all', operation: 'POST /api/builder/sessions, /messages, /reject; PUT /api/files/:path; POST /api/files/apply' },
  { name: 'test', usage: 'aka test <agent> [case]', does: 'run tests', operation: null },
  { name: 'deploy', usage: 'aka deploy <agent> <env>', does: 'deploy to an environment', operation: null },
  { name: 'promote', usage: 'aka promote <agent> <env>', does: 'promote with diff and approvals', operation: null },
  { name: 'rollback', usage: 'aka rollback <agent> <env>', does: 'roll back', operation: null },
  { name: 'env', usage: 'aka env [name]', does: 'list environments, or one', operation: 'GET /api/org/environments/defined' },
  { name: 'inbox', usage: 'aka inbox', does: 'my team\'s waiting items', operation: 'GET /api/inbox' },
  { name: 'pick', usage: 'aka pick <id>', does: 'take an Inbox item', operation: 'POST /api/inbox/:id/pick' },
  { name: 'approve', usage: 'aka approve <id> [note]', does: 'approve an Inbox item', operation: 'POST /api/inbox/:id/decision' },
  { name: 'changes', usage: 'aka changes <id> <note>', does: 'request changes on an Inbox item', operation: 'POST /api/inbox/:id/decision' },
  { name: 'notify', usage: 'aka notify <target> <text>', does: 'post to a channel, team or person', operation: null },
  { name: 'schedule', usage: 'aka schedule <agent> pause|resume', does: 'pause or resume an agent\'s schedules', operation: 'GET /api/agents/:name/schedules; POST …/:id/pause|resume' },
  { name: 'knowledge refresh', usage: 'aka knowledge refresh <source>', does: 're-index a knowledge source', operation: 'GET /api/knowledge; POST /api/knowledge/sources/:id/index' },
  { name: 'connect', usage: 'aka connect <vendor>', does: 'open Channels in the browser (secrets are never typed in the terminal)', operation: 'browser <base>/settings/channels' },
  { name: 'audit', usage: 'aka audit [n]', does: 'the last n audit entries', operation: null },
];

export const command = (name: string) => COMMANDS.find((c) => c.name === name);
