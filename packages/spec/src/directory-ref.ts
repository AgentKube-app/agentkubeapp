// TP10: a team's directory group (`membersFrom` on the team route; `members_from:` in teams.yaml), one rule for every
// surface: `<directory>:<group id>`, e.g. `entra:<group object id>`. The team route, the teams.yaml parser, the CLI's
// `--members-from` and the console's picker all read it from here.
//
// A team with a directory group takes its members from that group: the directory sync writes them (every 15 minutes, or
// Sync from directory / `aka teams sync`), and members typed on the form are not used. Only the groups an Owner allowed
// (Settings › SSO, `aka sso groups add`) give members; the sync refuses any other.

import { words } from './words.js';

/** A directory group reference: `<directory>:<group id>`. Directory names are lowercase letters and digits; a group id is
 *  what that directory calls the group (Entra: the group's object id). */
export interface DirectoryRef { directory: string; group: string }

/** The reference's form: a directory name, a colon, the group's id. */
export const DIRECTORY_REF = /^([a-z][a-z0-9-]{0,31}):([A-Za-z0-9._~-]{1,128})$/;

/** `entra:<id>` → { directory: 'entra', group: '<id>' }; null when it is not a reference. */
export function parseDirectoryRef(s: unknown): DirectoryRef | null {
  if (typeof s !== 'string') return null;
  const m = DIRECTORY_REF.exec(s.trim());
  return m ? { directory: m[1], group: m[2] } : null;
}

/** The reference as teams.yaml and the answers write it. */
export const directoryRefText = (r: DirectoryRef): string => `${r.directory}:${r.group}`;

/** The word that clears a team's directory group (`--members-from off`, `aka teams members <id> from off`). */
export const MEMBERS_FROM_OFF = 'off';

/** A team's `membersFrom` as sent: undefined (unchanged), null or '' (cleared), or a reference. The refusal's text, or null
 *  when it can be saved. */
export function membersFromProblem(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  return parseDirectoryRef(v) ? null : words('teams.membersFrom.bad', 'console');
}
