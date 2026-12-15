// How to set up single sign-on with a provider, step by step: the console's Set up panel and `aka sso steps` show the
// same steps, through `setupSteps(provider, redirectUri)`. `redirectUri` is this deployment's sign-in callback (its
// origin + /signin/sso/callback). A provider's steps are data in SSO_SETUP_STEPS: adding one needs no new screen or command.

import { words } from './words.js';

/** One step: its title and detail lines (plain text, as before). TP6: `copy`, when present, lists the values in the detail
 *  lines the admin copies or types exactly (the redirect URI, a permission's name); each surface styles them (the CLI in the
 *  brand blue, the console as a code chip) and may split a line with `copySegments`. A surface that ignores `copy` shows
 *  the same text as before. */
export interface SetupStep { title: string; detail: string[]; copy?: string[] }

/** A piece of a detail line: `copy` when it is one of the step's values to copy. */
export interface CopySegment { text: string; copy?: true }

/** TP6: a detail line split into its plain text and the step's copy values (each occurrence, longest value first), in order;
 *  joined back, the pieces are the line. */
export function copySegments(line: string, copy: readonly string[] | undefined): CopySegment[] {
  const values = [...new Set((copy ?? []).filter((v) => v.length > 0))].sort((a, b) => b.length - a.length);
  const out: CopySegment[] = [];
  let rest = line;
  while (rest) {
    let at = -1; let hit = '';
    for (const v of values) { const i = rest.indexOf(v); if (i >= 0 && (at < 0 || i < at)) { at = i; hit = v; } }
    if (at < 0) { out.push({ text: rest }); break; }
    if (at > 0) out.push({ text: rest.slice(0, at) });
    out.push({ text: hit, copy: true });
    rest = rest.slice(at + hit.length);
  }
  return out;
}

/** The identity providers, by the ids the console tiles and `aka sso set --provider` use. */
export type SsoProviderId = 'entra' | 'oidc' | 'okta' | 'google';
// The names are entries of the words file (words.ts, section account-keys-teams-gallery); the name here stays.
export const SSO_PROVIDER_NAMES: Record<SsoProviderId, string> = {
  entra: words('sso.provider.entra', 'console'), oidc: words('sso.provider.oidc', 'console'), okta: words('sso.provider.okta', 'console'), google: words('sso.provider.google', 'console'),
};

/** This deployment's single sign-on callback, from any address on it (the console's origin, or the CLI's base URL). */
export const ssoRedirectUri = (base: string): string => `${new URL(base).origin}/signin/sso/callback`;

/** Microsoft Entra ID: the app registration an Entra admin makes (about 15 minutes), then the settings here. */
function entraSteps(redirectUri: string): SetupStep[] {
  return [
    { title: 'Register an app', detail: [
      'portal.azure.com › Microsoft Entra ID › App registrations › New registration.',
      'Supported account types: Accounts in this organizational directory only (single tenant).',
      `Redirect URI: platform Web, ${redirectUri}`,
      'Leave "ID tokens" and "Access tokens" (implicit grant) unticked.',
    ], copy: [redirectUri] },
    { title: 'Copy two ids', detail: ['From the app\'s Overview: Application (client) ID and Directory (tenant) ID. Enter them below.'] },
    { title: 'Create a client secret', detail: [
      'Certificates & secrets › New client secret.',
      'Copy its Value (not the Secret ID; it is shown once) into Client secret below.',
    ] },
    { title: 'Grant API permissions', detail: [
      'API permissions › Add a permission › Microsoft Graph.',
      'Delegated: openid, profile, email.',
      'Application permissions (not Delegated): GroupMember.Read.All, to find groups when you add one and read their members for teams. A Delegated one of the same name is not enough.',
      'Then Grant admin consent; the status must say Granted.',
    ], copy: ['GroupMember.Read.All'] },
    { title: 'Send groups in the sign-in token (optional)', detail: [
      'Token configuration › Add groups claim › Security groups, ID token: Group ID. Used by claim mappings.',
    ] },
    { title: 'Save and test', detail: [
      'Enter the allowed email domains, Save, then Test connection: every check should be ✅.',
      'Invite people (Settings › Teams & Groups) or turn on "join on their first sign-in", then share the sign-in link.',
    ] },
  ];
}

/** Each provider's set-up steps; a provider missing here has none yet. */
export const SSO_SETUP_STEPS: Partial<Record<SsoProviderId, (redirectUri: string) => SetupStep[]>> = {
  entra: entraSteps,
};

/** The providers that have set-up steps, in SSO_PROVIDER_NAMES order. */
export const providersWithSteps = (): SsoProviderId[] =>
  (Object.keys(SSO_PROVIDER_NAMES) as SsoProviderId[]).filter((p) => SSO_SETUP_STEPS[p]);

/** A provider's set-up steps with this deployment's redirect URI, or null when it has none (or is not a provider). */
export function setupSteps(provider: string, redirectUri: string): SetupStep[] | null {
  const f = Object.prototype.hasOwnProperty.call(SSO_SETUP_STEPS, provider) ? SSO_SETUP_STEPS[provider as SsoProviderId] : undefined;
  return f ? f(redirectUri) : null;
}
