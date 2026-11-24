// AgentKubeApp's public keys that browsers may need too (no Node imports). The policy key signs the roles policy
// and Gallery templates; its private half is only ever in AgentKubeApp's catalog and policy services.

/** Public half of the development and test policy key (Step 4S). Its private half lives only in git-ignored .env files
 *  (AGENTKUBEAPP_POLICY_SIGNING_KEY); the compiled-in default (policy-default.ts) is signed with it. */
export const POLICY_DEV_PUBLIC_KEY = 'utYRleqbEdeSXN70SK6UatwmCHZ00gVS_tYZJSAHDL0';
/** The production policy key, baked in once the founder runs the runbook AgentKube.app's private service. Empty until
 *  then: production runtimes need AGENTKUBEAPP_POLICY_PUBLIC_KEY, else only the compiled-in default applies. */
export const POLICY_PROD_PUBLIC_KEY = '';

/**
 * The key Gallery templates are checked with: `configured` when given (a build or runtime setting, e.g. a test stack's
 * own key; `dev` names the development key), else the production key in production, else the development key. '' when
 * production has no key yet: then nothing verifies and no template can be created.
 */
export function catalogPublicKey(o: { configured?: string | null; production?: boolean } = {}): string {
  const set = (o.configured ?? '').trim();
  if (set === 'dev') return POLICY_DEV_PUBLIC_KEY;
  if (set) return set;
  return o.production ? POLICY_PROD_PUBLIC_KEY : POLICY_DEV_PUBLIC_KEY;
}
