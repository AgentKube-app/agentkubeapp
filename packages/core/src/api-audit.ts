// R10 / U1: the organization's audit log (the console's Audit log in the left rail, `aka audit`): the records, filtered,
// and the same records as an Excel file. Owner and Admin only (the server refuses others with 403). Thin wrappers on the
// shared routes (spec RELEASE_ROUTES audit.list, audit.export).
import type { AuditAnswer, AuditExportFormat, AuditQuery } from '@agentkubeapp/spec';
import type { AgentKubeApp } from './api.js';
import * as R from './http/routes.js';

export type { AuditAction, AuditAnswer, AuditExportFormat, AuditQuery, AuditRecord, AuditSurface } from '@agentkubeapp/spec';
export { AUDIT_ACTIONS, AUDIT_EXPORT_FORMATS, auditCommitOf, auditFromOf } from '@agentkubeapp/spec';

/** GET /api/audit: one page of records, newest first (`from`/`to` ISO times, `actor`, `action`, `gateway`, `project`,
 *  `limit`; `cursor` from the last page's answer for the next). */
export async function audit(aka: AgentKubeApp, q: AuditQuery = {}): Promise<AuditAnswer> {
  const a = await R.auditLog<Partial<AuditAnswer>>(aka.client, q);
  return { ...a, records: Array.isArray(a?.records) ? a.records : [] };
}

/** GET /api/audit/export?format=xlsx: the records the same filters select, as an Excel workbook (the file's bytes). */
export function auditExport(aka: AgentKubeApp, q: AuditQuery & { format?: AuditExportFormat } = {}): Promise<Uint8Array> {
  return aka.client.requestBytes('GET', R.auditExportPath(q));
}
