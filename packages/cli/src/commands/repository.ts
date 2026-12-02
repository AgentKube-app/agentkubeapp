// A project's repository (capability 6, Project repository): the console's Project › Project repository line.
//   aka project <name> repo [--json]                                            where it is stored (the console's words)
//   aka project <name> connect github [owner/repo] [--branch <b>] [--yes]       Connect GitHub for this project
//   aka project <name> connect repository [<folder>] [--yes]                    Connect a repository for this project (no
//                                                                                GitHub here: the service's folder; self-hosted:
//                                                                                a folder under the projects root)
//   aka project <name> disconnect [github | repository] [--yes]                 Disconnect (the files move back)
//   aka connect github                                                          the console's Repository page (the organization's link)
// Every check, refusal and word is the server's (`line`, `organization` on GET /api/projects/:slug/repo); the CLI asks the
// console's question before a move and sends the console's requests.
import { connectProjectRepo, disconnectProjectRepo, projectRepo, projectRepoChoices, type OrgGitHubLine, type ProjectRepoStatus, type RepoChoice } from '@agentkubeapp/core';
import { client, fields, json, str, type Ctx } from './context.js';

/** The console's page for a project's repository (the default project keeps today's URLs). */
export const projectRepoPage = (base: string, slug: string) => `${base}${slug === 'default' ? '' : `/p/${encodeURIComponent(slug)}`}/project-repository`;
/** The console's Repository page (the organization's GitHub link). */
export const orgRepoPage = (base: string) => `${base}/repository`;

const orgText = (o: OrgGitHubLine) => [o.title, o.repository?.label, o.note].filter(Boolean).join(' · ');

/** The project's line as the console shows it, then where it is kept and the organization's GitHub line. */
function statusText(ctx: Ctx, slug: string, s: ProjectRepoStatus): string {
  const { ui } = ctx;
  const l = s.line;
  const title = l?.title ?? (s.stored === 'own' ? 'In its own repository' : 'Stored in the organization repository');
  const repo = l?.repository?.label ?? (s.stored === 'own' ? str(s.label) : '');
  const note = l?.state === 'hidden' ? s.connect?.message : l?.note;
  let out = `  ${ui.white(slug)}  ${s.stored === 'own' ? ui.green(title) : title}${repo ? ` ${ui.white(repo)}` : ''}\n`;
  if (note) out += `  ${ui.grey(note)}\n`;
  if (l?.interrupted) out += `  ${ui.needs(l.interrupted)}\n`;
  out += fields(ui, [
    ...(l?.repository?.url ? [['GitHub', l.repository.url] as [string, string]] : []),
    ['Where', s.where],
    ...(s.organization ? [['Organization', orgText(s.organization)] as [string, string]] : []),
  ]);
  return out;
}

/** Answered y/yes, or --yes. */
async function confirmed(ctx: Ctx, question: string): Promise<boolean> {
  if (ctx.flags.yes) return true;
  const a = ((await ctx.io.ask(`  ${ctx.ui.needs(question)} ${ctx.ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
  return a === 'y' || a === 'yes';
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
      io.err(`${ui.fail(`${s.project} is kept in its own repository already: ${l.repository?.label ?? str(s.label)}`)}\n  ${ui.grey('Disconnect it first:')} ${ui.blue(`aka project ${s.project} disconnect github`)}\n`);
      return 1;
    }
    // the repositories come from the server (the organization's own installation); refused there for those who may not connect
    const { choices } = await projectRepoChoices(c, s.project);
    let pick: RepoChoice | undefined;
    if (target) {
      const t = target.toLowerCase();
      pick = choices.find((x) => x.id.toLowerCase() === t || `${str(x.owner)}/${str(x.repo)}`.toLowerCase() === t);
      if (!pick) {
        const [owner, repo] = target.split('/');
        if (!owner || !repo) throw ctx.usage('Usage: aka project <name> connect github [owner/repo] [--branch <branch>] [--yes]');
        pick = { id: target, label: target, owner, repo }; // the server says whether the App reaches it
      }
    } else {
      if (!choices.length) { io.err(`${ui.fail('The GitHub App reaches no repository yet. Add one to the installation on GitHub, then try again.')}\n`); return 1; }
      io.out(`  ${ui.white('Repositories')} ${ui.grey('(the organization\'s GitHub App installation)')}\n`);
      choices.forEach((x, i) => io.out(`  ${ui.grey(String(i + 1).padStart(2))}  ${x.inUse ? ui.grey(x.label) : ui.white(x.label)} ${ui.grey([x.branch ? `@${x.branch}` : '', x.private ? 'private' : '', x.inUse ? `in use: ${x.inUse}` : ''].filter(Boolean).join(' · '))}\n`));
      const a = ((await io.ask(`  ${ui.needs('Repository (number or owner/repo):')} `)) ?? '').trim();
      if (!a) throw ctx.usage('Usage: aka project <name> connect github <owner/repo> [--branch <branch>] [--yes]');
      pick = /^\d+$/.test(a) ? choices[Number(a) - 1] : choices.find((x) => x.label.toLowerCase() === a.toLowerCase());
      if (!pick) throw ctx.usage(`No repository ${a} in the list.`);
    }
    const branch = (ctx.flags.branch ?? '').trim() || pick.branch || 'main';
    io.out(`  ${ui.grey("The project's agents, skills, tools, knowledge, tests and files move into the repository in one commit; the organization repository keeps a pointer.")}\n`);
    if (!(await confirmed(ctx, `Connect ${pick.owner}/${pick.repo}@${branch} and move the files?`))) { io.out(`  ${ui.grey('Not connected.')}\n`); return 1; }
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
    if (q && !(await confirmed(ctx, q))) { io.out(`  ${ui.grey('Not disconnected.')}\n`); return 1; }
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
    if (!(await confirmed(ctx, `Connect ${pick.label} and move the files?`))) { io.out(`  ${ui.grey('Not connected.')}\n`); return 1; }
  } else {
    if (target) throw ctx.usage('Usage: aka project <name> connect repository [--yes] (this deployment keeps the folder itself)');
    if (!(await confirmed(ctx, `${label}?`))) { io.out(`  ${ui.grey('Not connected.')}\n`); return 1; }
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
