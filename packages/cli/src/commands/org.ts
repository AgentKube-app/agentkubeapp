// Step 3C: `aka org` (the console's Settings › Organization and Settings › Execution & Gateway › Files keep-days), on the
// routes and in the words the console uses.
//   aka org [--json]                              the organization's name and id, Files keep-days; AI apps allowed (not in --json)
//   aka org set --name <name> [--id <id>]          Save: the name (the id only while there is no organization yet)
//   aka org keep-days [<days>]                     how long a conversation's files are kept after its last activity
// Every check and refusal past the console's own (a name; the id fixed once there is an organization) is the server's.
import { ApiError, accessView, aiAppsAllowed, saveOrg, setFilesKeepDays, words, type AiAppsView, type Client } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { orgApps } from './apps.js';
import { client, failed, fields, json, str, type Ctx } from './context.js';

type OrgAccess = { org?: { id: string; name: string } | null; files_keep_days?: number };

/** A keep-days value as the console's choice names it (0: until the conversation is deleted; 365: 1 year). */
export function keepDaysLabel(d: number | undefined): string {
  if (!d) return words('keepDays.untilDeleted', 'cli');
  return d === 365 ? words('keepDays.year', 'cli') : words('keepDays.days', 'cli', { days: d });
}

const read = async (c: Client) => (await accessView(c)) as OrgAccess;

function orgLines(ctx: Ctx, v: OrgAccess): string {
  const { ui } = ctx;
  const o = v.org ?? null;
  return fields(ui, [
    [words('org.nameLabel', 'cli'), o ? ui.white(o.name) : '—'],
    [words('org.idLabel', 'cli'), o ? `${o.id} ${ui.grey(`· ${words('org.idFixed', 'cli')}`)}` : '—'],
    [words('keepDays.label', 'cli'), keepDaysLabel(v.files_keep_days)],
  ]) + (o ? '' : `  ${ui.needs(words('org.none', 'cli'))}\n`);
}

export async function org(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (sub === 'set') return await orgSet(ctx, rest);
  if (sub === 'keep-days') return await keepDays(ctx, rest);
  // MCP sign-in: Settings › Models and providers › Connected apps (commands/apps.ts)
  if (sub === 'apps') return await orgApps(ctx, rest);
  if (sub) throw ctx.usage(usageOf('org', 'org set', 'org keep-days', 'org apps'));
  const c = client(ctx);
  const v = await read(c);
  if (json(ctx, { org: v.org ?? null, files_keep_days: v.files_keep_days ?? 0 })) return 0;
  ctx.io.out(orgLines(ctx, v));
  // MCP sign-in: the AI apps allowed switch (Settings › Models and providers › Connected apps), as `aka org apps allowed` shows it; a server
  // without it (404) shows no line
  let ai: AiAppsView | null = null;
  try { ai = await aiAppsAllowed(c); } catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; }
  if (ai) ctx.io.out(fields(ctx.ui, [[words('oauthApps.allowedLabel', 'cli'), ai.allowed ? ctx.ui.green(words('oauthApps.on', 'cli')) : words('oauthApps.off', 'cli')]]));
  return 0;
}

/** Save, as the console's Organization card: a name is needed; with an organization its id stays, without one an id is
 *  needed too. */
async function orgSet(ctx: Ctx, args: string[]): Promise<number> {
  const USAGE = usageOf('org set');
  if (args.length) throw ctx.usage(USAGE);
  const name = str(ctx.flags.name).trim();
  if (!name) throw ctx.usage(`${words('org.nameRequired', 'cli')} ${USAGE}`);
  const c = client(ctx);
  const v = await read(c);
  const cur = v.org ?? null;
  const typed = str(ctx.flags.id).trim();
  if (cur && typed && typed !== cur.id) { ctx.io.err(`${ctx.ui.fail(words('org.idIsFixed', 'cli', { id: cur.id }))}\n`); return 1; }
  const id = cur ? cur.id : typed;
  if (!id) throw ctx.usage(`${words('org.idRequired', 'cli')} ${USAGE}`);
  let r;
  try { r = (await saveOrg(c, { id, name })) as OrgAccess; } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  ctx.io.out(`  ${ctx.ui.ok(words('org.saved', 'cli'))}\n${orgLines(ctx, r)}`);
  return 0;
}

/** Files keep-days: the setting and its note; with a number, the console's Save (nothing is sent when it is the same). */
async function keepDays(ctx: Ctx, args: string[]): Promise<number> {
  const USAGE = usageOf('org keep-days');
  if (args.length > 1) throw ctx.usage(USAGE);
  const [typed] = args;
  if (typed !== undefined && !/^\d+$/.test(typed)) throw ctx.usage(`${words('keepDays.wholeNumber', 'cli')} ${USAGE}`);
  const c = client(ctx);
  const v = await read(c);
  const now = v.files_keep_days ?? 0;
  const { ui, io } = ctx;
  if (typed === undefined) {
    if (json(ctx, { files_keep_days: now })) return 0;
    io.out(`${fields(ui, [[words('keepDays.label', 'cli'), keepDaysLabel(now)]])}  ${ui.grey(words('keepDays.note', 'cli'))}\n`);
    return 0;
  }
  const days = Number(typed);
  if (days === now) {
    if (json(ctx, { files_keep_days: now })) return 0;
    io.out(`  ${ui.grey(words('keepDays.same', 'cli', { label: keepDaysLabel(now) }))}\n`);
    return 0;
  }
  let r;
  try { r = (await setFilesKeepDays(c, days)) as OrgAccess; } catch (e) { return failed(ctx, e); }
  if (json(ctx, { files_keep_days: r.files_keep_days ?? days })) return 0;
  io.out(`  ${ui.ok(words('keepDays.saved', 'cli'))} ${ui.grey(`· ${keepDaysLabel(r.files_keep_days ?? days)}`)}\n`);
  return 0;
}
