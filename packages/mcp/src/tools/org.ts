// Org group: the Inbox's acting commands and the organization's settings, READ ONLY. One entry per tool (see ../tool.ts and
// account.ts's whoami). No tool here changes members, groups, roles, policy, SSO, keys, webhooks, teams, apps or the
// organization, and none prints a secret: each runs a command (or the read-only form of one) that shows, never sets, and
// whose answer carries no key, token, client secret, webhook secret or pairing code (keys: the masked form; the embedded
// builder: its public pk_ key only). The set/add/remove/rotate/create/revoke/invite/link/sync forms are not tools.
// Inputs that become words of the command line are checked by the adapter's name guard (`names`, adapter.ts).
import { z } from 'zod/v3';
import { projectRoles } from '@agentkubeapp/core';
import { tool, type ToolEntry } from '../tool.js';

const id = z.string().min(1);
/** A read with no input: `aka <words…> --json`. */
const show = (name: string, command: string, scope: ToolEntry['scope'], line: string[], project = false): ToolEntry =>
  tool({ name, command, scope, hint: 'read', input: {}, ...(project ? { project: true } : {}), line: () => ({ words: line }) });

export const ORG_TOOLS: ToolEntry[] = [
  // ---- the Inbox: an item's files (read); take over, reply, hand back, close (decide) -------------------------------------
  tool<{ id: string }>({
    name: 'list_inbox_files', command: 'inbox files', scope: 'inbox:read', hint: 'read',
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['inbox', 'files', i.id] }),
  }),
  // Take over: the item becomes this person's (another person's pick is refused in the console's words)
  tool<{ id: string }>({
    name: 'pick_inbox_item', command: 'pick', scope: 'inbox:decide', hint: 'write',
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['inbox', 'pick', i.id] }),
  }),
  // the reply goes to the customer and cannot be taken back: the chat app asks the person first
  tool<{ id: string; text: string }>({
    name: 'reply_inbox_item', command: 'inbox reply', scope: 'inbox:decide', hint: 'destructive', world: true,
    input: { id, text: z.string().min(1) }, names: { id: 'option' },
    check: (i) => (i.text.trim() ? [] : ['Usage: aka inbox reply <id> <text>']),
    line: (i) => ({ words: ['inbox', 'reply', i.id, i.text.trim()] }),
  }),
  // Hand back resumes the agent: with a private note (the Inbox page) or at a step (the Conversation page), never both
  tool<{ id: string; note?: string; step?: number }>({
    name: 'hand_back_inbox_item', command: 'inbox handback', scope: 'inbox:decide', hint: 'destructive', world: true,
    input: { id, note: z.string().optional(), step: z.number().int().min(1).optional() }, names: { id: 'option' },
    check: (i) => (i.step !== undefined && i.note?.trim() ? ['Usage: aka inbox handback <id> [note] | aka inbox handback <id> --step <n>. The console offers a private note (Inbox) or a step (Conversation), not both'] : []),
    line: (i) => ({ words: ['inbox', 'handback', i.id, ...(i.note?.trim() ? [i.note.trim()] : [])], flags: { step: i.step !== undefined ? String(i.step) : undefined } }),
  }),
  tool<{ id: string }>({
    name: 'close_inbox_item', command: 'inbox close', scope: 'inbox:decide', hint: 'destructive',
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['inbox', 'close', i.id] }),
  }),

  // ---- the organization: name, id, keep-days, re-check agent access every (show_org: `aka org --json`); connected AI apps --------------------------------------------------------
  show('show_org', 'org', 'org:settings:read', ['org']),
  // your own AI apps; everyone's is its own tool (another scope), so a connection without org:settings:read never asks for it
  show('list_connected_apps', 'org apps', 'account:read', ['org', 'apps']),
  tool({ name: 'list_all_connected_apps', command: 'org apps', scope: 'org:settings:read', hint: 'read', input: {},
    line: () => ({ words: ['org', 'apps'], flags: { all: true } }) }),
  // the switch and its scopes, shown (no on/off: that is the Owner's, in the console or aka)
  show('show_ai_apps_allowed', 'org apps allowed', 'org:settings:read', ['org', 'apps', 'allowed']),

  // ---- people and roles -------------------------------------------------------------------------------------------------
  show('list_members', 'members', 'org:settings:read', ['members']),
  show('list_groups', 'groups', 'org:settings:read', ['groups']),
  show('roles_table', 'roles', 'org:settings:read', ['roles']),
  // `aka project <name> team` runs in main(): its core call, projectRoles()
  tool<{ project: string }>({
    name: 'show_project_team', command: 'project team', scope: 'org:settings:read', hint: 'read',
    input: { project: z.string().min(1) }, names: { project: 'name' },
    line: (i) => ({ words: ['project', i.project, 'team'] }),
    core: ({ client, input }) => projectRoles(client, input.project),
  }),

  // ---- the roles policy (shown; sync, import, approve, reject, cancel and recovery are not tools) ------------------------
  show('show_policy', 'policy', 'org:settings:read', ['policy']),
  show('list_pending_policy_changes', 'policy pending', 'org:settings:read', ['policy', 'pending']),
  show('list_scheduled_policy_changes', 'policy scheduled', 'org:settings:read', ['policy', 'scheduled']),
  show('show_recovery_contacts', 'policy recovery-contacts', 'org:settings:read', ['policy', 'recovery-contacts']),

  // ---- hand-off teams (the current project's) and the Microsoft Teams bot ---------------------------------------------
  show('list_teams', 'teams', 'org:settings:read', ['teams'], true),
  tool<{ id: string }>({
    name: 'list_team_members', command: 'teams members', scope: 'org:settings:read', hint: 'read', project: true,
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['teams', 'members', i.id] }),
  }),
  // the bot's state and App ID (its app password is never shown)
  show('show_teams_bot', 'teams bot', 'org:settings:read', ['teams', 'bot', 'show']),

  // ---- single sign-on (the client secret is never shown: only whether one is set) ---------------------------------------
  show('show_sso', 'sso', 'org:settings:read', ['sso']),
  show('list_sso_groups', 'sso groups', 'org:settings:read', ['sso', 'groups']),
  tool<{ name: string }>({
    name: 'search_sso_groups', command: 'sso groups search', scope: 'org:settings:read', hint: 'read', world: true,
    input: { name: z.string().min(1) }, names: { name: 'option' },
    line: (i) => ({ words: ['sso', 'groups', 'search', i.name] }),
  }),
  show('list_sso_trusted_apps', 'sso trusted-apps', 'org:settings:read', ['sso', 'trusted-apps']),

  // ---- API keys (masked, never a value), allowed origins, the embedded builder (its public pk_ key only) ---------------
  show('list_api_keys', 'keys', 'org:settings:read', ['keys']),
  show('list_allowed_origins', 'keys origins', 'org:settings:read', ['keys', 'origins']),
  show('show_builder_embed', 'keys embed', 'org:settings:read', ['keys', 'embed']),
  tool<{ agent?: string }>({
    name: 'builder_embed_snippet', command: 'keys embed snippet', scope: 'org:settings:read', hint: 'read',
    input: { agent: z.string().optional() },
    line: (i) => ({ words: ['keys', 'embed', 'snippet'], flags: { agent: i.agent?.trim() || undefined } }),
  }),

  // ---- webhooks (never their secrets), cloud-account records, ALM providers, GitHub link -------------------------------
  show('list_webhooks', 'webhooks', 'org:settings:read', ['webhooks']),
  show('list_cloud_accounts', 'cloud-accounts', 'org:settings:read', ['cloud-accounts']),
  show('list_alm_providers', 'alm', 'org:settings:read', ['alm']),
  show('github_status', 'github status', 'account:read', ['github', 'status']),
  // a member's link (Owner, Admin): its own tool under org:settings:read
  tool<{ member: string }>({
    name: 'github_member_status', command: 'github status', scope: 'org:settings:read', hint: 'read',
    input: { member: z.string().min(1) },
    line: (i) => ({ words: ['github', 'status'], flags: { member: i.member.trim() } }),
  }),
];
