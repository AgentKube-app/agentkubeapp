// The commands in this folder, for the one registry in ../commands.ts (help, usage, the operation each calls).
import type { CommandInfo } from '../commands.js';

export const AREA_COMMANDS: CommandInfo[] = [
  { name: 'whoami', usage: 'aka whoami [--json]', does: 'who and where you are: email, workspace, role, server', operation: 'GET /api/auth/me' },
  { name: 'models', usage: 'aka models [--json]', does: 'models and providers: the defaults, which keys are set', operation: 'GET /api/providers' },
  { name: 'models test', usage: 'aka models test <provider>[/<model>] [--json]', does: 'one tiny call to a provider\'s model', operation: 'POST /api/providers/test' },
  { name: 'config', usage: 'aka config [project <slug> | colour auto|off] [--json]', does: 'local settings: the server, the project commands act in, colour', operation: 'local' },
  { name: 'projects', usage: 'aka projects [--json]', does: 'list projects', operation: 'GET /api/projects' },
  { name: 'show', usage: 'aka <agent> show [--json]', does: 'an agent\'s steps, guardrails, tools, knowledge and memory', operation: 'GET /api/agents, /api/agents/:name' },
  { name: 'delete', usage: 'aka <agent> delete [--yes]', does: 'delete an agent and its files (type the name to confirm)', operation: 'DELETE /api/agents/:name' },
  { name: 'conversations', usage: 'aka conversations [--agent <name>] [--json]', does: 'past conversations', operation: 'GET /api/sessions?source=use' },
  { name: 'conversation', usage: 'aka conversation <id> [--json]', does: 'one conversation: the transcript and files', operation: 'GET /api/sessions/:id' },
  { name: 'tests', usage: 'aka tests [--agent <name>] [--json]', does: 'test cases and their last run', operation: 'GET /api/tests' },
  { name: 'knowledge', usage: 'aka knowledge [--json]', does: 'knowledge sources', operation: 'GET /api/knowledge' },
  { name: 'knowledge add', usage: 'aka knowledge add <file>… [--json]', does: 'upload files to knowledge and wait for the index', operation: 'POST /api/knowledge/uploads; GET /api/knowledge/jobs/:id' },
  { name: 'knowledge test', usage: 'aka knowledge test "<question>" [--json]', does: 'the passages a question finds', operation: 'POST /api/knowledge/test' },
  { name: 'memory', usage: 'aka <agent> memory [accept|dismiss <id>] [--json]', does: 'what an agent remembers, and the facts it proposes', operation: 'GET /api/memory/:agent; POST /api/memory/:agent/proposals/:id' },
  { name: 'tools', usage: 'aka tools [--json]', does: 'tools', operation: 'GET /api/tools' },
  { name: 'tools test', usage: 'aka tools test <tool> [--args \'{"name":"value"}\'] [--json]', does: 'run a tool once', operation: 'POST /api/tools/:name/test' },
  { name: 'skills', usage: 'aka skills [--json]', does: 'skills', operation: 'GET /api/skills' },
  { name: 'mcp', usage: 'aka mcp [--json]', does: 'MCP servers and their actions', operation: 'GET /api/actions' },
  { name: 'mcp reconnect', usage: 'aka mcp reconnect [server] [--json]', does: 'reconnect the MCP servers', operation: 'POST /api/actions/reconnect' },
  { name: 'members', usage: 'aka members [--json]', does: 'members and invitations', operation: 'GET /api/org/members' },
  { name: 'members invite', usage: 'aka members invite <email> --role <role>', does: 'invite someone to the workspace', operation: 'POST /api/org/members' },
  { name: 'keys', usage: 'aka keys [--json]', does: 'API keys (their secrets are never shown)', operation: 'GET /api/access' },
];
