// Invite a list of people at once. The CLI (`aka members invite --file`) and the console's "Invite a list" read
// the list the same way: one person per line, email then role, separated by a tab (cells pasted from Excel), a comma or
// a semicolon (a CSV saved from Excel). A header row (first cell "email") is skipped. Which roles exist is the server's.

/** The most people one list invites. */
export const INVITE_LIST_MAX = 500;

/** The help line both the CLI and the console show. */
export const INVITE_LIST_HELP = 'One person per line: email, then role (optional when a default role is chosen). Paste cells from Excel, or a CSV file (Excel: Save as CSV).';

export interface InviteRow { line: number; email: string; role: string }
export interface InviteListProblem { line: number; message: string }
export interface InviteList { rows: InviteRow[]; problems: InviteListProblem[] }

const EMAIL_PARTS = /^[^\s@,;"']+@([^\s@,;"']+)$/;
/** One @, and a dot inside the part after it. */
const isEmail = (e: string): boolean => {
  const domain = EMAIL_PARTS.exec(e)?.[1] ?? '';
  const dot = domain.indexOf('.', 1);
  return dot > 0 && dot < domain.length - 1;
};
const cell = (s: string) => s.trim().replace(/^"(.*)"$/, '$1').trim();

/** Reads a list of people to invite. `defaultRole` is used for a line without a role. Nothing is sent. */
export function parseInviteList(text: string, defaultRole?: string): InviteList {
  const rows: InviteRow[] = [];
  const problems: InviteListProblem[] = [];
  const seen = new Set<string>();
  const fallback = defaultRole?.trim().toLowerCase() || '';
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;
    const cells = raw.split(/[\t,;]/).map(cell);
    const [email = '', role = ''] = cells;
    if (rows.length === 0 && problems.length === 0 && /^e-?mail( address)?$/i.test(email)) return; // the header row
    const e = email.toLowerCase();
    if (!isEmail(e)) { problems.push({ line, message: `"${email.slice(0, 80)}" is not an email address` }); return; }
    if (seen.has(e)) { problems.push({ line, message: `${e} is listed twice` }); return; }
    const r = role.toLowerCase() || fallback;
    if (!r) { problems.push({ line, message: `${e} has no role (add one, or choose a default role)` }); return; }
    seen.add(e);
    rows.push({ line, email: e, role: r });
  });
  if (rows.length > INVITE_LIST_MAX) {
    problems.push({ line: rows[INVITE_LIST_MAX].line, message: `A list invites at most ${INVITE_LIST_MAX} people; split it` });
    rows.length = INVITE_LIST_MAX;
  }
  return { rows, problems };
}
