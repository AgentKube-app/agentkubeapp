// `aka audit` and `aka audit export` (R10 / U1; the console's Audit log in the left rail, Owner and Admin): the
// organization's audit records, filtered, newest first, and the same records as an Excel file. On the shared routes
// (GET /api/audit, GET /api/audit/export?format=xlsx); who may read them is the server's (403 with the action's words).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { audit as auditRecords, auditExport, words, type AuditQuery, type AuditRecord } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { table } from '../ui/layout.js';
import { json, type Ctx } from './context.js';

const AUDIT_USAGE = usageOf('audit', 'audit export');
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** The filters typed (`--from`, `--to`, `--actor`, `--action`, `--gateway`, `--project`, `--cursor`) as the route's query. */
function queryOf(ctx: Ctx, limit?: number): AuditQuery {
  const f = ctx.flags as Record<string, unknown>;
  const q: AuditQuery = {};
  for (const k of ['from', 'to', 'actor', 'action', 'gateway', 'project', 'cursor'] as const) { const v = str(f[k]); if (v) q[k] = v; }
  if (limit !== undefined) q.limit = limit;
  return q;
}

export async function audit(ctx: Ctx): Promise<number> {
  const [, first, ...rest] = ctx.words;
  const f = ctx.flags as Record<string, unknown>;
  // `aka audit export --out <file>` and `aka audit --export xlsx --out <file>`: the same file
  if (first === 'export' || f.export !== undefined) {
    if ((first === 'export' && rest.length) || (first !== 'export' && first !== undefined)) throw ctx.usage(AUDIT_USAGE);
    if (f.export !== undefined && f.export !== 'xlsx') throw ctx.usage('--export is xlsx (Export to Excel)');
    return await exportFile(ctx);
  }
  if (rest.length || (first !== undefined && !/^[1-9]\d*$/.test(first))) throw ctx.usage(AUDIT_USAGE);
  ctx.needSignIn();
  const a = await auditRecords(ctx.sdk(), queryOf(ctx, first ? Number(first) : undefined));
  if (json(ctx, a)) return 0;
  const { ui, io } = ctx;
  io.out(`${ui.blue(words('audit.title', 'cli'))}\n`);
  if (!a.records.length) { io.out(`  ${ui.grey(words('audit.none', 'cli'))}\n`); return 0; }
  // one line per row, no blank lines between rows (a reason the terminal puts under its row stays there, indented)
  const lines = table(ui, [{ head: 'TIME', style: ui.grey }, { head: 'WHO', style: ui.white }, { head: 'ACTION' }, { head: 'FROM' }, { head: 'WHERE' }, { head: 'REASON', style: ui.grey }], a.records.map(rowOf)).filter((l) => l !== '');
  io.out(`${lines.join('\n')}\n`);
  if (a.cursor) io.out(`  ${ui.grey(`More: aka audit${first ? ` ${first}` : ''} --cursor ${a.cursor}`)}\n`);
  return 0;
}

/** One record as a row: when, who (with their own roles), the action and who it was about (the server's `subject`), the
 *  surface in its words, where, the reason. */
function rowOf(r: AuditRecord): string[] {
  const where = [r.gateway && `gateway ${r.gateway}`, r.environment && `env ${r.environment}`, r.project && `project ${r.project}`].filter(Boolean).join(' · ');
  // 'alm': the provider's own name for it ("{provider}"), from the record's provider id
  // 'mcp': the AI app's own name, from its sign-in ("AI app" when the record has none)
  const from = r.surface === 'mcp' ? r.app || words('audit.from.aiApp', 'cli') : r.surface ? words(`audit.surface.${r.surface}` as Parameters<typeof words>[0], 'cli', { provider: r.provider ?? r.surface }) : words('audit.from.none', 'cli');
  return [r.at.replace('T', ' ').replace(/\.\d+Z$|Z$/, ''), `${r.actor}${r.roles?.length ? ` (${r.roles.join(', ')})` : ''}`, [r.action, r.subject].filter(Boolean).join(' · '), from, where || '—', r.reason ?? ''];
}

/** Export to Excel: the file the server makes from the same filters, saved where --out says. */
async function exportFile(ctx: Ctx): Promise<number> {
  const out = str((ctx.flags as Record<string, unknown>).out);
  if (!out) throw ctx.usage(AUDIT_USAGE);
  ctx.needSignIn();
  const bytes = await auditExport(ctx.sdk(), { ...queryOf(ctx), format: 'xlsx' });
  const file = path.resolve(ctx.io.cwd ?? process.cwd(), out);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  if (json(ctx, { file, bytes: bytes.length })) return 0;
  ctx.io.out(`  ${ctx.ui.ok(words('audit.exported', 'cli', { file: out }))}\n`);
  return 0;
}
