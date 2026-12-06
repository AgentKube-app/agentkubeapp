// How an `aka` command is written, for every place that prints one: the CLI's hints, the builder's words to someone
// building in the terminal, the console's notes. One grammar: the thing, which one, then the verb (`aka agent support
// chat`, `aka project new support`, `aka inbox approve 42`). If a form changes, it changes here (and in the CLI's
// translation, packages/cli/src/grammar.ts), and every hint follows.

const line = (...words: string[]) => ['aka', ...words].join(' ');

export const CLI_FORM = {
  /** `aka agent <name> [verb …]` */
  agent: (name: string, ...rest: string[]) => line('agent', name, ...rest),
  /** `aka agent new <name> […]`: the builder for a new agent. */
  newAgent: (name = '<name>', ...rest: string[]) => line('agent', 'new', name, ...rest),
  /** `aka agent <name> edit […]`: the builder for an agent that exists. */
  editAgent: (name: string, ...rest: string[]) => line('agent', name, 'edit', ...rest),
  /** `aka project new <name>` */
  newProject: (name = '<name>') => line('project', 'new', name),
  /** `aka inbox <verb> …` */
  inbox: (...rest: string[]) => line('inbox', ...rest),
};
