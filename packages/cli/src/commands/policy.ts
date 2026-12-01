// `aka policy` (capability 4, Policy): the console's Project team › Roles and permissions screen and its Roles policy panel.
//   aka policy                 the policy line (version · signed · status · source), its alert, and the matrix
//   aka policy sync            Sync now
//   aka policy import <file>   Import signed policy (the file as it is, text/markdown)
//   aka policy pending         Pending grant changes
//   aka policy approve <id>    Approve · aka policy reject <id>   Reject
//   aka policy scheduled       Owner changes waiting 24 hours after a recovery · aka policy cancel <id>
// Every route, check and refusal is the server's; the words for the status and the source are the server's too
// (`statusLabel`, `sourceLabel`). Nothing about who may do what is worked out here.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ApiError, approvePendingGrants, cancelScheduledChange, importPolicy, pendingGrants, policyView, rejectPendingGrants, scheduledChanges, syncPolicy, type PendingGrantChange, type PolicyView } from '@agentkubeapp/core';
import { client, fields, json, str, type Ctx } from './context.js';
import { matrixText } from './account.js';

const USAGE = 'Usage: aka policy [sync | import <file> | pending | approve <id> | reject <id> | scheduled | cancel <id>]';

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
      if (e instanceof ApiError && e.status === 503 && b?.error === 'offline') { io.err(`${ui.fail('Offline: the latest signed policy could not be fetched. Import it instead.')}${typeof b.message === 'string' ? ` ${ui.grey(`(${b.message})`)}` : ''}\n`); return 1; }
      throw e;
    }
    if (json(ctx, p)) return 0;
    io.out(`  ${ui.ok('Synced: the latest signed policy is in force')}\n${policyLine(ctx, p)}`);
    return 0;
  }
  if (sub === 'import') {
    const file = one('Usage: aka policy import <file>');
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { throw ctx.usage(`Can't read ${file}.`); }
    const p = await importPolicy(client(ctx), text);
    if (json(ctx, p)) return 0;
    io.out(`  ${ui.ok(`Imported ${path.basename(file)}`)}\n${p && typeof p === 'object' && 'version' in p ? policyLine(ctx, p) : ''}`);
    return 0;
  }
  if (sub === 'pending') {
    if (arg) throw ctx.usage('Usage: aka policy pending');
    const r = await pendingGrants(client(ctx));
    if (json(ctx, r)) return 0;
    if (!r.items.length) { io.out(`  No pending grant changes ${ui.grey('· every grant change went through AgentKubeApp')}\n`); return 0; }
    io.out(`  ${ui.grey('Changed in the repository, outside AgentKubeApp · not applied until an Owner approves')}\n`);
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
    io.out(`  ${ui.ok(sub === 'approve' ? `Approved: ${file} applied` : `Rejected: ${file} restored`)}\n`);
    return 0;
  }
  if (sub === 'scheduled') {
    if (arg) throw ctx.usage('Usage: aka policy scheduled');
    const r = await scheduledChanges(client(ctx));
    if (json(ctx, r)) return 0;
    if (!r.items.length) { io.out('  No scheduled changes.\n'); return 0; }
    // `change` is the server's words for what each does (as the console's Scheduled changes list shows it)
    for (const s of r.items) io.out(`  ${ui.white(s.id)}   ${s.change ?? ''} ${ui.grey(`· due ${day(s.due)} · by ${s.by}`)}\n`);
    return 0;
  }
  if (sub === 'cancel') {
    const id = one('Usage: aka policy cancel <id> [--yes]');
    // the console's question (Roles and permissions › Scheduled changes › Cancel)
    ctx.needSignIn();
    if (!ctx.flags.yes) {
      const yes = ((await io.ask(`  ${ui.needs(`Cancel the scheduled change ${id}?`)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
      if (yes !== 'y' && yes !== 'yes') { io.out(`  ${ui.grey('Not cancelled.')}\n`); return 1; }
    }
    const r = await cancelScheduledChange(client(ctx), id);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(`Cancelled ${id}`)}\n`);
    return 0;
  }
  if (sub) throw ctx.usage(USAGE);
  const p = await policyView(client(ctx));
  if (json(ctx, p)) return 0;
  io.out(`${policyLine(ctx, p)}\n${matrixText(ui, p.matrix)}`);
  return 0;
}
