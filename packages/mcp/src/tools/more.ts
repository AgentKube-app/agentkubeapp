// More group: the builder chat, agent delete and publish, deploy, project settings and team, conversation reset, delete
// and files, the Repository's Viewer, the audit export, members and groups. One entry per tool (see ../tool.ts).
// Nothing here passes --yes: a command that asks y/N first is refused by the CLI here (no one answers), unless the door's
// approval gate (approval-rules.ts) parks it in the Inbox and runs it once approved. What would write a file on this
// machine returns the contents instead: deploy with the door-only --files-inline, the files and the audit export as core
// calls (the same @agentkubeapp/core calls the commands make, see CoreCall).
import { z } from 'zod/v3';
import { askConversationUpload, audit, conversationFileList, getBytes, getFile, viewConversationFile, viewRepositoryFile, type AgentKubeApp, type AuditRecord, type BuilderBlock, type Client, type ProjectGitHubList, type RepoChoice, type ViewAnswer } from '@agentkubeapp/core';
import { AI_APP_CALLER, LARGE_FILE_BYTES, UPLOAD_HEADER, auditCommitOf, auditFromOf, words, type BuildFile, type NextItem } from '@agentkubeapp/spec';
import { tool, type ToolEntry } from '../tool.js';

/** connect_project_github without a repository: what to choose from, then the links the person opens in a browser. */
const repositoriesTextOf = (data: unknown, _input: unknown, o: { publicUrl?: string }): string => {
  const d = data as { choices?: RepoChoice[]; github?: ProjectGitHubList };
  if (!d.choices) return JSON.stringify(data);
  const g = d.github;
  return [
    ...d.choices.map((x) => `${x.label}${x.inUse ? ` (${x.inUse})` : ''}`),
    ...(g ? [
      ...(g.note ? [g.note] : []), ...g.accounts.flatMap((a) => (a.problem ? [a.problem] : [])),
      ...(g.add.url ? [`${g.add.label}: ${g.add.url}`] : []), g.other.allowed ? `${g.other.label}: ${(o.publicUrl ?? '').replace(/\/+$/, '')}${g.other.url}` : g.other.title,
      ...(d.choices.some((x) => !x.inUse) ? [] : [g.add.note]),
    ] : []),
  ].join('\n');
};

const id = z.string().min(1);
const opt = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

// ---- the builder chat (aka agent new <name> / aka agent <name> edit), one step per tool; nothing is applied by itself ----
/** What to do next with proposals, said in the answer. */
const PROPOSALS_NEXT = 'Proposed changes are not applied yet: show them to the person, then call apply_build_proposal to apply them all, or reject_build_proposal to dismiss them.';

/** A file the AI app sends on a turn built in its chat: the whole file, or a diff for a file that exists. */
type SentFile = { path: string; content?: string; diff?: string };

/** One builder turn: the message sent, the builder's answer collected (its words, questions, notices, playback and the
 *  proposed files), as the CLI's builder chat reads the same stream. Built in this chat (a session made with caller ai-app):
 *  `files` are the AI app's files, and the answer carries what is still to build (`next`, one line each) and `ready`. */
export async function builderTurn(sdk: AgentKubeApp, session: string, message: string, o: { files?: SentFile[]; role?: 'user' | 'assistant' } = {}): Promise<Record<string, unknown>> {
  let said = '';
  const questions: Array<{ question: string; options: string[] }> = [];
  const notices: string[] = [];
  const errors: string[] = [];
  const proposals: BuilderBlock[] = [];
  let playback: unknown;
  let next: { items: NextItem[]; ready: boolean; text: string } | undefined;
  await sdk.builderSend(session, message, (ev) => {
    if (ev.type === 'text' && typeof ev.delta === 'string') said += ev.delta;
    if (ev.type === 'error' && typeof ev.message === 'string') errors.push(ev.message);
    if (ev.type !== 'block' || !ev.block || typeof ev.block !== 'object') return;
    const b = ev.block as { type: string; text?: string; options?: string[]; questions?: Array<{ question: string; options: string[] }> };
    if (b.type === 'source' || b.type === 'diff' || b.type === 'proposal') proposals.push(ev.block as BuilderBlock);
    else if (b.type === 'question') questions.push({ question: b.text ?? '', options: b.options ?? [] });
    else if (b.type === 'ask') for (const q of b.questions ?? []) questions.push({ question: q.question, options: q.options ?? [] });
    else if (b.type === 'notice') notices.push(b.text ?? '');
    else if (b.type === 'playback') playback = ev.block;
    else if (b.type === 'next') next = ev.block as unknown as typeof next;
  }, undefined, { ...(o.files ? { files: o.files.map((f): BuildFile => (typeof f.diff === 'string' ? { path: f.path, diff: f.diff } : { path: f.path, content: f.content ?? '' })) } : {}), ...(o.role ? { role: o.role } : {}) });
  if (next) {
    // built in this chat: the next list (its text is also a notice, said once here)
    return {
      session, ...(said.trim() ? { text: said.trim() } : {}), notices: notices.filter((n) => n !== next!.text), proposals,
      ...(errors.length ? { errors } : {}), next: next.items.map((i) => i.text), ready: next.ready, then: next.text,
    };
  }
  return {
    session, text: said.trim(), questions, notices, ...(playback ? { playback } : {}), proposals,
    ...(errors.length ? { errors } : {}), ...(proposals.length ? { next: PROPOSALS_NEXT } : {}),
  };
}

/** A builder conversation on an agent (`exists`: change it; else a new one), refused as the CLI refuses it: a new agent's
 *  name taken, a change to an agent that is not there. Always built in this chat, by the AI app's own model: the answer
 *  carries the build guide and what is still to build (AgentKube.app's builder is the console's, the CLI's and the SDK's). */
async function startBuild(sdk: AgentKubeApp, name: string, message: string, exists: boolean): Promise<Record<string, unknown>> {
  const there = (await sdk.agents()).some((a) => a.name === name);
  if (exists && !there) throw new Error(`No agent called "${name}". A new one: new_agent.`);
  if (!exists && there) throw new Error(`An agent called "${name}" exists already. Change it: edit_agent.`);
  const made = await sdk.createBuilderSession(name, { caller: AI_APP_CALLER });
  const turn = await builderTurn(sdk, made.id, message, { role: 'user' });
  return { agent: name, guide: made.guide ?? '', ...turn };
}

/** The next message of a build started here; one the console's or the CLI's builder answers is refused, nothing sent. */
async function continueBuild(sdk: AgentKubeApp, session: string, message: string, o: { files?: SentFile[]; role?: 'user' | 'assistant' }): Promise<Record<string, unknown>> {
  if ((await sdk.builderSession(session)).caller !== AI_APP_CALLER) throw new Error(words('buildInChat.notThisChat', 'sdk'));
  return builderTurn(sdk, session, message, o);
}

/** What a builder turn says, in the order the AI app needs it: the session first, the files' own text never (the app sent
 *  them), what was taken, refused or asked, then what is still to build. */
type TurnAnswer = { session?: string; text?: string; notices?: string[]; errors?: string[]; questions?: Array<{ question: string; options: string[] }>; proposals?: BuilderBlock[]; next?: string[] | string; then?: string };
const pathsOf = (blocks: BuilderBlock[] | undefined): string[] => (blocks ?? []).flatMap((b) => (b.type === 'proposal' ? [] : [b.path]));
function turnLines(d: TurnAnswer): string[] {
  const taken = pathsOf(d.proposals);
  return [
    ...(d.text ? [d.text] : []), ...(taken.length ? [words('buildInChat.taken', 'sdk', { paths: taken.join(', ') })] : []),
    ...(d.notices ?? []), ...(d.errors ?? []),
    ...(d.questions ?? []).map((q) => (q.options.length ? `${q.question} (${q.options.join(' | ')})` : q.question)),
    ...(d.then ? [d.then] : typeof d.next === 'string' ? [d.next] : []),
  ];
}
const sessionLine = (id: string | undefined) => words('buildInChat.session', 'sdk', { id: String(id ?? '') });
const turnTextOf = (data: unknown): string => { const d = data as TurnAnswer; return [sessionLine(d.session), ...turnLines(d)].join('\n'); };
/** new_agent and edit_agent: the session, the rule and the next list come before the guide, and the guide is whole. */
const startTextOf = (data: unknown): string => {
  const d = data as TurnAnswer & { guide?: string };
  return [[sessionLine(d.session), words('buildInChat.sendWith', 'sdk'), words('buildInChat.onlyHere', 'sdk'), ...turnLines(d)].join('\n'), ...(d.guide ? [d.guide] : [])].join('\n\n');
};
/** The whole proposal: every path first, then each file or change in full. */
const proposalTextOf = (data: unknown): string => {
  const d = data as { session: string; status?: string; pending: Array<{ type: string; path: string; content?: string; diff?: string }> };
  if (!d.pending.length) return [sessionLine(d.session), NOTHING_PENDING].join('\n');
  return [[sessionLine(d.session), words('buildInChat.proposed', 'sdk', { paths: d.pending.map((p) => p.path).join(', ') })].join('\n'),
    ...d.pending.map((p) => `== ${p.path}\n${p.content ?? p.diff ?? ''}`)].join('\n\n');
};

const sentFiles = z.array(z.object({ path: z.string().min(1), content: z.string().optional(), diff: z.string().optional() })).optional();
/** Each file is whole or a diff, never both or neither. */
const filesProblems = (files: SentFile[] | undefined): string[] => ((files ?? []).some((f) => (typeof f.content === 'string') === (typeof f.diff === 'string')) ? [words('buildInChat.problem.shape', 'sdk')] : []);

/** The proposals a builder conversation has not applied yet (GET /api/builder/sessions/:id), as the blocks Apply all sends. */
async function pendingOf(sdk: AgentKubeApp, session: string): Promise<BuilderBlock[]> {
  const s = await sdk.builderSession(session);
  return (s.pending ?? []).map((p): BuilderBlock => (p.type === 'diff' ? { type: 'diff', path: p.path, diff: p.diff, applies: true } : { type: 'source', path: p.path, content: p.content }));
}
const NOTHING_PENDING = 'This builder conversation has no proposed change waiting.';

// ---- file contents in the answer (never saved on the door's machine) -------------------------------------------------
/** At most this many bytes of contents per call (a file's or all files' together); past it, the size only. */
export const MAX_BYTES = 1024 * 1024;
/** The kinds the Viewer shows as text (the CLI prints them). */
const TEXT_KINDS = new Set(['text', 'markdown', 'table']);
const omitted = (size: number) => ({ size, omitted: true, note: `More than ${MAX_BYTES} bytes in one answer: not returned. Download it in the console or with the aka command.` });
/** Bytes as text when they are UTF-8 with no NUL (else base64), or only their size past `room`. */
export function contents(bytes: Uint8Array, room = MAX_BYTES): Record<string, unknown> {
  if (bytes.length > room) return omitted(bytes.length);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.includes('\u0000')) return { size: bytes.length, encoding: 'utf8', content: text };
  } catch { /* not text */ }
  return { size: bytes.length, encoding: 'base64', content: Buffer.from(bytes).toString('base64') };
}
/** A Viewer answer with its contents: text kinds as text, an archive's entries, a site's preview link, anything else the
 *  original bytes (base64), as the CLI's `files view` shows or saves them. */
async function viewed(c: Client, a: ViewAnswer): Promise<Record<string, unknown>> {
  const head = { name: a.name, kind: a.kind, type: a.type, size: a.size, ...(a.note ? { note: a.note } : {}) };
  if (a.kind === 'site') return { ...head, link: a.link };
  // a website in a zip a person sent: the AI app asks the person before a link is made
  if (a.siteOffer) return { ...head, next: words('files.site.askFirst', 'sdk', { title: a.siteOffer.title, text: a.siteOffer.text }), entries: a.entries ?? [] };
  if (a.kind === 'tree') return { ...head, entries: a.entries ?? [] };
  if (a.size > MAX_BYTES) return { ...head, ...omitted(a.size) };
  const bytes = await getBytes(c, TEXT_KINDS.has(a.kind) ? a.link : a.download, { whenReady: true });
  return { ...head, ...contents(bytes) };
}

/** The command that sends a file in parts: each part read from the file and sent as it is; stops at the first one refused. */
export const sendCommandOf = (url: string, u: { upload: string; partBytes: number; parts: number }): string =>
  `f='PATH_TO_FILE'; i=0; while [ $i -lt ${u.parts} ]; do dd if="$f" bs=${u.partBytes} skip=$i count=1 2>/dev/null | curl -sS --fail-with-body -X PUT -H '${UPLOAD_HEADER}: ${u.upload}' -H 'content-type: application/octet-stream' --data-binary @- "${url}?part=$i" || break; i=$((i+1)); done`;

// ---- the audit export as CSV ------------------------------------------------------------------------------------------
/** At most this many audit rows in one answer (the Excel export, `aka audit export`, has them all). */
export const MAX_AUDIT_ROWS = 10_000;
const AUDIT_COLUMNS = ['time', 'actor', 'roles', 'action', 'subject', 'from', 'gateway', 'environment', 'project', 'reason', 'commit'] as const;
const cell = (v: unknown) => { const s = v === undefined || v === null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const auditRow = (r: AuditRecord) => [r.at, r.actor, (r.roles ?? []).join(', '), r.action, r.subject, auditFromOf(r, 'cli'), r.gateway, r.environment, r.project, r.reason, auditCommitOf(r)?.commit].map(cell).join(',');
type AuditInput = { from?: string; to?: string; actor?: string; action?: string; gateway?: string; project?: string };
const auditFilters = (i: AuditInput) => ({ from: opt(i.from), to: opt(i.to), actor: opt(i.actor), action: opt(i.action), gateway: opt(i.gateway), project: opt(i.project) });

/** Comma lists as typed (`a,b`). */
const commaList = z.string().min(1);
/** One email (members invite: never a list or a file). */
const oneEmail = (e: string) => (/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e.trim()) ? [] : [`One email address: ${e}`]);

export const MORE_TOOLS: ToolEntry[] = [
  // ---- the builder ----------------------------------------------------------------------------------------------------
  // built in this chat, always (the answer gives the build guide)
  tool<{ name: string; message: string }>({ name: 'new_agent', command: 'build agent', scope: 'agents:write', hint: 'write', guide: 'builder', project: true,
    input: { name: z.string().min(1), message: z.string().min(1) }, names: { name: 'agent' },
    line: (i) => ({ words: ['agent', 'new', i.name] }),
    core: ({ sdk, input }) => startBuild(sdk, input.name, input.message, false), text: startTextOf }),
  tool<{ name: string; message: string }>({ name: 'edit_agent', command: 'build', scope: 'agents:write', hint: 'write', guide: 'builder', project: true,
    input: { name: z.string().min(1), message: z.string().min(1) }, names: { name: 'agent' },
    line: (i) => ({ words: ['agent', i.name, 'edit'] }),
    core: ({ sdk, input }) => startBuild(sdk, input.name, input.message, true), text: startTextOf }),
  // the next message of a build new_agent or edit_agent started here: the files (each { path, content } or { path, diff }), and whose words the message is (role)
  tool<{ session: string; message?: string; files?: SentFile[]; role?: 'user' | 'assistant' }>({ name: 'builder_message', command: 'build', scope: 'agents:write', hint: 'write', guide: 'builder',
    input: { session: id, message: z.string().optional(), files: sentFiles, role: z.enum(['user', 'assistant']).optional() }, names: { session: 'option' },
    check: (i) => [...(!i.message?.trim() && !i.files?.length ? ['Send a message, files, or both.'] : []), ...filesProblems(i.files)],
    line: (i) => ({ words: ['agent', 'edit'], flags: { session: i.session } }),
    core: ({ sdk, input }) => continueBuild(sdk, input.session, input.message ?? '', { ...(input.files ? { files: input.files } : {}), ...(input.role ? { role: input.role } : {}) }), text: turnTextOf }),
  tool<{ session: string }>({ name: 'show_build_proposal', command: 'build', scope: 'agents:write', hint: 'read',
    input: { session: id }, names: { session: 'option' },
    line: (i) => ({ words: ['agent', 'edit'], flags: { session: i.session } }),
    core: async ({ sdk, input }) => { const s = await sdk.builderSession(input.session); return { session: s.id, status: s.status, pending: s.pending ?? [] }; }, text: proposalTextOf }),
  // Apply all, only when asked: the server's Proposals interface writes the files
  tool<{ session: string }>({ name: 'apply_build_proposal', command: 'build', scope: 'agents:write', hint: 'destructive',
    input: { session: id }, names: { session: 'option' },
    line: (i) => ({ words: ['agent', 'edit'], flags: { session: i.session } }),
    core: async ({ sdk, input }) => {
      const blocks = await pendingOf(sdk, input.session);
      if (!blocks.length) throw new Error(NOTHING_PENDING);
      return { session: input.session, ...(await sdk.applyProposals(input.session, blocks)) };
    } }),
  tool<{ session: string; reason?: string }>({ name: 'reject_build_proposal', command: 'build', scope: 'agents:write', hint: 'write',
    input: { session: id, reason: z.string().optional() }, names: { session: 'option' },
    line: (i) => ({ words: ['agent', 'edit'], flags: { session: i.session } }),
    core: async ({ sdk, input }) => {
      const blocks = await pendingOf(sdk, input.session);
      if (!blocks.length) throw new Error(NOTHING_PENDING);
      for (const b of blocks) if (b.type !== 'proposal') await sdk.builderReject(input.session, { blockType: b.type, path: b.path, ...(opt(input.reason) ? { reason: opt(input.reason) } : {}) });
      return { session: input.session, rejected: blocks.map((b) => (b.type === 'proposal' ? b.id : b.path)) };
    } }),
  tool<{ session: string }>({ name: 'stop_build', command: 'build', scope: 'agents:write', hint: 'write',
    input: { session: id }, names: { session: 'option' },
    line: (i) => ({ words: ['agent', 'edit'], flags: { session: i.session } }),
    core: ({ sdk, input }) => sdk.builderStop(input.session) }),

  // ---- agents: delete, publish, deploy --------------------------------------------------------------------------------
  // keeps the agent's memory unless keep_memory is false (the console's box, on by default)
  tool<{ name: string; keep_memory?: boolean }>({ name: 'delete_agent', command: 'delete', scope: 'agents:write', hint: 'destructive', project: true,
    input: { name: z.string().min(1), keep_memory: z.boolean().optional() }, names: { name: 'agent' },
    line: (i) => ({ words: ['agent', i.name, 'delete'], flags: i.keep_memory === false ? { 'remove-memory': true } : { 'keep-memory': true } }) }),
  // to this organization only: everyone (global) and unverified are refused here, before anything is sent
  tool<{ name: string; title?: string; description?: string; category?: string; sample?: string; readme?: string; scope?: string; unverified?: boolean }>({
    name: 'publish_agent', command: 'publish', scope: 'agents:write', hint: 'destructive', world: true, project: true,
    input: { name: z.string().min(1), title: z.string().optional(), description: z.string().optional(), category: z.string().optional(), sample: z.string().optional(), readme: z.string().optional(), scope: z.string().optional(), unverified: z.boolean().optional() },
    names: { name: 'agent' },
    check: (i) => [
      ...(i.scope !== undefined && i.scope !== 'org' ? [`AI apps publish to your organization only (scope org), not "${i.scope}": publish for everyone with aka agent ${i.name} publish --scope global.`] : []),
      ...(i.unverified ? ['AI apps never publish unverified templates: use aka agent <name> publish --unverified.'] : []),
    ],
    line: (i) => ({ words: ['agent', i.name, 'publish'], flags: { scope: 'org', title: opt(i.title), description: opt(i.description), category: opt(i.category), sample: opt(i.sample), readme: i.readme } }) }),
  // the rendered files come back in the answer (--files-inline, the door's own option): nothing is written or deployed
  tool<{ name: string; env: string; target?: string }>({ name: 'deploy_agent', whole: true, command: 'deploy', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().min(1), env: z.string().min(1), target: z.string().optional() }, names: { name: 'agent', env: 'option' },
    line: (i) => ({ words: ['agent', i.name, 'deploy', i.env], flags: { target: opt(i.target), 'files-inline': true } }) }),
  tool<{ env: string; target?: string }>({ name: 'deploy_all', whole: true, command: 'deploy', scope: 'agents:read', hint: 'read', project: true,
    input: { env: z.string().min(1), target: z.string().optional() }, names: { env: 'option' },
    line: (i) => ({ words: ['deploy', 'all', i.env], flags: { target: opt(i.target), 'files-inline': true } }) }),

  // ---- projects -------------------------------------------------------------------------------------------------------
  tool<{ project: string; name?: string; type?: string; approval?: 'on' | 'off'; environments?: string; agents?: string }>({
    name: 'set_project', command: 'project set', scope: 'agents:write', hint: 'destructive',
    input: { project: z.string().min(1), name: z.string().optional(), type: z.string().optional(), approval: z.enum(['on', 'off']).optional(), environments: z.string().optional(), agents: z.string().optional() },
    names: { project: 'agent' },
    line: (i) => ({ words: ['project', i.project, 'set'], flags: { name: opt(i.name), type: opt(i.type), approval: i.approval, environments: opt(i.environments), agents: opt(i.agents) } }) }),
  // no repository: the list and GitHub's links, nothing connected (so nothing to approve)
  tool<{ project: string; repository?: string; branch?: string }>({ name: 'connect_project_github', command: 'project connect github', scope: 'agents:write', hint: 'destructive', world: true,
    input: { project: z.string().min(1), repository: z.string().min(3).optional(), branch: z.string().optional() }, names: { project: 'agent', repository: 'option' },
    line: (i) => ({ words: ['project', i.project, 'connect', 'github', ...(i.repository === undefined ? [] : [i.repository])], flags: { branch: opt(i.branch) } }), text: repositoriesTextOf }),
  tool<{ project: string }>({ name: 'disconnect_project', command: 'project disconnect', scope: 'agents:write', hint: 'destructive', world: true,
    input: { project: z.string().min(1) }, names: { project: 'agent' },
    line: (i) => ({ words: ['project', i.project, 'disconnect'] }) }),
  // who: an email, group:<id> or entra:<id>; roles: one or more, comma-separated; env: environments, comma-separated, or all
  tool<{ project: string; who: string; roles: string; env?: string }>({ name: 'add_project_member', command: 'project team add', scope: 'members:write', hint: 'write',
    input: { project: z.string().min(1), who: z.string().min(1), roles: commaList, env: z.string().optional() }, names: { project: 'agent', who: 'option', roles: 'option' },
    line: (i) => ({ words: ['project', i.project, 'team', 'add', i.who, i.roles], flags: { env: opt(i.env) } }) }),
  tool<{ project: string; who: string }>({ name: 'remove_project_member', command: 'project team remove', scope: 'members:write', hint: 'destructive',
    input: { project: z.string().min(1), who: z.string().min(1) }, names: { project: 'agent', who: 'option' },
    line: (i) => ({ words: ['project', i.project, 'team', 'remove', i.who] }) }),

  // ---- conversations ----------------------------------------------------------------------------------------------------
  tool<{ id: string; step?: number }>({ name: 'reset_conversation', command: 'conversation reset', scope: 'agents:write', hint: 'destructive', project: true,
    input: { id, step: z.number().int().min(1).optional() }, names: { id: 'option' },
    line: (i) => ({ words: ['conversation', i.id, 'reset'], flags: { step: i.step === undefined ? undefined : String(i.step) } }) }),
  tool<{ id: string }>({ name: 'delete_conversation', command: 'conversation delete', scope: 'agents:write', hint: 'destructive', project: true,
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['conversation', i.id, 'delete'] }) }),
  tool<{ id: string }>({ name: 'delete_unsaved_conversation_files', command: 'conversation files', scope: 'agents:write', hint: 'destructive', project: true,
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['conversation', i.id, 'files', 'delete-unsaved'] }) }),
  // a file on the person's computer: the AI app's own command line sends it to the one-time address, an exact copy; the
  // conversation's limit rises to its size (at most 200 MB)
  tool<{ id: string; name: string; size: number }>({ name: 'send_conversation_file', command: 'conversation files', scope: 'agents:write', hint: 'write', project: true,
    does: 'Send a file from the person\'s computer (a video, sound, image, document, zip; up to 200 MB) to a conversation, for its agent\'s tools. Give its name and exact size in bytes; answers a command to run in your terminal that sends it',
    input: { id, name: z.string().min(1).max(200), size: z.number().int().min(1).max(LARGE_FILE_BYTES) }, names: { id: 'option', name: 'option' },
    line: (i) => ({ words: ['conversation', i.id, 'files', 'send', i.name] }),
    core: async ({ client, input, publicUrl }) => {
      const u = await askConversationUpload(client, input.id, input.name, { size: input.size, raise: true });
      return { name: u.name, size: u.size, until: u.until, command: sendCommandOf(`${(publicUrl ?? '').replace(/\/+$/, '')}/console/api/sessions/${encodeURIComponent(input.id)}/files/${encodeURIComponent(u.name)}`, u) };
    },
    text: (d) => { const r = d as { name: string; until: string; command: string }; return `Run this in your terminal (sh or bash), with the file's path in place of PATH_TO_FILE. It works once, until ${r.until}:\n${r.command}\nWhen it prints "done", ${r.name} is in the conversation: the agent's tools use it by that name. Without a terminal, ask the person to attach it in the console.`; } }),
  // the Viewer's answer with the file's contents (text as text, anything else base64, at most MAX_BYTES). `open_site` is the
  // person's yes; it goes in the core call only, never as --yes on the line
  tool<{ id: string; name: string; entry?: string; open_site?: boolean }>({ name: 'view_conversation_file', whole: true, command: 'conversation files', scope: 'agents:read', hint: 'read', project: true,
    input: { id, name: z.string().min(1), entry: z.string().optional(), open_site: z.boolean().optional().describe('True only after the person said yes to opening the website in this zip at a link') }, names: { id: 'option', name: 'option' },
    line: (i) => ({ words: ['conversation', i.id, 'files', 'view', i.name], flags: { path: opt(i.entry) } }),
    core: async ({ client, input }) => viewed(client, await viewConversationFile(client, input.id, input.name, opt(input.entry), { openSite: input.open_site === true })) }),
  // one file, or every file of the conversation (all together at most MAX_BYTES; the rest by name and size)
  tool<{ id: string; name?: string }>({ name: 'download_conversation_files', whole: true, command: 'conversation files', scope: 'agents:read', hint: 'read', project: true,
    input: { id, name: z.string().optional() }, names: { id: 'option', name: 'option' },
    line: (i) => ({ words: ['conversation', i.id, 'files', 'download', ...(i.name ? [i.name] : [])], ...(i.name ? {} : { flags: { all: true } }) }),
    core: async ({ client, input }) => {
      const list = (await conversationFileList(client, input.id)).files;
      const names = input.name ? [input.name] : list.map((f) => f.name);
      let room = MAX_BYTES;
      const files: Array<Record<string, unknown>> = [];
      for (const n of names) {
        // a large one is never read only to be left out
        const known = list.find((f) => f.name === n)?.size ?? 0;
        if (known > MAX_BYTES) { files.push({ name: n, ...omitted(known) }); continue; }
        const bytes = await getFile(client, input.id, n, { whenReady: true });
        const c = contents(bytes, room);
        if (!c.omitted) room -= bytes.length;
        files.push({ name: n, ...c });
      }
      return { conversation: input.id, files };
    } }),
  tool<{ path: string; entry?: string }>({ name: 'view_repository_file', whole: true, command: 'files view', scope: 'agents:read', hint: 'read', project: true,
    input: { path: z.string().min(1), entry: z.string().optional() }, names: { path: 'path' },
    line: (i) => ({ words: ['files', 'view', i.path], flags: { path: opt(i.entry) } }),
    core: async ({ client, input }) => viewed(client, await viewRepositoryFile(client, input.path, opt(input.entry))) }),

  // ---- the audit log as CSV (the Excel export's records) -----------------------------------------------------------------
  tool<AuditInput>({ name: 'export_audit', whole: true, command: 'audit export', scope: 'monitor:read', hint: 'read',
    input: { from: z.string().optional(), to: z.string().optional(), actor: z.string().optional(), action: z.string().optional(), gateway: z.string().optional(), project: z.string().optional() },
    line: (i) => ({ words: ['audit', 'export'], flags: auditFilters(i) }),
    core: async ({ sdk, input }) => {
      const rows: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await audit(sdk, { ...auditFilters(input), ...(cursor ? { cursor } : {}) });
        rows.push(...page.records.map(auditRow));
        cursor = page.cursor;
      } while (cursor && rows.length < MAX_AUDIT_ROWS);
      const truncated = rows.length > MAX_AUDIT_ROWS || !!cursor;
      const kept = rows.slice(0, MAX_AUDIT_ROWS);
      return { format: 'csv', rows: kept.length, truncated, csv: [AUDIT_COLUMNS.join(','), ...kept].join('\n') };
    } }),

  // ---- members and groups -----------------------------------------------------------------------------------------------
  tool<{ email: string; role: string }>({ name: 'invite_member', command: 'members invite', scope: 'members:write', hint: 'write', world: true,
    input: { email: z.string().min(3), role: z.string().min(1) }, names: { email: 'option' }, check: (i) => oneEmail(i.email),
    line: (i) => ({ words: ['members', 'invite', i.email.trim()], flags: { role: i.role.trim() } }) }),
  tool<{ email: string; roles: string; env?: string }>({ name: 'set_member_roles', command: 'members role', scope: 'members:write', hint: 'destructive',
    input: { email: z.string().min(3), roles: commaList, env: z.string().optional() }, names: { email: 'option', roles: 'option' },
    line: (i) => ({ words: ['members', 'role', i.email, i.roles], flags: { env: opt(i.env) } }) }),
  tool<{ email: string }>({ name: 'remove_member', command: 'members remove', scope: 'members:write', hint: 'destructive',
    input: { email: z.string().min(3) }, names: { email: 'option' },
    line: (i) => ({ words: ['members', 'remove', i.email] }) }),
  // typed members only (a group linked to a directory group is made in the console or the CLI)
  tool<{ name: string; roles: string; members?: string; env?: string }>({ name: 'create_group', command: 'groups create', scope: 'members:write', hint: 'write',
    input: { name: z.string().min(1), roles: commaList, members: z.string().optional(), env: z.string().optional() }, names: { name: 'option' },
    line: (i) => ({ words: ['groups', 'create', i.name], flags: { role: i.roles, members: opt(i.members), env: opt(i.env) } }) }),
  tool<{ id: string }>({ name: 'delete_group', command: 'groups delete', scope: 'members:write', hint: 'destructive',
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['groups', 'delete', i.id] }) }),
  tool<{ id: string; email: string }>({ name: 'add_group_member', command: 'groups add', scope: 'members:write', hint: 'write',
    input: { id, email: z.string().min(3) }, names: { id: 'option', email: 'option' },
    line: (i) => ({ words: ['groups', 'add', i.id, i.email] }) }),
  tool<{ id: string; email: string }>({ name: 'remove_group_member', command: 'groups remove', scope: 'members:write', hint: 'destructive',
    input: { id, email: z.string().min(3) }, names: { id: 'option', email: 'option' },
    line: (i) => ({ words: ['groups', 'remove', i.id, i.email] }) }),
  tool<{ id: string; roles: string; env?: string }>({ name: 'set_group_roles', command: 'groups role', scope: 'members:write', hint: 'destructive',
    input: { id, roles: commaList, env: z.string().optional() }, names: { id: 'option', roles: 'option' },
    line: (i) => ({ words: ['groups', 'role', i.id, i.roles], flags: { env: opt(i.env) } }) }),
];
