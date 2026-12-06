// one rule for "the database can't be reached right now" (a 503 with one plain sentence), shared by the engine's
// error answers, the console and the CLI.
import { describe, it, expect } from 'vitest';
import { isStoreUnavailable, STORE_UNAVAILABLE, hostedConnection } from '../src/index.js';

describe('isStoreUnavailable', () => {
  it('recognises the database being down, restarting or recovering', () => {
    for (const e of [
      Object.assign(new Error('getaddrinfo ENOTFOUND saas-db'), { code: 'ENOTFOUND' }),
      Object.assign(new Error('connect ECONNREFUSED 10.0.0.2:5432'), { code: 'ECONNREFUSED' }),
      Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }),
      Object.assign(new Error('the database system is in recovery mode'), { code: '57P03' }),
      new Error('Connection terminated unexpectedly'),
      new Error('the database system is starting up'),
    ]) expect(isStoreUnavailable(e), e.message).toBe(true);
  });
  it('leaves real errors alone', () => {
    for (const e of [new Error('duplicate key value violates unique constraint'), Object.assign(new Error('syntax error'), { code: '42601' }), null, 'ECONNREFUSED', undefined])
      expect(isStoreUnavailable(e)).toBe(false);
  });
  it('the sentence names nothing internal', () => {
    expect(STORE_UNAVAILABLE).toBe("Your data can't be reached right now. Nothing is lost; refresh in a minute.");
    expect(STORE_UNAVAILABLE).not.toMatch(/saas|postgres|getaddrinfo|ENOTFOUND/i);
  });
  it('the connection line counts the unavailable services (the console footer and `aka status`)', () => {
    expect(hostedConnection({ place: 'Hosted', services: [{ state: 'active' }, { state: 'unavailable' }, { state: 'unavailable' }] }).label).toBe('Hosted · 2 services unavailable');
  });
});
