// The CLI reference (docs/reference/cli.md), written from the command list: each command's usage, what it does and its
// examples, grouped as `aka help` groups them. The docs are never edited by hand, so they can't drift from the CLI; a test
// fails when the file is out of date (AKA_WRITE_REFERENCE=1 rewrites it).
import { COMMANDS, HELP_GROUPS, NOT_AVAILABLE, command, helpLabel, type CommandInfo } from './commands.js';
import './commands/gateway.js'; // registers the gateway's commands in COMMANDS

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Examples that say more than the usage line itself (`aka signup` under `aka signup` adds nothing). */
const examplesBeyondUsage = (c: CommandInfo) => c.examples.filter((e) => !c.usage.split(/ \| (?=aka )/).includes(e));

function entry(c: CommandInfo): string {
  return [
    `### ${helpLabel(c)}`,
    '',
    '```bash',
    ...c.usage.split(/ \| (?=aka )/),
    '```',
    '',
    `${c.does.charAt(0).toUpperCase()}${c.does.slice(1)}.${c.operation === null ? ` *(${NOT_AVAILABLE})*` : ''}`,
    '',
    ...(examplesBeyondUsage(c).length ? ['```bash', ...examplesBeyondUsage(c), '```', ''] : []),
  ].join('\n');
}

/** The whole of docs/reference/cli.md. */
export function cliReference(): string {
  const seen = new Set<string>();
  const groups = HELP_GROUPS.map((g) => ({ title: g.title, cmds: g.items.map(([n]) => command(n)).filter((c): c is CommandInfo => !!c && !seen.has(c.name) && !!seen.add(c.name)) }));
  // commands the help list leaves out (subcommands): with their parent's group (the same first word), else under "More"
  const first = (c: CommandInfo) => c.usage.split(' ')[1] === 'agent' ? 'agent' : c.name.split(' ')[0];
  const rest: CommandInfo[] = [];
  for (const c of COMMANDS.filter((x) => !seen.has(x.name) && x.name !== 'help')) {
    const g = groups.find((x) => x.cmds.some((o) => first(o) === first(c)));
    if (g) { const at = g.cmds.map(first).lastIndexOf(first(c)); g.cmds.splice(at + 1, 0, c); } else rest.push(c);
    seen.add(c.name);
  }
  if (rest.length) groups.push({ title: 'More', cmds: rest });
  const live = groups.filter((g) => g.cmds.length);
  return [
    '# CLI reference',
    '',
    '<!-- Generated from the command list (packages/cli/src/commands.ts, commands/registry.ts, commands/gateway.ts).',
    '     Do not edit by hand: change a command there, then run AKA_WRITE_REFERENCE=1 npx vitest run test/reference.test.ts',
    '     in packages/cli. A test fails when this file is out of date. -->',
    '',
    `\`aka\` (also \`agentkubeapp\`) is AgentKubeApp's command line. Install it with \`npm install -g agentkubeapp\`, sign in with`,
    '`aka login`, and see [CLI quickstart](../start/cli-quickstart.md) for a first agent.',
    '',
    '- Two ways to run the same commands: type `aka` to open the home and run commands inside it, or run `aka agents`',
    '  straight from your shell for a one-off.',
    '- One grammar: the thing, which one, then the verb: `aka agent support chat`, `aka project new support`,',
    '  `aka inbox approve 42`.',
    '- `aka help` lists the commands; `aka help <command>` (for example `aka help agent`) prints usage and examples.',
    '- `--json` prints the server\'s answer for scripts, `--plain` drops colour and the header, `--yes` answers the',
    '  confirmations, `--project <slug>` acts in another project.',
    '- Tab completion: `aka completion bash|zsh|fish` prints the script for your shell (agent and project names complete',
    '  live).',
    '',
    `${COMMANDS.length - 1} commands. Those marked *${NOT_AVAILABLE}* are listed so scripts can rely on the names; they do nothing yet.`,
    '',
    '**On this page**',
    '',
    ...live.map((g) => `- [${g.title}](#${slug(g.title)})`),
    '',
    ...live.flatMap((g) => [`## ${g.title}`, '', ...g.cmds.map(entry)]),
    '## Related',
    '',
    '- [CLI quickstart](../start/cli-quickstart.md)',
    '- [Agent file format](agent-file-format.md)',
    '- [Troubleshooting](troubleshooting.md)',
    '',
  ].join('\n');
}
