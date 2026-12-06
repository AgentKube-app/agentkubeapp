// Capability 28, Cloud accounts: `aka cloud-accounts [--json]`, the records Deploy reads (its Account and Region lines), as
// the server lists them. List only: the console has no add or remove. A record is what someone
// typed; nothing contacts a cloud, and its status is the one it was given.
import { table } from '../ui/layout.js';
import { ApiError, cloudAccounts } from '@agentkubeapp/core';
import { client, json, rows, str, when, type Ctx } from './context.js';

export async function cloudAccountsCommand(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka cloud-accounts [--json]');
  let r;
  try { r = await cloudAccounts(client(ctx)); } catch (e) {
    // a read the person may not make: the server's labelled refusal as it is ("Cloud accounts · needs read on Deploy …")
    if (e instanceof ApiError && e.status === 403) throw new Error(e.message);
    throw e;
  }
  const list = r.accounts ?? [];
  if (json(ctx, { accounts: list })) return 0;
  const { ui, io } = ctx;
  if (!list.length) { io.out('  No cloud accounts.\n'); return 0; }
  // Deploy's Account line ("<account> · connected", or "· <status>") with the record's region, who added it and when
  io.out(`${table(ui, [{ head: 'CLOUD', style: ui.white }, { head: 'ACCOUNT' }, { head: 'STATUS' }, { head: 'DETAILS' }], list.map((a) => {
    const status = str(a.status) === 'connected' ? ui.green('connected') : ui.amber(str(a.status));
    const meta = [a.region ? `region ${a.region}` : '', a.secretRef ? `secret ${a.secretRef}` : '', a.connectedBy ? `by ${a.connectedBy}` : '', a.connectedAt ? when(a.connectedAt) : '', a.id].filter(Boolean);
    return [str(a.provider), str(a.account), status, ui.grey(meta.join(' · '))];
  })).join('\n')}\n`);
  io.out(`\n  ${ui.grey('Records only: nothing here connects to a cloud.')}\n`);
  return 0;
}
