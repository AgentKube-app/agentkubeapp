// `aka policy` (capability 4, Policy): the console's Project team › Roles and permissions screen and its Roles policy panel.
//   aka policy                 the policy line (version · signed · status · source), its alert, and the matrix
//   aka policy sync            Sync now
//   aka policy import <file>   Import signed policy (the file as it is, text/markdown)
//   aka policy pending         Pending grant changes
//   aka policy approve <id>    Approve · aka policy reject <id>   Reject
//   aka policy scheduled       Owner changes waiting 24 hours after a recovery · aka policy cancel <id>
// Every route, check and refusal is the server's; the words for the status and the source are the server's too
// (`statusLabel`, `sourceLabel`). Nothing about who may do what is worked out here.
import path from 'node:path';
import { ApiError, approvePendingGrants, cancelScheduledChange, importPolicy, pendingGrants, policyView, rejectPendingGrants, scheduledChanges, syncPolicy, words, type PendingGrantChange, type PolicyView } from '@agentkubeapp/core';
import { endRecovery, recoverOwner, recoveryContacts, setRecoveryContacts, whoAmI } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { client, confirm, failed, fields, json, readLocal, str, type Ctx } from './context.js';
import { matrixText } from './account.js';

const USAGE = 'Usage: aka policy [sync | import <file> | pending | approve <id> | reject <id> | scheduled | cancel <id> | recover [end] | recovery-contacts [set <email>[,<email>] | clear]]';

/** "Nov 23, 2026", as the console writes the dates of the policy panel. */
const day = (iso: unknown) => { const d = new Date(str(iso)); return Number.isNaN(d.getTime()) ? str(iso) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };

/** The policy line, as the console's Roles policy panel shows it, then its alert. */
function policyLine(ctx: Ctx, p: PolicyView): string {
  const { ui } = ctx;
  const status = p.statusLabel ?? p.status;
  const colour = p.status === 'ok' ? ui.green : p.status === 'tampered' ? ui.red : ui.grey;
  const line = [`version ${ui.white(String(p.version))}`, `signed ${day(p.issued)}`, colour(status), `from ${p.sourceLabel ?? p.source}`].join(ui.grey(' · '));
  return fields(ui, [['Roles policy', line]]) + (p.alert ? `  ${p.status === 'tampered' ? ui.fail(p.alert) : ui.needs(p.alert)}\n` : '');
}

/** The same pending change the console lists (its file, for the confirmation line); none when the list is not readable. */
async function pendingFile(ctx: Ctx, id: string): Promise<string> {
  try { return (await pendingGrants(client(ctx))).items.find((p) => p.id === id)?.file ?? id; } catch { return id; }
}

export async function policy(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, arg, ...extra] = ctx.words;
  const one = (usage: string) => { if (!arg || extra.length) throw ctx.usage(usage); return arg; };

  if (sub === 'sync') {
    if (arg) throw ctx.usage('Usage: aka policy sync');
    let p: PolicyView;
    try { p = await syncPolicy(client(ctx)); } catch (e) {
      // The console's wording for offline (503 { error: 'offline' }), with the server's reason.
      const b = e instanceof ApiError ? (e.body as { error?: unknown; message?: unknown } | undefined) : undefined;
      if (e instanceof ApiError && e.status === 503 && b?.error === 'offline') { io.err(`${ui.fail(words('policy.offline', 'cli'))}${typeof b.message === 'string' ? ` ${ui.grey(`(${b.message})`)}` : ''}\n`); return 1; }
      throw e;
    }
    if (json(ctx, p)) return 0;
    io.out(`  ${ui.ok(words('policy.synced', 'cli'))}\n${policyLine(ctx, p)}`);
    return 0;
  }
  if (sub === 'import') {
    const file = one('Usage: aka policy import <file>');
    let text: string;
    text = readLocal(ctx, file, { message: `Can't read ${file}.` });
    const p = await importPolicy(client(ctx), text);
    if (json(ctx, p)) return 0;
    io.out(`  ${ui.ok(words('policy.imported', 'cli', { file: path.basename(file) }))}\n${p && typeof p === 'object' && 'version' in p ? policyLine(ctx, p) : ''}`);
    return 0;
  }
  if (sub === 'pending') {
    if (arg) throw ctx.usage('Usage: aka policy pending');
    const r = await pendingGrants(client(ctx));
    if (json(ctx, r)) return 0;
    if (!r.items.length) { io.out(`  ${words('policy.noPending', 'cli')} ${ui.grey(`· ${words('policy.allThroughAka', 'cli')}`)}\n`); return 0; }
    io.out(`  ${ui.grey(words('policy.pendingNote', 'cli'))}\n`);
    for (const p of r.items as PendingGrantChange[]) {
      io.out(`\n  ${ui.white(p.file)} ${ui.grey(`· ${p.scope === 'org' ? 'organization' : `project ${p.project ?? ''}`} · detected ${day(p.detected)} · ${p.id}`)}\n`);
      for (const l of p.diff.added) io.out(`    ${ui.green(`+ ${l}`)}\n`);
      for (const l of p.diff.removed) io.out(`    ${ui.red(`− ${l}`)}\n`);
      if (p.error) io.out(`    ${ui.fail(p.error)}\n`);
    }
    io.out(`\n  ${ui.grey('aka policy approve <id> · aka policy reject <id>')}\n`);
    return 0;
  }
  if (sub === 'approve' || sub === 'reject') {
    const id = one(`Usage: aka policy ${sub} <id>`);
    const file = await pendingFile(ctx, id);
    const r = sub === 'approve' ? await approvePendingGrants(client(ctx), id) : await rejectPendingGrants(client(ctx), id);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(words(sub === 'approve' ? 'policy.approved' : 'policy.rejected', 'cli', { file }))}\n`);
    return 0;
  }
  if (sub === 'scheduled') {
    if (arg) throw ctx.usage('Usage: aka policy scheduled');
    const r = await scheduledChanges(client(ctx));
    if (json(ctx, r)) return 0;
    if (!r.items.length) { io.out(`  ${words('policy.noScheduled', 'cli')}\n`); return 0; }
    // `change` is the server's words for what each does (as the console's Scheduled changes list shows it)
    for (const s of r.items) io.out(`  ${ui.white(s.id)}   ${s.change ?? ''} ${ui.grey(`· due ${day(s.due)} · by ${s.by}`)}\n`);
    return 0;
  }
  if (sub === 'cancel') {
    const id = one('Usage: aka policy cancel <id> [--yes]');
    // the console's question (Roles and permissions › Scheduled changes › Cancel)
    ctx.needSignIn();
    if (!(await confirm(ctx, words('policy.cancelQuestion', 'cli', { id }), { no: 'Not cancelled.' }))) return 1;
    const r = await cancelScheduledChange(client(ctx), id);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(words('policy.cancelled', 'cli', { id }))}\n`);
    return 0;
  }
  if (sub === 'recover') return await recoverCommand(ctx, [arg, ...extra].filter((w): w is string => w !== undefined));
  if (sub === 'recovery-contacts') return await recoveryContactsCommand(ctx, [arg, ...extra].filter((w): w is string => w !== undefined));
  if (sub) throw ctx.usage(USAGE);
  const p = await policyView(client(ctx));
  if (json(ctx, p)) return 0;
  io.out(`${policyLine(ctx, p)}\n${matrixText(ui, p.matrix)}`);
  return 0;
}

// ---- step 3C: break-glass recovery and the recovery contacts (the console's client routes; the server's refusals) -----
/** `aka policy recover [--file <token file>]` (the token read from the file or asked, never an argument) and
 *  `aka policy recover end [--yes]`. */
async function recoverCommand(ctx: Ctx, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (args[0] === 'end') {
    if (args.length > 1) throw ctx.usage(usageOf('policy recover end'));
    ctx.needSignIn();
    if (!(await confirm(ctx, words('recovery.endQuestion', 'cli'), { no: words('recovery.notEnded', 'cli') }))) return 1;
    let r;
    try { r = await endRecovery(client(ctx)); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(words('recovery.ended', 'cli'))}\n`);
    return 0;
  }
  if (args.length) throw ctx.usage(usageOf('policy recover', 'policy recover end'));
  ctx.needSignIn();
  const file = ctx.flags.file;
  const token = (file !== undefined ? readLocal(ctx, file, { cwd: true, message: `Can't read ${file}.` }) : (await io.ask(`  ${ui.needs(words('recovery.tokenPrompt', 'cli'))} `)) ?? '').trim();
  if (!token) { io.err(`${ui.fail(words('recovery.tokenRequired', 'cli'))}\n`); return 1; }
  let r;
  try { r = await recoverOwner(client(ctx), token); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words('recovery.inForce', 'cli', { until: day(r.until) }))}\n`);
  return 0;
}

/** `aka policy recovery-contacts [set <email>[,<email>] | clear] [--yes]`: the organization's account route (hosted, an
 *  Owner only), as the console's client calls it. */
async function recoveryContactsCommand(ctx: Ctx, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  const USAGE = usageOf('policy recovery-contacts');
  const [what, ...rest] = args;
  if (what !== undefined && what !== 'set' && what !== 'clear') throw ctx.usage(USAGE);
  if ((what === 'clear' && rest.length) || (what === undefined && rest.length)) throw ctx.usage(USAGE);
  const contacts = what === 'set' ? rest.join(',').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean) : [];
  if (what === 'set' && !contacts.length) throw ctx.usage(USAGE);
  if (contacts.length > 2) { io.err(`${ui.fail(words('recovery.contactsMax', 'cli'))}\n`); return 1; }
  const c = client(ctx);
  const org = str((await whoAmI(c)).user?.org) || str(ctx.cfg.org);
  if (!org) { io.err(`${ui.fail(words('recovery.noOrg', 'cli'))}\n`); return 1; }
  if (what === undefined) {
    let r;
    try { r = await recoveryContacts(c, org); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    io.out(r.contacts.length ? fields(ui, [[words('recovery.contacts', 'cli'), r.contacts.join(', ')]]) : `  ${words('recovery.noContacts', 'cli')}\n`);
    io.out(`  ${ui.grey(words('recovery.contactsNote', 'cli'))}\n`);
    return 0;
  }
  const question = what === 'set' ? words('recovery.contactsQuestion', 'cli', { contacts: contacts.join(', ') }) : words('recovery.clearQuestion', 'cli');
  if (!(await confirm(ctx, question, { no: words('recovery.notChanged', 'cli') }))) return 1;
  let r;
  try { r = await setRecoveryContacts(c, org, contacts); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words('recovery.contactsSaved', 'cli'))}\n${r.contacts.length ? fields(ui, [[words('recovery.contacts', 'cli'), r.contacts.join(', ')]]) : `  ${words('recovery.noContacts', 'cli')}\n`}`);
  return 0;
}
