// The CLI's commands (open-source-cli.md §5b): the channel commands (api-operations.md, "Commands from channels"),
// each wired to its operation. `operation: null` marks one whose operation is "new" (not built) in api-operations.md: the
// command says "not available yet" and does nothing else.
import { AREA_COMMANDS } from './commands/registry.js';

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
  { name: 'status', usage: 'aka status [--json]', does: 'the connection (as the console\'s sidebar line), version and licence; projects, agents, environments, what is waiting on me (--json: the health view)', operation: 'GET /api/health?view=1, /api/projects, /api/agents, /api/environments?view=1, /api/inbox' },
  { name: 'new project', usage: 'aka new project <name> [--type steps] [--agent <name> | --no-agent] [--require-approval] [--example]', does: 'create a project (the console\'s New project) and make it the current project; its first agent (optional) is then built with aka build <agent>', operation: 'POST /api/projects' },
  { name: 'project', usage: 'aka project <name> [--json]', does: 'open a project, as the console\'s project picker: switch to it and show its type, approval, agents, environments, channels, files', operation: 'GET /api/projects/:slug' },
  { name: 'project repo', usage: 'aka project <name> repo [--json]', does: 'where a project\'s files are kept, in the console\'s words (Project › Project repository)', operation: 'GET /api/projects/:slug/repo' },
  { name: 'project connect github', usage: 'aka project <name> connect github [owner/repo] [--branch <branch>] [--yes]', does: 'Connect GitHub for this project: pick a repository of the organization\'s installation; the files move there (asks first)', operation: 'GET /api/projects/:slug/repo, …/repo/choices; PUT /api/projects/:slug/repo' },
  { name: 'project connect repository', usage: 'aka project <name> connect repository [<folder>] [--yes]', does: 'Connect a repository for this project where there is no GitHub (the service\'s folder; self-hosted: a folder); the files move there (asks first)', operation: 'GET /api/projects/:slug/repo[, …/repo/choices]; PUT /api/projects/:slug/repo' },
  { name: 'project disconnect', usage: 'aka project <name> disconnect [github | repository] [--yes]', does: 'Disconnect: the files move back into the organization repository (asks first)', operation: 'GET /api/projects/:slug/repo; DELETE /api/projects/:slug/repo?move=1' },
  { name: 'project requirements', usage: 'aka project <name> requirements [--json]', does: 'a project\'s requirements document, as the console\'s Requirements shows it (the file and its last change)', operation: 'GET /api/projects/:slug/requirements' },
  { name: 'project requirements update', usage: 'aka project <name> requirements update <text> | --file <path> [--yes]', does: 'replace the requirements (the console\'s Edit › Save; asks first)', operation: 'GET, PUT /api/projects/:slug/requirements' },
  { name: 'project requirements approve', usage: 'aka project <name> requirements approve', does: 'approve the requirements', operation: null },
  { name: 'project team', usage: 'aka project <name> team add <email> <role> [envs]', does: 'add a team member', operation: null },
  { name: 'agents', usage: 'aka agents', does: 'list agents', operation: 'GET /api/agents' },
  { name: 'chat', usage: 'aka <agent> chat [--file agents/<agent>.md]', does: 'a conversation: streamed, y/n approvals, Ctrl-C stops the turn', operation: 'POST /api/sessions, /messages, /approval, /stop' },
  { name: 'run', usage: 'aka <agent> run "message" [--yes]', does: 'one message, one answer and its files', operation: 'POST /api/sessions, /messages, /approval' },
  { name: 'build', usage: 'aka build <agentname> [description] [--yes]', does: 'the builder chat; approve proposals like Apply all', operation: 'POST /api/builder/sessions, /messages, /apply, /reject, /stop' },
  { name: 'build agent', usage: 'aka build agent <agentname> [description] [--yes]', does: 'the same as aka build <agentname>: the builder chat for that agent', operation: 'POST /api/builder/sessions, /messages, /apply, /reject, /stop' },
  // capability 23: Deploy's action button (render and save the deploy files; nothing is deployed) and its 4 · Environments
  { name: 'deploy', usage: 'aka deploy <agent>|all <env> [--target <target>] [--out <folder>] [--json]', does: 'Start locally / Deploy to: render the deploy files for a target and environment, save them (out/deploy-<target>-<env>/) and print the command to run; nothing is deployed', operation: 'GET /api/environments?view=1, /api/deploy/targets, /api/deploy/latest, /api/deploy/:target' },
  { name: 'promote', usage: 'aka promote <agent> <env>', does: 'promote with diff and approvals', operation: null },
  { name: 'rollback', usage: 'aka rollback <agent> <env>', does: 'roll back', operation: null },
  { name: 'env', usage: 'aka env [name] [--json]', does: 'Deploy › 4 · Environments: each environment, where it runs, its runtime\'s version and connection; or one', operation: 'GET /api/environments?view=1' },
  { name: 'env define', usage: 'aka env define <name> [--target <target>] [--json]', does: '+ Define environment on a target (docker unless named); a production one needs the production role', operation: 'GET /api/environments?view=1, /api/deploy/targets; PUT /api/org/environments/:name' },
  // capability 24: Go live
  { name: 'golive', usage: 'aka golive [<agent>] [--env <name>] [--json]', does: 'Go live: the widget\'s state and snippet, the hosted chat page, the widget snippet per environment and the schedule, as the console shows them', operation: 'GET /api/golive?view=1, /api/environments?view=1, /api/agents/:name/schedules' },
  { name: 'inbox', usage: 'aka inbox [--filter all|forme|team|done] [--search <text>] [--json]', does: 'the items of my teams, as the console\'s Inbox lists them (All, For me, Team, Done with their counts; the search box)', operation: 'GET /api/inbox' },
  { name: 'inbox item', usage: 'aka inbox <id> [--json]', does: 'one Inbox item: its team, its conversation as a thread, and its files; marks it read, as opening it in the console does', operation: 'GET /api/inbox/:id, POST /api/inbox/:id/read' },
  { name: 'inbox reply', usage: 'aka inbox reply <id> <text>', does: 'reply to the customer as the team (picks the item up first, as the console does)', operation: 'POST /api/inbox/:id/pick, /messages' },
  { name: 'inbox handback', usage: 'aka inbox handback <id> [note] | aka inbox handback <id> --step <n>', does: 'Hand back to the agent: with a private note for it (the Inbox page) or at a step (the Conversation page), one or the other as in the console', operation: 'POST /api/inbox/:id/handback' },
  { name: 'inbox close', usage: 'aka inbox close <id>', does: 'Close an Inbox item', operation: 'POST /api/inbox/:id/close' },
  { name: 'pick', usage: 'aka pick <id>', does: 'take an Inbox item', operation: 'POST /api/inbox/:id/pick' },
  { name: 'approve', usage: 'aka approve <id> [note]', does: 'approve an Inbox item', operation: 'POST /api/inbox/:id/decision' },
  { name: 'changes', usage: 'aka changes <id> [note]', does: 'request changes on an Inbox item', operation: 'POST /api/inbox/:id/decision' },
  { name: 'notify', usage: 'aka notify <target> <text>', does: 'post to a channel, team or person', operation: null },
  { name: 'schedule', usage: 'aka schedule <agent> pause|resume [<id>] [--json]', does: 'a schedule row\'s Pause or Resume: one schedule (without an id, the agent\'s only one; with several, the list and the usage)', operation: 'GET /api/agents/:name/schedules; POST /api/agents/:name/schedules/:id/pause|resume' },
  { name: 'connect models', usage: 'aka connect models', does: 'open Settings › Models and providers in the browser to add your model key', operation: 'browser <base>/settings/models-and-providers' },
  { name: 'connect github', usage: 'aka connect github', does: 'open the console\'s Repository page to link GitHub for the organization (Owner)', operation: 'GET /api/projects/default/repo; browser <base>/repository' },
  { name: 'connect', usage: 'aka connect <vendor>', does: 'open Channels in the browser (secrets are never typed in the terminal); a vendor Channels does not offer is refused with the list it offers', operation: 'browser <base>/settings/channels' },
  { name: 'audit', usage: 'aka audit [n]', does: 'the last n audit entries', operation: null },
  ...AREA_COMMANDS,
];

export const command = (name: string) => COMMANDS.find((c) => c.name === name);

/** `aka help` (cli-look-and-feel.md §4.3): the groups, in order, each a list of [command name, short label]. A label
 *  shows only once its command is in COMMANDS, so a new command appears in help when it is registered above. */
export const HELP_GROUPS: Array<{ title: string; items: Array<[name: string, label: string]> }> = [
  { title: 'Start', items: [['signup', 'signup'], ['login', 'login'], ['logout', 'logout'], ['whoami', 'whoami'], ['status', 'status']] },
  { title: 'Settings', items: [['models', 'models'], ['connect models', 'connect models'], ['connect github', 'connect github'], ['connect', 'connect <service>'], ['config', 'config'], ['engine settings', 'engine settings'], ['engine runtime', 'engine runtime [set ours|claude]']] },
  { title: 'Projects', items: [['new project', 'new project'], ['projects', 'projects'], ['project', 'project <name>'], ['project repo', 'project <name> repo'], ['project connect github', 'project <name> connect github'], ['project connect repository', 'project <name> connect repository'], ['project disconnect', 'project <name> disconnect'], ['project requirements', 'project <name> requirements'], ['project requirements update', 'project <name> requirements update']] },
  { title: 'Repository', items: [['files', 'files [path]'], ['files show', 'files show <path>'], ['files view', 'files view <path>'], ['files history', 'files history <path>'], ['files save', 'files save <path> --file'], ['files delete', 'files delete <path>']] },
  { title: 'Agents', items: [['agents', 'agents'], ['agent-types', 'agent-types [<type>]'],['show', '<agent> show'], ['build', 'build <name>'], ['build agent', 'build agent <name>'], ['chat', '<agent> chat'], ['run', '<agent> run "…"'], ['delete', '<agent> delete'], ['packages', '<agent> packages'], ['packages remove', '<agent> packages remove <tool>'], ['steps', '<agent> steps'], ['steps set', '<agent> steps set --file'], ['agent knowledge', '<agent> knowledge'], ['agent knowledge attach', '<agent> knowledge attach|detach'], ['agent knowledge test', '<agent> knowledge test "…"']] },
  { title: 'Work', items: [['inbox', 'inbox'], ['inbox item', 'inbox <id>'], ['inbox reply', 'inbox reply'], ['inbox handback', 'inbox handback'], ['inbox close', 'inbox close'], ['pick', 'pick'], ['approve', 'approve'], ['changes', 'changes'], ['conversations', 'conversations'], ['notify', 'notify']] },
  { title: 'Gallery', items: [['gallery', 'gallery'], ['gallery preview', 'gallery <template>'], ['gallery create', 'gallery create <template>'], ['gallery unpublish', 'gallery unpublish <template>'], ['publish', 'publish <agent>']] },
  { title: 'Agent parts', items: [['knowledge', 'knowledge'], ['memory', 'memory'], ['tools', 'tools'], ['tools runs-on', 'tools runs-on'], ['skills', 'skills'], ['mcp', 'mcp'], ['schedules', '<agent> schedules'], ['schedule', 'schedule']] },
  { title: 'Quality', items: [['tests', 'tests'], ['tests case', 'tests <case> [<run>]'], ['test', 'test <agent>'], ['monitor', 'monitor'], ['monitor org', 'monitor --org']] },
  { title: 'Gateway', items: [['gateway install', 'gateway install'], ['gateway pair', 'gateway pair'], ['gateway status', 'gateway status'], ['gateway secrets', 'gateway secrets'], ['gateway disconnect', 'gateway disconnect']] },
  { title: 'Release', items: [['env', 'env'], ['env define', 'env define <name>'], ['cloud-accounts', 'cloud-accounts'], ['deploy', 'deploy'], ['golive', 'golive'], ['promote', 'promote'], ['rollback', 'rollback']] },
  { title: 'Team', items: [['members', 'members'], ['groups', 'groups'], ['roles', 'roles'], ['teams', 'teams'], ['teams add', 'teams add|remove <id>'], ['copies', 'copies [copy|changes|take|keep]'], ['keys', 'keys'], ['keys create', 'keys create|revoke'], ['keys origins', 'keys origins add|remove|enforce'], ['audit', 'audit']] },
  { title: 'Policy', items: [['policy', 'policy'], ['policy sync', 'policy sync'], ['policy import', 'policy import <file>'], ['policy pending', 'policy pending'], ['policy approve', 'policy approve|reject <id>'], ['policy scheduled', 'policy scheduled'], ['policy cancel', 'policy cancel <id>']] },
];
