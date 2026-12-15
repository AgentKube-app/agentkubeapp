// TP10: a team's directory group, one rule for the team route, teams.yaml, the CLI and the console.
import { describe, it, expect } from 'vitest';
import { parseDirectoryRef, directoryRefText, membersFromProblem, MEMBERS_FROM_OFF, words } from '../src/index.js';

const G = '99999999-8888-7777-6666-555555555555';

describe('directory refs (membersFrom)', () => {
  it('<directory>:<group>; anything else is null', () => {
    expect(parseDirectoryRef(` entra:${G} `)).toEqual({ directory: 'entra', group: G });
    for (const bad of ['', 'entra', ':x', 'Entra:x', 'entra:a b', 'entra:x/y', 42, null]) expect(parseDirectoryRef(bad), String(bad)).toBeNull();
    expect(directoryRefText({ directory: 'entra', group: G })).toBe(`entra:${G}`);
  });
  it('membersFrom: left out, null or empty (cleared) are fine; a malformed one has the same words everywhere', () => {
    for (const ok of [undefined, null, '', `entra:${G}`]) expect(membersFromProblem(ok)).toBeNull();
    expect(membersFromProblem('just-a-name')).toBe('Members from a directory group is <directory>:<group id>, such as entra:<group object id>');
    expect(words('teams.membersFrom.bad', 'cli')).toBe('--members-from is <directory>:<group id>, such as entra:<group object id>, or off');
    expect(MEMBERS_FROM_OFF).toBe('off');
  });
});
