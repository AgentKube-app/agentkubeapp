// TP14: the organization's ALM providers (Settings › Deployment & Pipelines, `aka alm`): list them, get the page that
// connects one, disconnect one. Thin wrappers on the shared routes (spec RELEASE_ROUTES alm.*); the server knows
// the providers, checks the role and records the audit. No surface names a provider: the id is a string from the list.
import type { AlmConnectAnswer, AlmDisconnectAnswer, AlmIdentity, AlmIdentityLinkAnswer, AlmIdentityUnlinkAnswer, AlmProvidersAnswer } from '@agentkubeapp/spec';
import type { AgentKubeApp } from './api.js';
import * as R from './http/routes.js';

export type { AlmConnectAnswer, AlmDisconnectAnswer, AlmIdentity, AlmIdentityLinkAnswer, AlmIdentityUnlinkAnswer, AlmPermissions, AlmProviderInfo, AlmProvidersAnswer, AlmWords } from '@agentkubeapp/spec';

/** GET /api/alm/providers: every provider the server knows, connected or not, with its words, permissions (needed and
 *  granted), the install targets it deploys to and the account it reaches. */
export async function almProviders(aka: AgentKubeApp): Promise<AlmProvidersAnswer> {
  const a = await R.almProviders<Partial<AlmProvidersAnswer>>(aka.client);
  return { ...a, providers: Array.isArray(a?.providers) ? a.providers : [] };
}

/** POST /api/alm/:provider/connect: the provider's page that installs AgentKube or accepts its new permissions. Open it in
 *  a browser; the connection is made there (the provider's own consent), then `almProviders` shows it connected.
 *  `returnTo`: where the provider sends the browser back afterwards (the server's default page when absent). */
export async function almConnectUrl(aka: AgentKubeApp, provider: string, o: { returnTo?: string } = {}): Promise<string> {
  return (await R.almConnect<AlmConnectAnswer>(aka.client, provider, o)).url;
}
/** The same POST, the whole answer: the page's `url` and, for the Owner or Admin connecting, `why` (the console shows it
 *  and the CLI prints it in the same words). */
export const almConnect = (aka: AgentKubeApp, provider: string, o: { returnTo?: string } = {}): Promise<AlmConnectAnswer> => R.almConnect<AlmConnectAnswer>(aka.client, provider, o);

/** DELETE /api/alm/:provider: disconnect the organization from the provider (Owner, Admin; audited). It stops deploys
 *  through the provider only. */
export const disconnectAlm = (aka: AgentKubeApp, provider: string): Promise<AlmDisconnectAnswer> => R.almDisconnect<AlmDisconnectAnswer>(aka.client, provider);

// ---- linked provider accounts (identity only): each member links their own once (Profile › Link {provider},
// `aka github link`); starting a deploy to a protected environment needs it, so the starter's own approval is refused.
/** GET /api/alm/:provider/identity: your linked account at the provider (`linked`, `login`, `providerUserId`, `linkedAt`);
 *  with `member`, an Owner or Admin reads that member's. */
export const almIdentity = (aka: AgentKubeApp, provider: string, o: { member?: string } = {}): Promise<AlmIdentity> => R.almIdentity<AlmIdentity>(aka.client, provider, o.member);
/** POST /api/alm/:provider/identity: the provider's sign-in page that links your account. Open `url` in a browser signed in
 *  to AgentKube.app as you, before `expiresAt`; then `almIdentity` shows it linked. The sign-in only reads your user id and
 *  username; the token is discarded. */
export const linkAlmIdentity = (aka: AgentKubeApp, provider: string): Promise<AlmIdentityLinkAnswer> => R.almIdentityLink<AlmIdentityLinkAnswer>(aka.client, provider);
/** DELETE /api/alm/:provider/identity: unlink your account; with `member`, an Owner or Admin removes that member's link
 *  (audited either way). `removed` is false when nothing was linked. */
export const unlinkAlmIdentity = (aka: AgentKubeApp, provider: string, o: { member?: string } = {}): Promise<AlmIdentityUnlinkAnswer> => R.almIdentityUnlink<AlmIdentityUnlinkAnswer>(aka.client, provider, o.member);
