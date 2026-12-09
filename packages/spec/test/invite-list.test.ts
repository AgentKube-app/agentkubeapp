import { describe, it, expect } from 'vitest';
import { parseInviteList, INVITE_LIST_MAX } from '../src/index.js';

describe('parseInviteList', () => {
  it('reads cells pasted from Excel, CSV and semicolon CSV, skipping a header row', () => {
    expect(parseInviteList('Email\tRole\nAna@Acme.com\tDeveloper\nbo@acme.com\tviewer\n').rows).toEqual([
      { line: 2, email: 'ana@acme.com', role: 'developer' }, { line: 3, email: 'bo@acme.com', role: 'viewer' },
    ]);
    expect(parseInviteList('﻿email,role\r\n"cy@acme.com","admin"\r\n').rows).toEqual([{ line: 2, email: 'cy@acme.com', role: 'admin' }]);
    expect(parseInviteList('dan@acme.com;builder').rows).toEqual([{ line: 1, email: 'dan@acme.com', role: 'builder' }]);
  });

  it('uses the default role for a line without one and says what is wrong per line', () => {
    const r = parseInviteList('ana@acme.com\nnot-an-email\tviewer\nana@acme.com\tadmin\n\nbo@acme.com', 'Viewer');
    expect(r.rows).toEqual([{ line: 1, email: 'ana@acme.com', role: 'viewer' }, { line: 5, email: 'bo@acme.com', role: 'viewer' }]);
    expect(r.problems).toEqual([{ line: 2, message: '"not-an-email" is not an email address' }, { line: 3, message: 'ana@acme.com is listed twice' }]);
    expect(parseInviteList('ana@acme.com').problems[0].message).toMatch(/has no role/);
  });

  it('invites at most the limit', () => {
    const r = parseInviteList(Array.from({ length: INVITE_LIST_MAX + 2 }, (_, i) => `p${i}@acme.com,viewer`).join('\n'));
    expect(r.rows).toHaveLength(INVITE_LIST_MAX);
    expect(r.problems).toEqual([{ line: INVITE_LIST_MAX + 1, message: `A list invites at most ${INVITE_LIST_MAX} people; split it` }]);
  });
});
