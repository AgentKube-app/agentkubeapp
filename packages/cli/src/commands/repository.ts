// A project's repository (capability 6, Project repository): the console's Project › Project repository line.
//   aka project <name> repo [--json]                                            where it is stored (the console's words)
//   aka project <name> connect github [owner/repo] [--branch <b>] [--yes]       Connect GitHub for this project; without a
//                                                                                repository: the list, GitHub's page to add
//                                                                                one, and another GitHub organization's link
//   aka project default connect github [owner/repo] [--branch <b>] [--yes]      Change repository: the organization's own (Owner)
//   aka project <name> connect repository [<folder>] [--yes]                    Connect a repository for this project (no
//                                                                                GitHub here: the service's folder; self-hosted:
//                                                                                a folder under the projects root)
//   aka project <name> disconnect [github | repository] [--yes]                 Disconnect (the files move back)
//   aka connect github                                                          the console's Repository page (the organization's link)
// Every check, refusal and word is the server's (`line`, `organization` on GET /api/projects/:slug/repo); the CLI asks the
// console's question before a move and sends the console's requests.
import { type Client, connectProjectRepo, disconnectProjectRepo, projectRepo, projectRepoChoices, type GitHubOtherLink, type OrgGitHubLine, type OrgRepoQuestion, type ProjectGitHubList, type ProjectRepoStatus, type RepoChoice } from '@agentkubeapp/core';
import { words } from '@agentkubeapp/spec';
import { wrapWords } from '../ui/layout.js';
import { client, confirm, fields, json, str, type Ctx } from './context.js';

/** The console's page for a project's repository (the default project keeps today's URLs). */
export const projectRepoPage = (base: string, slug: string) => `${base}${slug === 'default' ? '' : `/p/${encodeURIComponent(slug)}`}/project-repository`;
/** The console's Repository page (the organization's GitHub link). */
export const orgRepoPage = (base: string) => `${base}/repository`;

/** The repository as the console writes it: owner/repo@branch · its last commit (short), when known. */
const repoText = (r: { label: string; lastCommit?: { sha: string } } | undefined) => (r ? [r.label, r.lastCommit?.sha.slice(0, 7)].filter(Boolean).join(' · ') : '');
const orgText = (o: OrgGitHubLine) => [o.title, repoText(o.repository), o.note].filter(Boolean).join(' · ');

/** "Use another GitHub organization": the page GitHub is reached from (it needs a browser), or who may. */
const otherText = (ctx: Ctx, o: GitHubOtherLink) => (o.allowed ? `  ${ctx.ui.grey(`${o.label}:`)} ${ctx.ui.blue(new URL(o.url, ctx.base).href)}\n` : `  ${ctx.ui.grey(o.title)}\n`);
/** The list as the console's picker shows it: by GitHub account when there are several, then the ways to another one. */
function listText(ctx: Ctx, choices: RepoChoice[], github: ProjectGitHubList | undefined): string {
  const { ui } = ctx;
  const accounts = [...new Set(choices.map((x) => x.account ?? ''))];
  let out = `  ${ui.white('Repositories')}${accounts.length > 1 ? '' : ` ${ui.grey('(the organization\'s GitHub App installation)')}`}\n`;
  for (const a of accounts) {
    if (accounts.length > 1) out += `  ${ui.white(a)}\n`;
    choices.forEach((x, i) => { if ((x.account ?? '') === a) out += `  ${ui.grey(String(i + 1).padStart(2))}  ${x.inUse ? ui.grey(x.label) : ui.white(x.label)} ${ui.grey([x.branch ? `@${x.branch}` : '', x.private ? 'private' : '', x.inUse ? `in use: ${x.inUse}` : ''].filter(Boolean).join(' · '))}\n`; });
  }
  if (!github) return out;
  if (github.note) out += `  ${github.note}\n`;
  for (const a of github.accounts) if (a.problem) out += `  ${ui.needs(a.problem)}\n`;
  out += `  ${ui.grey(words('repo.notInList', 'cli'))}\n`;
  if (github.add.url) out += `  ${ui.grey(`${github.add.label}:`)} ${ui.blue(github.add.url)}\n`;
  out += otherText(ctx, github.other);
  if (!choices.some((x) => !x.inUse)) out += `  ${ui.grey(github.add.note)}\n`;
  return out;
}

/** The project's line as the console shows it, then where it is kept and the organization's GitHub line. */
function statusText(ctx: Ctx, slug: string, s: ProjectRepoStatus): string {
  const { ui } = ctx;
  const l = s.line;
  const title = l?.title ?? (s.stored === 'own' ? 'In its own repository' : 'Stored in the organization repository');
  const repo = l?.repository ? repoText(l.repository) : (s.stored === 'own' ? str(s.label) : '');
  const note = l?.state === 'hidden' ? s.connect?.message : l?.note;
  let out = `  ${ui.white(slug)}  ${s.stored === 'own' ? ui.green(title) : title}${repo ? ` ${ui.white(repo)}` : ''}\n`;
  if (note) out += `  ${ui.grey(note)}\n`;
  if (l?.interrupted) out += `  ${ui.needs(l.interrupted)}\n`;
  if (l?.problem) out += `  ${ui.needs(l.problem)}\n${l.other ? otherText(ctx, l.other) : ''}`;
  out += fields(ui, [
    ...(l?.repository?.url ? [['GitHub', l.repository.url] as [string, string]] : []),
    ['Where', s.where],
    ...(s.organization ? [['Organization', orgText(s.organization)] as [string, string]] : []),
  ]);
  return out;
}

/** The repository named, or picked from the server's list, which can be read again (a number: the exit code, everything is
 *  said: --json without a repository gives the list itself, or there is none to pick). */
async function pickRepository(ctx: Ctx, c: Client, project: string, target: string | undefined): Promise<RepoChoice | number> {
  const { ui, io } = ctx;
  const listed = await projectRepoChoices(c, project);
  let { choices, github } = listed;
  let pick: RepoChoice | undefined;
  if (target) {
    const t = target.toLowerCase();
    pick = choices.find((x) => x.id.toLowerCase() === t || `${str(x.owner)}/${str(x.repo)}`.toLowerCase() === t);
    if (!pick) {
      const [owner, repo] = target.split('/');
      if (!owner || !repo) throw ctx.usage('Usage: aka project <name> connect github [owner/repo] [--branch <branch>] [--yes]');
      pick = { id: target, label: target, owner, repo }; // the server says whether the App reaches it
    }
    return pick;
  }
  if (json(ctx, listed)) return 0; // nothing is asked, nothing is connected
  if (!choices.length && !github) { io.err(`${ui.fail('The GitHub App reaches no repository yet. Add one to the installation on GitHub, then try again.')}\n`); return 1; }
  io.out(listText(ctx, choices, github));
  const ask = async () => ((await io.ask(`  ${ui.needs(`Repository (number or owner/repo${github ? `; c: ${words('repo.checkAgain', 'cli').toLowerCase()}` : ''}):`)} `)) ?? '').trim();
  let a = await ask();
  while (github && a.toLowerCase() === 'c') {
    const before = new Set(choices.map((x) => x.id));
    ({ choices, github } = await projectRepoChoices(c, project));
    io.out(listText(ctx, choices, github));
    const fresh = choices.filter((x) => !x.inUse && !before.has(x.id));
    if (fresh.length) io.out(`  ${ui.ok(words('repo.newInList', 'cli', { repositories: fresh.map((x) => x.label).join(', ') }))}\n`);
    a = await ask();
  }
  if (!a) throw ctx.usage('Usage: aka project <name> connect github <owner/repo> [--branch <branch>] [--yes]');
  pick = /^\d+$/.test(a) ? choices[Number(a) - 1] : choices.find((x) => x.label.toLowerCase() === a.toLowerCase());
  if (!pick) throw ctx.usage(`No repository ${a} in the list.`);
  return pick;
}

/** The server's words with its `names` (code) as plain text. */
const plain = (t: string) => t.replace(/`/g, '');

/** Change repository: the organization's own (the default project's). The same request and the same question as the console's
 *  Repository page; --yes answers the copy, never the choice between the files that are there and ours. */
async function changeOrganization(ctx: Ctx, c: Client, change: NonNullable<OrgGitHubLine['change']>, target: string | undefined): Promise<number> {
  const { ui, io } = ctx;
  if (!change.allowed) { io.err(`${ui.fail(change.title)}\n`); return 1; }
  const pick = await pickRepository(ctx, c, 'default', target);
  if (typeof pick === 'number') return pick;
  const github = { owner: str(pick.owner), repo: str(pick.repo), branch: (ctx.flags.branch ?? '').trim() || pick.branch || 'main' };
  const para = (t: string, indent = '  ') => wrapWords(plain(t), Math.max(24, ui.columns - 1 - indent.length)).map((x) => `${indent}${ui.grey(x)}\n`).join('');
  const no = (q: OrgRepoQuestion) => { io.out(`  ${ui.grey(`Not changed: ${plain(q.title)}`)}\n`); return 1; };
  let confirmed: 'copy' | 'theirs' | undefined;
  // asked again when what is there changed meanwhile (the answer no longer fits)
  for (let i = 0; i < 3; i++) {
    const r = await connectProjectRepo(c, 'default', { github, ...(confirmed ? { confirm: confirmed } : {}) });
    const q = r.question;
    if (!q) {
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`${r.changed?.title ?? ''} ${plain(r.changed?.text ?? '')}`.trim())}\n`);
      if (r.organization) io.out(`  ${orgText(r.organization)}\n`);
      return 0;
    }
    if (q.kind === 'copy') {
      for (const x of q.rows ?? []) io.out(`  ${ui.white(x.label)}\n${para(x.text, '    ')}`);
      io.out(para(q.note));
      if (!(await confirm(ctx, plain(q.title)))) return no(q);
      confirmed = 'copy';
    } else {
      io.out(`  ${ui.white(plain(q.title))}\n`);
      (q.choices ?? []).forEach((x, n) => io.out(`  ${ui.grey(String(n + 1))}  ${ui.white(x.label)}\n${para(x.text, '     ')}`));
      io.out(para(q.note));
      const a = Number(((await io.ask(`  ${ui.needs(`${(q.choices ?? []).map((_, n) => n + 1).join(' or ')}:`)} `)) ?? '').trim());
      const v = q.choices?.[a - 1]?.confirm;
      if (!v) return no(q);
      confirmed = v;
    }
  }
  io.err(`${ui.fail('What is in that repository keeps changing. Nothing was changed; try again.')}\n`);
  return 1;
}

export async function projectRepository(ctx: Ctx, slug: string, sub: string, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (sub === 'repo') {
    if (args.length) throw ctx.usage('Usage: aka project <name> repo [--json]');
    const s = await projectRepo(client(ctx), slug);
    if (json(ctx, s)) return 0;
    io.out(statusText(ctx, s.project, s));
    const l = s.line;
    if (l?.state === 'not-connected' && l.connect?.allowed) io.out(`\n  ${ui.grey('Connect it:')} ${ui.blue(`aka project ${s.project} connect ${l.kind === 'github' ? 'github' : 'repository'}`)}\n`);
    if (s.project === 'default' && s.organization?.change?.allowed) io.out(`\n  ${ui.grey(`${s.organization.change.label}:`)} ${ui.blue('aka project default connect github')}\n`);
    if (l?.state === 'connected' && l.disconnect?.allowed) io.out(`\n  ${ui.grey('Move it back:')} ${ui.blue(`aka project ${s.project} disconnect`)}\n`);
    return 0;
  }
  const [vendor, target, ...extra] = args;
  if (sub === 'connect' && vendor === 'repository') return await connectRepository(ctx, slug, target, extra);
  if (sub === 'connect') {
    // S2-118 (2-10): both connects are named (a repository where the deployment has no GitHub)
    if (vendor !== 'github') throw ctx.usage('Usage: aka project <name> connect github [owner/repo] [--branch <branch>] [--yes] | aka project <name> connect repository [<folder>] [--yes]');
    if (extra.length) throw ctx.usage('Usage: aka project <name> connect github [owner/repo] [--branch <branch>] [--yes]');
    const c = client(ctx);
    const s = await projectRepo(c, slug);
    const l = s.line;
    if (s.project === 'default' && s.organization?.change) return await changeOrganization(ctx, c, s.organization.change, target);
    const page = projectRepoPage(ctx.base, s.project);
    // the console's line where it offers no Connect GitHub for this project, with the address where it is done
    if (l?.state === 'org-not-connected') {
      io.err(`${ui.fail(l.title)}\n  ${l.note ?? ''}\n  ${ui.grey('Link GitHub for the organization (Owner):')} ${ui.blue(orgRepoPage(ctx.base))} ${ui.grey('or aka connect github')}\n`);
      return 1;
    }
    if (l && l.kind !== 'github') {
      io.err(`${ui.fail(l.github ?? l.title)}\n${statusText(ctx, s.project, s)}  ${ui.grey('In the console:')} ${ui.blue(page)}${l.state === 'not-connected' && l.connect?.allowed ? `\n  ${ui.grey(`${l.connect?.label ?? 'Connect a repository for this project'}:`)} ${ui.blue(`aka project ${s.project} connect repository`)}` : ''}\n`);
      return 1;
    }
    if (!l || l.state === 'hidden') { io.err(`${ui.fail(`${s.project}: ${s.connect?.message ?? 'this project cannot be connected to its own repository here'}`)}\n`); return 1; }
    if (l.state === 'connected' && !l.interrupted) {
      io.err(`${ui.fail(`${s.project} is kept in its own repository already: ${l.repository?.label ?? str(s.label)}`)}\n  ${ui.grey('Disconnect it first:')} ${ui.blue(`aka project ${s.project} disconnect github`)}\n${l.problem ? `  ${ui.needs(l.problem)}\n${l.other ? otherText(ctx, l.other) : ''}` : ''}`);
      return 1;
    }
    // the repositories come from the server (the GitHub accounts confirmed for the organization); refused there for those who
    // may not connect
    const picked = await pickRepository(ctx, c, s.project, target);
    if (typeof picked === 'number') return picked;
    const pick = picked;
    const branch = (ctx.flags.branch ?? '').trim() || pick.branch || 'main';
    io.out(`  ${ui.grey("The project's agents, skills, tools, knowledge, tests and files move into the repository in one commit; the organization repository keeps a pointer.")}\n`);
    if (!(await confirm(ctx, `Connect ${pick.owner}/${pick.repo}@${branch} and move the files?`, { no: 'Not connected.' }))) return 1;
    const r = await connectProjectRepo(c, s.project, { github: { owner: str(pick.owner), repo: str(pick.repo), branch } });
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(`Connected ${ui.white(str(r.label))}`)}${r.moved ? ` ${ui.grey(`· ${r.moved.files} files moved`)}` : ''}\n`);
    io.out(statusText(ctx, s.project, await projectRepo(c, s.project)));
    return 0;
  }
  if (sub === 'disconnect') {
    if ((vendor !== undefined && vendor !== 'github' && vendor !== 'repository') || target !== undefined) throw ctx.usage('Usage: aka project <name> disconnect [github | repository] [--yes]');
    const c = client(ctx);
    const s = await projectRepo(c, slug);
    if (s.stored !== 'own') { io.err(`${ui.fail(`${s.project} is stored in the organization repository; nothing to disconnect.`)}\n`); return 1; }
    // who may not: the one refusal (the console's faded Disconnect title), nothing sent
    if (s.line?.disconnect && !s.line.disconnect.allowed) { io.err(`${ui.fail(s.line.disconnect.title)}\n`); return 1; }
    const q = s.line?.disconnect?.question;
    // the console's question (Disconnect); a pointer set by configuration has no Disconnect: the server says where to change it
    if (q && !(await confirm(ctx, q, { no: 'Not disconnected.' }))) return 1;
    const r = await disconnectProjectRepo(c, s.project);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(`Disconnected ${ui.white(str(s.label))}`)}${r.moved ? ` ${ui.grey(`· ${r.moved.files} files moved back`)}` : ''}\n`);
    io.out(statusText(ctx, s.project, await projectRepo(c, s.project)));
    return 0;
  }
  throw ctx.usage('Usage: aka project <name> [repo | connect github | connect repository | disconnect]');
}

/** `aka project <name> connect repository [<folder>]`: the console's "Connect a repository for this project", where the
 *  deployment has no GitHub. Hosted: one folder the service keeps (the console connects at once; the CLI asks first with
 *  the console's label). Self-hosted: a folder under AGENTKUBEAPP_PROJECT_REPOS_ROOT, from the server's list, as the
 *  console's picker. The same request as the console (PUT …/repo with `move: true`), then the same line. */
async function connectRepository(ctx: Ctx, slug: string, target: string | undefined, extra: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (extra.length) throw ctx.usage('Usage: aka project <name> connect repository [<folder>] [--yes]');
  const c = client(ctx);
  const s = await projectRepo(c, slug);
  const l = s.line;
  if (l?.kind === 'github' || l?.state === 'org-not-connected') {
    io.err(`${ui.fail(`${s.project}: this deployment connects projects to GitHub (${l.connect?.label ?? 'Connect GitHub for this project'})`)}\n  ${ui.blue(`aka project ${s.project} connect github`)}\n`);
    return 1;
  }
  if (!l || l.state === 'hidden') { io.err(`${ui.fail(`${s.project}: ${s.connect?.message ?? 'this project cannot be connected to its own repository here'}`)}\n`); return 1; }
  if (l.state === 'connected' && !l.interrupted) {
    io.err(`${ui.fail(`${s.project} is kept in its own repository already: ${l.repository?.label ?? str(s.label)}`)}\n  ${ui.grey('Disconnect it first:')} ${ui.blue(`aka project ${s.project} disconnect`)}\n`);
    return 1;
  }
  // who may not: the one refusal (the console's faded title), nothing sent
  if (l.connect && !l.connect.allowed) { io.err(`${ui.fail(l.connect.title)}\n`); return 1; }
  const label = l.connect?.label ?? 'Connect a repository for this project';
  let body: { dir?: string } = {};
  if (l.kind === 'dir') {
    const { choices } = await projectRepoChoices(c, s.project);
    let pick: RepoChoice | undefined;
    if (target) pick = choices.find((x) => x.label === target || x.id === target || x.dir === target);
    else {
      if (!choices.length) { io.err(`${ui.fail('No folder is available for projects.')}\n`); return 1; }
      io.out(`  ${ui.white('Folders')}\n`);
      choices.forEach((x, i) => io.out(`  ${ui.grey(String(i + 1).padStart(2))}  ${x.inUse ? ui.grey(x.label) : ui.white(x.label)} ${ui.grey(x.inUse ? `in use: ${x.inUse}` : '')}\n`));
      const a = ((await io.ask(`  ${ui.needs('Folder (number or name):')} `)) ?? '').trim();
      if (!a) throw ctx.usage('Usage: aka project <name> connect repository <folder> [--yes]');
      pick = /^\d+$/.test(a) ? choices[Number(a) - 1] : choices.find((x) => x.label === a);
    }
    if (!pick) throw ctx.usage(`No folder ${target ?? ''} in the list.`.replace('  ', ' '));
    body = { dir: pick.dir ?? pick.id };
    io.out(`  ${ui.grey("The project's agents, skills, tools, knowledge, tests and files move into the repository in one commit; the organization repository keeps a pointer.")}\n`);
    if (!(await confirm(ctx, `Connect ${pick.label} and move the files?`, { no: 'Not connected.' }))) return 1;
  } else {
    if (target) throw ctx.usage('Usage: aka project <name> connect repository [--yes] (this deployment keeps the folder itself)');
    if (!(await confirm(ctx, `${label}?`, { no: 'Not connected.' }))) return 1;
  }
  const r = await connectProjectRepo(c, s.project, body);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(`Connected ${ui.white(str(r.label))}`)}${r.moved ? ` ${ui.grey(`· ${r.moved.files} files moved`)}` : ''}\n`);
  io.out(statusText(ctx, s.project, await projectRepo(c, s.project)));
  return 0;
}

/** `aka connect github`: the organization's GitHub line (when signed in), then the console's Repository page, where the
 *  organization's Owner links it. */
export async function connectGitHub(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  if (ctx.cfg.token) {
    try {
      const o = (await projectRepo(ctx.sdk().client, 'default')).organization;
      if (o) io.out(`  ${o.state === 'connected' ? ui.ok(orgText(o)) : orgText(o)}\n`);
    } catch { /* the page says it too */ }
  }
  const url = orgRepoPage(ctx.base);
  io.out(`Opening ${url} to connect GitHub for your organization (the console's Repository page; the Owner connects it).\n`);
  try { await io.open(url); } catch { /* printed above */ }
  return 0;
}
