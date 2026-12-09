import { describe, it, expect } from 'vitest';
import { setupSteps, providersWithSteps, ssoRedirectUri, SSO_PROVIDER_NAMES } from '../src/index.js';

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
  it('answers null for a provider without steps or an unknown one', () => {
    for (const p of ['oidc', 'okta', 'google', 'nope', 'toString', '']) expect(setupSteps(p, uri)).toBeNull();
  });
  it('lists the providers that have steps, each with a display name', () => {
    expect(providersWithSteps()).toEqual(['entra']);
    expect(SSO_PROVIDER_NAMES.entra).toBe('Microsoft Entra ID');
  });
});
