// Capability 28, Cloud accounts: `aka cloud-accounts [--json]`, the records Deploy reads (its Account and Region lines), as
// the server lists them. A record is what someone typed; nothing contacts a cloud, and its status is the one it was given.
// Step 3C: `aka cloud-accounts add` and `aka cloud-accounts remove`, the console client's add and remove on the same routes
// (the server checks the record and refuses a credential, a duplicate and an unknown id).
import { table } from '../ui/layout.js';
import { ApiError, addCloudAccount, cloudAccounts, removeCloudAccount, words } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { client, confirm, failed, json, rows, str, when, type Ctx } from './context.js';

export async function cloudAccountsCommand(ctx: Ctx): Promise<number> {
  if (ctx.words[1] === 'add') return await addCommand(ctx, ctx.words.slice(2));
  if (ctx.words[1] === 'remove') return await removeCommand(ctx, ctx.words.slice(2));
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

/** `aka cloud-accounts add <provider> <account> [--region] [--status] [--secret-ref]`: one record, as typed. */
async function addCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [provider, account, ...extra] = args;
  if (!provider || !account || extra.length) throw ctx.usage(usageOf('cloud-accounts add'));
  const f = ctx.flags;
  let r;
  try {
    r = await addCloudAccount(client(ctx), { provider, account, ...(f.region !== undefined ? { region: f.region } : {}), ...(f.status !== undefined ? { status: f.status } : {}), ...(f['secret-ref'] !== undefined ? { secretRef: f['secret-ref'] } : {}) });
  } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  const a = r.account;
  ctx.io.out(`  ${ctx.ui.ok(words('cloudAccounts.added', 'cli', { provider: str(a.provider), account: str(a.account) }))} ${ctx.ui.grey(`· ${[a.region ? `region ${a.region}` : '', str(a.status), a.id].filter(Boolean).join(' · ')}`)}\n`);
  return 0;
}

/** `aka cloud-accounts remove <id> [--yes]`: the record named in the question, then the same route. */
async function removeCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [id, ...extra] = args;
  if (!id || extra.length) throw ctx.usage(usageOf('cloud-accounts remove'));
  const { ui, io } = ctx;
  const c = client(ctx);
  let list;
  try { list = (await cloudAccounts(c)).accounts ?? []; } catch (e) { return failed(ctx, e); }
  const a = list.find((x) => x.id === id);
  if (!a) { io.err(`${ui.fail(words('cloudAccounts.noSuch', 'cli', { id }))}  ${ui.grey('(aka cloud-accounts)')}\n`); return 1; }
  const vars = { provider: str(a.provider), account: str(a.account) };
  if (!(await confirm(ctx, words('cloudAccounts.removeQuestion', 'cli', vars), { no: words('cloudAccounts.notRemoved', 'cli') }))) return 1;
  let r;
  try { r = await removeCloudAccount(c, id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words('cloudAccounts.removed', 'cli', vars))} ${ui.grey(`· ${id}`)}\n`);
  return 0;
}
