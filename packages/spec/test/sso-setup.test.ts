import { describe, it, expect } from 'vitest';
import { setupSteps, providersWithSteps, ssoRedirectUri, copySegments, SSO_PROVIDER_NAMES } from '../src/index.js';

describe('setupSteps', () => {
  const uri = ssoRedirectUri('https://app.example.com/some/page');
  it('builds the callback from any address on the deployment', () => {
    expect(uri).toBe('https://app.example.com/signin/sso/callback');
  });
  it('gives Entra its steps with the redirect URI', () => {
    const steps = setupSteps('entra', uri)!;
    expect(steps.map((s) => s.title)).toEqual(['Register an app', 'Copy two ids', 'Create a client secret', 'Grant API permissions', 'Send groups in the sign-in token (optional)', 'Save and test']);
    expect(steps[0].detail).toContain(`Redirect URI: platform Web, ${uri}`);
  });
  it('TP6: marks the values to copy (the redirect URI, the permission name); the detail lines stay plain strings', () => {
    const steps = setupSteps('entra', uri)!;
    expect(steps[0].copy).toEqual([uri]);
    expect(steps[3].copy).toEqual(['GroupMember.Read.All']);
    expect(steps.every((s) => s.detail.every((d) => typeof d === 'string'))).toBe(true);
    for (const s of steps) for (const v of s.copy ?? []) expect(s.detail.some((d) => d.includes(v)), v).toBe(true);
  });
  it('TP6: copySegments splits a line into plain text and copy values, joined back it is the line', () => {
    const line = `Redirect URI: platform Web, ${uri}`;
    expect(copySegments(line, [uri])).toEqual([{ text: 'Redirect URI: platform Web, ' }, { text: uri, copy: true }]);
    expect(copySegments('a X b X', ['X'])).toEqual([{ text: 'a ' }, { text: 'X', copy: true }, { text: ' b ' }, { text: 'X', copy: true }]);
    expect(copySegments('plain', undefined)).toEqual([{ text: 'plain' }]);
    expect(copySegments('ab abc', ['ab', 'abc']).map((s) => s.text)).toEqual(['ab', ' ', 'abc']);
    expect(copySegments('', ['x'])).toEqual([]);
  });
  it('answers null for a provider without steps or an unknown one', () => {
    for (const p of ['oidc', 'okta', 'google', 'nope', 'toString', '']) expect(setupSteps(p, uri)).toBeNull();
  });
  it('lists the providers that have steps, each with a display name', () => {
    expect(providersWithSteps()).toEqual(['entra']);
    expect(SSO_PROVIDER_NAMES.entra).toBe('Microsoft Entra ID');
  });
});
