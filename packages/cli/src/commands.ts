// The CLI's commands (open-source-cli.md §5b): the channel commands (api-operations.md, "Commands from channels"),
// each wired to its operation. `operation: null` marks one whose operation is "new" (not built) in api-operations.md: the
// command says "not available yet" and does nothing else.
import { words } from '@agentkubeapp/core';
import { AREA_COMMANDS } from './commands/registry.js';
import type { SlashItem, Ui } from './ui/index.js';

export interface CommandInfo {
  /** The words that select it, e.g. ['schedule']. */
  name: string;
  usage: string;
  does: string;
  /** The API calls it makes, for help and tests; null: not available yet. */
  operation: string | null;
  /** What people type, as `aka help <command>` and the CLI reference show them. The one place a command's examples live:
   *  a test checks each still parses with today's grammar and selects this command, so changing a form can't leave one
   *  stale. */
  examples: string[];
}

export const NOT_AVAILABLE = 'not available yet';

export const COMMANDS: CommandInfo[] = [
  { name: 'help', usage: 'aka help', does: 'list the commands', operation: 'local', examples: ['aka help', 'aka help agent', 'aka help inbox approve'] },
  { name: 'signup', usage: 'aka signup', does: 'sign up in the browser; this device gets a token', operation: 'browser /signup → POST /api/cli/token', examples: ['aka signup'] },
  { name: 'login', usage: 'aka login [--sso <org>]', does: 'sign in in the browser; this device gets a token (--sso: with the organization\'s single sign-on, e.g. Microsoft Entra ID)', operation: 'browser /signin (--sso: /signin/sso?org=) → POST /api/cli/token', examples: ['aka login', 'aka login --sso acme'] },
  { name: 'logout', usage: 'aka logout', does: 'revoke this device\'s token and forget it', operation: 'DELETE /api/cli/token', examples: ['aka logout'] },
  { name: 'status', usage: 'aka status [--json]', does: 'the connection (as the console\'s sidebar line), version and licence; projects, agents, environments, what is waiting on me (--json: the health view)', operation: 'GET /api/health?view=1, /api/projects, /api/agents, /api/environments?view=1, /api/inbox', examples: ['aka status', 'aka status --json'] },
  { name: 'new project', usage: 'aka project new <name> [--type steps] [--agent <name> | --no-agent] [--require-approval] [--example]', does: 'create a project (the console\'s New project) and make it the current project; its first agent (optional) is then built with aka agent <name> edit', operation: 'POST /api/projects', examples: ['aka project new support', 'aka project new onboarding --type steps', 'aka project new sandbox --no-agent'] },
  { name: 'project', usage: 'aka project <name> [--json]', does: 'open a project, as the console\'s project picker: switch to it and show its type, approval, agents, environments, channels, files', operation: 'GET /api/projects/:slug', examples: ['aka project support', 'aka project support --json'] },
  { name: 'project repo', usage: 'aka project <name> repo [--json]', does: 'where a project\'s files are kept, in the console\'s words (Project › Project repository)', operation: 'GET /api/projects/:slug/repo', examples: ['aka project support repo'] },
  { name: 'project connect github', usage: 'aka project <name> connect github [owner/repo] [--branch <branch>] [--yes]', does: 'Connect GitHub for this project: pick a repository; the files move there (asks first). Without one: the repositories to choose from, GitHub\'s page to add another, and the link to use another GitHub organization (Owner)', operation: 'GET /api/projects/:slug/repo, …/repo/choices; PUT /api/projects/:slug/repo', examples: ['aka project support connect github', 'aka project support connect github acme/support-agents --branch main', 'aka project default connect github acme/agents'] },
  { name: 'project connect repository', usage: 'aka project <name> connect repository [<folder>] [--yes]', does: 'Connect a repository for this project where there is no GitHub (the service\'s folder; self-hosted: a folder); the files move there (asks first)', operation: 'GET /api/projects/:slug/repo[, …/repo/choices]; PUT /api/projects/:slug/repo', examples: ['aka project support connect repository', 'aka project support connect repository ./support-repo --yes'] },
  { name: 'project disconnect', usage: 'aka project <name> disconnect [github | repository] [--yes]', does: 'Disconnect: the files move back into the organization repository (asks first)', operation: 'GET /api/projects/:slug/repo; DELETE /api/projects/:slug/repo?move=1', examples: ['aka project support disconnect', 'aka project support disconnect github --yes'] },
  { name: 'project requirements', usage: 'aka project <name> requirements [--json]', does: 'a project\'s requirements document, as the console\'s Requirements shows it (the file and its last change)', operation: 'GET /api/projects/:slug/requirements', examples: ['aka project support requirements'] },
  { name: 'project requirements update', usage: 'aka project <name> requirements update <text> | --file <path> [--yes]', does: 'replace the requirements (the console\'s Edit › Save; asks first)', operation: 'GET, PUT /api/projects/:slug/requirements', examples: ['aka project support requirements update "Answer order questions within 2 minutes"', 'aka project support requirements update --file requirements.md --yes'] },
  { name: 'project requirements approve', usage: 'aka project <name> requirements approve', does: 'approve the requirements', operation: null, examples: ['aka project support requirements approve'] },
  { name: 'project team', usage: 'aka project <name> team [--json]', does: 'who holds roles on a project: people and organization groups (a group linked to a directory group passes its roles to the directory group\'s members)', operation: 'GET /api/org/projects/:project/roles', examples: ['aka project support team', 'aka project support team --json'] },
  { name: 'project team add', usage: 'aka project <name> team add <email|group:<id>|entra:<id>> <role>[,<role>…] [--env <env>,…|all] [--json]', does: 'give a person or a group roles on one project (Team write on the project); entra:<id> names the group linked to that Owner-allowed directory group, made (named from the directory) when there is none; --env: the environments the roles apply in (all, or left out: every environment)', operation: 'PUT /api/org/projects/:project/roles', examples: ['aka project support team add ana@acme.com reviewer', 'aka project support team add group:release-managers release-manager --env prod', 'aka project support team add entra:4f1c2b7e-0000-4000-8000-000000000001 approver'] },
  { name: 'project team remove', usage: 'aka project <name> team remove <email|group:<id>|entra:<id>> [--yes] [--json]', does: 'take a person\'s or a group\'s roles on one project away (asks first)', operation: 'DELETE /api/org/projects/:project/roles/:type/:subject', examples: ['aka project support team remove ana@acme.com', 'aka project support team remove entra:4f1c2b7e-0000-4000-8000-000000000001 --yes'] },
  { name: 'agents', usage: 'aka agents', does: 'list agents, with ACCESS from the agent file\'s access: field: public (anyone), signed-in (a widget token, a sign-in or a verified channel), members (the organization\'s members; private is the same) or teams: <ids> (people in those teams)', operation: 'GET /api/agents', examples: ['aka agents'] },
  { name: 'chat', usage: 'aka agent <name> chat [--file agents/<agent>.md]', does: 'a conversation: streamed, y/n approvals (an Owner is also asked about packages held for a security advisory), Ctrl-C stops the turn', operation: 'POST /api/sessions, /messages, /approval, /stop', examples: ['aka agent support chat'] },
  { name: 'run', usage: 'aka agent <name> run "message" [--yes]', does: 'one message, one answer and its files', operation: 'POST /api/sessions, /messages, /approval', examples: ['aka agent support run "Where is my order 1042?"', 'aka agent support run "Summarize this week\'s tickets" --yes'] },
  { name: 'build', usage: 'aka agent <name> edit [description] [--yes] [--session <id> --propose <file…>]', does: 'the builder chat on an agent that exists; approve proposals like Apply all. Built in your chat: --session sends files to the conversation --in-chat started and prints what is still to build; --yes applies them', operation: 'POST /api/builder/sessions, /messages, /apply, /reject, /stop', examples: ['aka agent support edit', 'aka agent support edit "also answer refund questions"', 'aka agent support edit --session s_abc --propose agents/support.md tools/lookup/TOOL.md'] },
  { name: 'build agent', usage: 'aka agent new <name> [description] [--yes] [--in-chat]', does: 'the builder chat for a new agent; approve proposals like Apply all. --in-chat: build it in your AI app or script with your own model (prints the build guide and the session; no model of the organization is used)', operation: 'POST /api/builder/sessions, /messages, /apply, /reject, /stop', examples: ['aka agent new support "Answers customer questions about orders"', 'aka agent new triage', 'aka agent new marketing --in-chat'] },
  // capability 23: Deploy's action button (render and save the deploy files; nothing is deployed) and its 4 · Environments
  { name: 'deploy', usage: 'aka agent <name> deploy <env> | aka deploy all <env> [--target <target>] [--out <folder>] [--json]', does: 'Start locally / Deploy to: render the deploy files for a target and environment, save them (out/deploy-<target>-<env>/) and print the command to run; nothing is deployed', operation: 'GET /api/environments?view=1, /api/deploy/targets, /api/deploy/latest, /api/deploy/:target', examples: ['aka agent support deploy staging', 'aka deploy all production --target docker --out ./deploy'] },
  { name: 'promote', usage: 'aka agent <name> promote <env>', does: 'promote with diff and approvals', operation: null, examples: ['aka agent support promote production'] },
  { name: 'rollback', usage: 'aka agent <name> rollback <env>', does: 'roll back', operation: null, examples: ['aka agent support rollback production'] },
  { name: 'env', usage: 'aka env [name] [--json]', does: 'Deploy › 4 · Environments: each environment, where it runs, its runtime\'s version and connection; or one', operation: 'GET /api/environments?view=1', examples: ['aka env', 'aka env staging --json'] },
  { name: 'env define', usage: 'aka env define <name> [--target <target>] [--json]', does: '+ Define environment on a target (docker unless named); a production one needs the production role', operation: 'GET /api/environments?view=1, /api/deploy/targets; PUT /api/org/environments/:name', examples: ['aka env define staging', 'aka env define production --target docker'] },
  // capability 24: Go live
  { name: 'golive', usage: 'aka golive | aka agent <name> golive [--env <name>] [--json]', does: 'Go live, as the console\'s rows: one line per environment the gateways are tagged with (its gateway, published or not), the selected environment\'s embed snippet and hosted chat page, and the Coming soon items; with no gateway tagged with an environment, today\'s single widget and hosted page', operation: 'GET /api/golive?view=1, /api/environments?view=1, /api/connector, /api/files/gateways.yaml', examples: ['aka golive', 'aka agent support golive --env production'] },
  // Go live's rows (console-review/go-live-after.html): Publish / Update and Unpublish write the project's golive/<env>.yaml
  { name: 'golive publish', usage: 'aka golive publish <env> [--agent <name>] [--hosted-page on|off] [--json]', does: 'Go live › an environment\'s Publish / Update: the widget on in the project\'s golive/<env>.yaml, with the agent (else as the file had it; none: every agent of the project) and the hosted chat page on or off; the environment\'s runtime enforces it. An environment whose gateway is tagged approval: yes is not published (Request approval is coming soon)', operation: 'GET /api/environments?view=1, /api/golive?view=1, /api/connector, /api/files/gateways.yaml, /api/files/<golive file>; PUT /api/files/[projects/<slug>/]golive/<env>.yaml', examples: ['aka golive publish dev --agent support', 'aka golive publish prod --hosted-page off'] },
  { name: 'golive unpublish', usage: 'aka golive unpublish <env> [--json]', does: 'Go live › an environment\'s Unpublish: the widget and the hosted chat page off in the project\'s golive/<env>.yaml (the file and its agents stay)', operation: 'GET /api/environments?view=1, /api/golive?view=1, /api/files/<golive file>; PUT /api/files/[projects/<slug>/]golive/<env>.yaml', examples: ['aka golive unpublish dev'] },
  { name: 'inbox', usage: 'aka inbox [--filter all|forme|team|done] [--search <text>] [--json]', does: 'the items of my teams, as the console\'s Inbox lists them (All, For me, Team, Done with their counts; the search box)', operation: 'GET /api/inbox', examples: ['aka inbox', 'aka inbox --filter forme', 'aka inbox --search refund --json'] },
  { name: 'inbox item', usage: 'aka inbox <id> [--json]', does: 'one Inbox item: its team, its conversation as a thread, and its files; marks it read, as opening it in the console does', operation: 'GET /api/inbox/:id, POST /api/inbox/:id/read', examples: ['aka inbox 42'] },
  { name: 'inbox reply', usage: 'aka inbox reply <id> <text>', does: 'reply to the customer as the team (picks the item up first, as the console does)', operation: 'POST /api/inbox/:id/pick, /messages', examples: ['aka inbox reply 42 "Your refund is on its way."'] },
  { name: 'inbox handback', usage: 'aka inbox handback <id> [note] | aka inbox handback <id> --step <n>', does: 'Hand back to the agent: with a private note for it (the Inbox page) or at a step (the Conversation page), one or the other as in the console', operation: 'POST /api/inbox/:id/handback', examples: ['aka inbox handback 42 "Customer confirmed the address"', 'aka inbox handback 42 --step 2'] },
  { name: 'inbox close', usage: 'aka inbox close <id>', does: 'Close an Inbox item', operation: 'POST /api/inbox/:id/close', examples: ['aka inbox close 42'] },
  { name: 'pick', usage: 'aka inbox pick <id>', does: 'take an Inbox item', operation: 'POST /api/inbox/:id/pick', examples: ['aka inbox pick 42'] },
  { name: 'approve', usage: 'aka inbox approve <id> [note] [--json]', does: 'approve an Inbox item (--json: the server\'s answer, the item as decided)', operation: 'POST /api/inbox/:id/decision', examples: ['aka inbox approve 42', 'aka inbox approve 42 "Looks good"', 'aka inbox approve 42 --json'] },
  { name: 'changes', usage: 'aka inbox changes <id> [note] [--json]', does: 'request changes on an Inbox item (--json: the server\'s answer, the item as decided)', operation: 'POST /api/inbox/:id/decision', examples: ['aka inbox changes 42 "Use the customer\'s first name"', 'aka inbox changes 42 --json'] },
  { name: 'notify', usage: 'aka notify <target> <text>', does: 'post to a channel, team or person', operation: null, examples: ['aka notify support-team "New release is live"'] },
  { name: 'schedule', usage: 'aka agent <name> schedules pause|resume [<id>] [--json]', does: 'a schedule row\'s Pause or Resume: one schedule (without an id, the agent\'s only one; with several, the list and the usage)', operation: 'GET /api/agents/:name/schedules; POST /api/agents/:name/schedules/:id/pause|resume', examples: ['aka agent support schedules pause', 'aka agent support schedules resume 3'] },
  { name: 'connect models', usage: 'aka connect models', does: 'open Settings › Models and providers in the browser to add your model key', operation: 'browser <base>/settings/models-and-providers', examples: ['aka connect models'] },
  { name: 'connect github', usage: 'aka connect github', does: 'open the console\'s Repository page to link GitHub for the organization (Owner); change its repository later with aka project default connect github', operation: 'GET /api/projects/default/repo; browser <base>/repository', examples: ['aka connect github'] },
  { name: 'connect', usage: 'aka connect <vendor>', does: 'open Channels in the browser (secrets are never typed in the terminal); a vendor Channels does not offer is refused with the list it offers', operation: 'browser <base>/settings/channels', examples: ['aka connect slack'] },
  { name: 'audit', usage: 'aka audit [n] [--from <time>] [--to <time>] [--actor <email>] [--action <action>] [--gateway <gateway>] [--project <project>] [--cursor <cursor>] [--export xlsx --out <file>] [--json]', does: 'Audit log (Owner, Admin): the last n audit records, newest first: who, the action, from which surface (console, CLI, SDK, GitHub), where and the reason; filtered as the console\'s Audit log; --export xlsx --out is the same as aka audit export, the main form', operation: 'GET /api/audit[, /api/audit/export?format=xlsx]', examples: ['aka audit', 'aka audit 50', 'aka audit --action gateway.deploy.override --from 2026-12-01', 'aka audit --gateway acme-prod --export xlsx --out audit.xlsx'] },
  { name: 'completion', usage: 'aka completion bash|zsh|fish', does: 'print a shell completion script (Tab completes commands, agent and project names, flags)', operation: 'local', examples: ['aka completion zsh >> ~/.zshrc', 'aka completion bash >> ~/.bashrc', 'aka completion fish > ~/.config/fish/completions/aka.fish'] },
  ...AREA_COMMANDS,
];

export const command = (name: string) => COMMANDS.find((c) => c.name === name);

/** A command's short form for the `aka help` list: its usage without `aka`, up to the first option. */
export const helpLabel = (c: CommandInfo): string => { const w: string[] = []; for (const x of c.usage.split(' | ')[0].split(' ').slice(1)) { if (x.startsWith('[') || x.startsWith('--')) break; w.push(x); } return w.join(' '); };

/** A command as a row of the app's slash menu: its help label (helpLabel) split into the fixed words (up to the first
 *  <placeholder>, choice or quoted text) and the rest; it needs more typed when there is a rest or a required option. The
 *  label stops at a group of options in brackets, `(--url … | --command …)`, as it stops at an option. */
export const slashItemOf = (c: CommandInfo): SlashItem => {
  const all = helpLabel(c).split(' ').filter(Boolean);
  const cut = all.findIndex((t) => t.startsWith('('));
  const label = cut < 0 ? all : all.slice(0, cut);
  const n = label.findIndex((t) => !/^[a-z0-9][a-z0-9-]*$/i.test(t));
  const fixed = n < 0 ? label : label.slice(0, n);
  const rest = n < 0 ? [] : label.slice(n);
  const next = c.usage.split(' | ')[0].split(' ').filter(Boolean).slice(1)[label.length];
  return { words: `/${fixed.join(' ')}`, rest: rest.join(' '), does: c.does, needsArg: rest.length > 0 || (!!next && !next.startsWith('[')), ...(c.operation === null ? { notYet: true } : {}) };
};

/** The app's slash menu: every command of the registry (COMMANDS), one source, so the menu never drifts from
 *  what `aka <command …>` accepts. /help first, then the commands of `aka help` in its order; a command help does not list
 *  goes right after the last row of its area (the first word of its name: `gateway tag` after the other gateway rows),
 *  in the registry's order, else before /exit, which is last. */
export function slashItems(): SlashItem[] {
  const out: Array<{ item: SlashItem; area?: string }> = [];
  const seen = new Set<string>();
  const areaOf = (c: CommandInfo) => c.name.split(' ')[0];
  const add = (item: SlashItem, area?: string) => { const k = `${item.words} ${item.rest}`; if (!seen.has(k)) { seen.add(k); out.push({ item, area }); } };
  add(slashItemOf(command('help')!), 'help');
  // the app's own /shortcuts: scrolling, history and the Mac notes
  add({ words: '/shortcuts', rest: '', does: words('cliMenu.shortcuts', 'cli'), needsArg: false });
  const inHelp = new Set<string>(['help']);
  for (const g of HELP_GROUPS) for (const [name] of g.items) { const c = command(name); if (c) { inHelp.add(c.name); add(slashItemOf(c), areaOf(c)); } }
  for (const c of COMMANDS) {
    if (inHelp.has(c.name)) continue;
    const item = slashItemOf(c);
    const k = `${item.words} ${item.rest}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const area = areaOf(c);
    let at = -1;
    for (let i = out.length - 1; i >= 0; i--) if (out[i].area === area) { at = i; break; }
    out.splice(at < 0 ? out.length : at + 1, 0, { item, area });
  }
  out.push({ item: { words: '/exit', rest: '', does: words('cliMenu.exit', 'cli'), needsArg: false } });
  return out.map((o) => o.item);
}

/** "Usage: …" for a usage error, from the commands' own entries above (the one place a usage line lives). */
export const usageOf = (...names: string[]): string => `Usage: ${names.map((n) => { const c = command(n); if (!c) throw new Error(`usageOf: no command "${n}"`); return c.usage; }).join(' | ')}`;

/** A command's examples under its help (`aka help <command>`, `aka gateway <sub> --help`), from its entry above. */
export const exampleLines = (ui: Pick<Ui, 'grey'>, c: CommandInfo): string => (c.examples.length ? `\n  ${ui.grey('Examples:')}\n${c.examples.map((e) => `    ${e}`).join('\n')}` : '');

/** `aka help` (cli-look-and-feel.md §4.3): the groups, in order, each a list of [command name, short label]. Without a
 *  label, the command's own usage up to its first option is shown (helpLabel), so a changed form shows here by itself. A label
 *  shows only once its command is in COMMANDS, so a new command appears in help when it is registered above. */
export const HELP_GROUPS: Array<{ title: string; items: Array<[name: string, label?: string]> }> = [
  { title: 'Start', items: [['signup', 'signup'], ['login', 'login'], ['logout', 'logout'], ['whoami', 'whoami'], ['status', 'status']] },
  { title: 'Settings', items: [['models', 'models'], ['connect models', 'connect models'], ['connect github', 'connect github'], ['connect', 'connect <service>'], ['config', 'config'], ['engine settings', 'engine settings'], ['engine runtime', 'engine runtime [set agentkubeapp|claude]'], ['features', 'features'], ['webhooks', 'webhooks'], ['webhooks add', 'webhooks add|update|enable|disable|remove|rotate|test'], ['webhooks deliveries', 'webhooks deliveries|delivery|redeliver'], ['org', 'org'], ['org set', 'org set --name'], ['org keep-days', 'org keep-days [<days>]'], ['org access-check', 'org access-check [every-call|5|15|60]'], ['org apps', 'org apps'], ['org apps revoke', 'org apps revoke <app>|<id>'], ['org apps allowed', 'org apps allowed [on|off]']] },
  { title: 'Projects', items: [['new project'], ['projects', 'projects'], ['project', 'project <name>'], ['project repo', 'project <name> repo'], ['project connect github', 'project <name> connect github'], ['project connect repository', 'project <name> connect repository'], ['project disconnect', 'project <name> disconnect'], ['project requirements', 'project <name> requirements'], ['project requirements update', 'project <name> requirements update'], ['project set', 'project <name> set']] },
  { title: 'Repository', items: [['files', 'files [path]'], ['files show', 'files show <path>'], ['files view', 'files view <path>'], ['files history', 'files history <path>'], ['files save', 'files save <path> --file'], ['files delete', 'files delete <path>']] },
  { title: 'Agents', items: [['agents', 'agents'], ['agent-types', 'agent-types [<type>]'],['build agent'], ['show'], ['build'], ['build new', 'agent <name> edit --new'], ['chat'], ['run', 'agent <name> run "…"'], ['delete'], ['check'], ['packages'], ['packages remove'], ['steps'], ['steps set', 'agent <name> steps set --file'], ['agent knowledge'], ['agent knowledge attach', 'agent <name> knowledge attach|detach'], ['agent knowledge test', 'agent <name> knowledge test "…"'], ['agent a2a', 'agent <name> a2a on|off|card']] },
  { title: 'Work', items: [['inbox', 'inbox'], ['inbox item', 'inbox <id>'], ['inbox reply', 'inbox reply'], ['inbox handback', 'inbox handback'], ['inbox close', 'inbox close'], ['pick'], ['approve'], ['changes'], ['inbox files', 'inbox files <id>'], ['conversations', 'conversations'], ['conversation reset', 'conversation <id> reset'], ['notify', 'notify']] },
  { title: 'Gallery', items: [['gallery', 'gallery'], ['gallery preview', 'gallery <template>'], ['gallery create', 'gallery create <template>'], ['gallery download', 'gallery download <template>'], ['gallery import', 'gallery import <file.zip>'], ['gallery unpublish', 'gallery unpublish <template>'], ['gallery hide', 'gallery hide <template>'], ['gallery show', 'gallery show <template>'], ['publish'], ['gallery submissions', 'gallery submissions'], ['gallery review', 'gallery review <submission>'], ['gallery approve', 'gallery approve|reject <submission>']] },
  { title: 'Agent parts', items: [['knowledge', 'knowledge'], ['memory', 'memory'], ['tools', 'tools'], ['tools runs-on', 'tools runs-on'], ['skills', 'skills'], ['mcp', 'mcp'], ['schedules'], ['schedule', 'agent <name> schedules pause|resume'], ['skills sources', 'skills sources'], ['skills browse', 'skills browse <url>'], ['skills import', 'skills import <url>'], ['tools import', 'tools import <url>']] },
  { title: 'Quality', items: [['tests', 'tests'], ['tests case', 'tests <case> [<run>]'], ['test'], ['monitor', 'monitor'], ['monitor org', 'monitor --org'], ['monitor environments', 'monitor --by-environment'], ['monitor stats', 'monitor --stats']] },
  { title: 'Gateway', items: [['gateway install', 'gateway install'], ['gateway pair', 'gateway pair'], ['gateway status', 'gateway status'], ['gateway secrets', 'gateway secrets'], ['gateway disconnect', 'gateway disconnect'], ['gateway sandbox', 'gateway sandbox'], ['gateway deploy', 'gateway deploy <gateway> --env <env>'], ['gateway deploys', 'gateway deploys <gateway>'], ['gateway update via', 'gateway update <gateway> --via <provider>'], ['gateway rollback', 'gateway rollback <gateway>']] },
  { title: 'Release', items: [['env', 'env'], ['env define', 'env define <name>'], ['env delete', 'env delete <name>'], ['env names', 'env names'], ['env runtimes', 'env runtimes'], ['cloud-accounts', 'cloud-accounts'], ['deploy', 'agent <name> deploy <env>'], ['golive'], ['golive publish', 'golive publish <env>'], ['golive unpublish', 'golive unpublish <env>'], ['promote'], ['rollback'], ['cloud-accounts add', 'cloud-accounts add|remove'], ['env protect', 'env protect|unprotect <name>'], ['alm', 'alm'], ['alm connect', 'alm connect|disconnect <provider>'], ['github link', 'github link|unlink|status'], ['audit export', 'audit export --out <file.xlsx>']] },
  { title: 'Team', items: [['members', 'members'], ['groups', 'groups'], ['roles', 'roles'], ['teams', 'teams'], ['teams add', 'teams add|remove <id>'], ['teams notify', 'teams notify <id> · teams bot'], ['teams members', 'teams members <id>'], ['teams sync', 'teams sync'], ['sso', 'sso'], ['sso set', 'sso set|test|remove'], ['sso groups', 'sso groups [add|remove <id>]'], ['sso trusted-apps', 'sso trusted-apps add|remove'],['copies', 'copies [copy|changes|take|keep]'], ['keys', 'keys'], ['keys create', 'keys create|revoke'], ['keys origins', 'keys origins add|remove|enforce'], ['keys embed', 'keys embed on|off|rotate|snippet'], ['audit', 'audit']] },
  { title: 'Policy', items: [['policy', 'policy'], ['policy sync', 'policy sync'], ['policy import', 'policy import <file>'], ['policy pending', 'policy pending'], ['policy approve', 'policy approve|reject <id>'], ['policy scheduled', 'policy scheduled'], ['policy cancel', 'policy cancel <id>'], ['policy recover', 'policy recover [end]'], ['policy recovery-contacts', 'policy recovery-contacts']] },
];
