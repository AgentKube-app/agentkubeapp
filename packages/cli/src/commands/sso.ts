// `aka sso` (G3): the organization's single sign-on, an OpenID Connect identity provider (Microsoft Entra ID is one preset,
// `oidc` any other). The console has no screen for it yet; these are the same routes it would use.
//   aka sso [--json]                    the settings (never the client secret: only whether one is set)
//   aka sso set [--provider entra|oidc] [--tenant <id>] [--issuer <url>] [--client-id <id>] [--client-secret-file <path>]
//               [--domains a.com,b.com] [--require on|off] [--join on|off] [--default-role <role>] [--groups-claim <claim>]
//                                       changes only what the flags name; the secret from a file or $AKA_SSO_CLIENT_SECRET
//   aka sso test [--json]               discovery, signing keys, the client secret and the directory, checked with the provider
//   aka sso steps [--provider <id>]    how a provider's admin sets it up (the console Set up panel shows the same steps)
//   aka sso remove [--yes]              single sign-on off (asks first)
//   aka sso groups [add|remove <id>]    the directory groups teams may take members from (members_from), an Owner's list
//   aka sso trusted-apps [add|remove <app>]
//                                       G4 (H2): the apps whose sign-in tokens the embedded builder takes (Owner changes)
// Every check and refusal is the server's (accounts keeps the settings and seals the secret).
import { readFileSync } from 'node:fs';
import {
  ApiError, addSsoGroup, removeSso, removeSsoGroup, searchSsoGroups, type SsoGroupSearch, setSso, ssoGroups, ssoSettings, testSso, type SsoGroups, type SsoInput, type SsoView,
  setupSteps, providersWithSteps, SSO_PROVIDER_NAMES, type SsoProviderId, ssoRedirectUri, trustedApps, addTrustedApp, removeTrustedApp, TRUSTED_APP_PATTERN, TRUSTED_APP_ERROR, trustedAppAddedText, trustedAppRemovedText, NO_TRUSTED_APPS,
} from '@agentkubeapp/core';
import { client, fields, json, str, type Ctx } from './context.js';

const USAGE = 'Usage: aka sso [set [--provider entra|oidc] [--tenant <id>] [--issuer <url>] [--client-id <id>] [--client-secret-file <path>] [--domains <domain>,…] [--require on|off] [--join on|off] [--default-role <role>] [--groups-claim <claim>] | test | steps | remove [--yes] | groups [search <name> | add|remove <group id>] | trusted-apps [add|remove <app>]] [--json]';
const STEPS_USAGE = 'Usage: aka sso steps [--provider <id>] [--json]';
const GROUPS_USAGE = 'Usage: aka sso groups [search <name> | add|remove <group id>] [--json]';
export const SSO_SECRET_ENV = 'AKA_SSO_CLIENT_SECRET';

function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  return 1;
}
const onOff = (ctx: Ctx, name: string, v: string | undefined): boolean | undefined => {
  if (v === undefined) return undefined;
  if (/^(on|true|yes)$/i.test(v)) return true;
  if (/^(off|false|no)$/i.test(v)) return false;
  throw ctx.usage(`--${name} is on or off`);
};

function view(ctx: Ctx, v: SsoView): string {
  const { ui } = ctx;
  if (!v.configured) return `  Single sign-on is not set up. ${ui.grey('Set it up: aka sso set --provider entra --tenant <tenant id> --client-id <id> --client-secret-file <path> --domains acme.com')}\n`;
  return fields(ui, [
    ['Provider', str(v.provider)],
    ...(v.tenant ? [['Tenant', str(v.tenant)] as [string, string]] : []),
    ['Issuer', str(v.issuer)],
    ['Client id', str(v.clientId)],
    ['Client secret', v.secret?.set ? `set${v.secret.at ? ui.grey(` · ${str(v.secret.at)}`) : ''}` : ui.amber('not set')],
    ['Domains', (v.domains ?? []).join(', ')],
    ['Required', v.require ? 'yes: members sign in only this way (Owners keep their other sign-in)' : 'no'],
    ['New people', v.join ? `join as ${str(v.defaultRole)} unless a claim mapping gives roles` : 'only invited members and members already in'],
    ['Groups claim', str(v.groupsClaim)],
    ...(v.directory ? [['Directory', `${str(v.directory)} (teams.yaml members_from: ${str(v.directory)}:<group id>)`] as [string, string]] : []),
    ['Sign-in link', `${ctx.base.replace(/\/+$/, '')}${str(v.signin)}`],
    ...(v.updated ? [['Changed', `${str(v.updated)}${v.by ? ` by ${str(v.by)}` : ''}`] as [string, string]] : []),
  ]);
}

/** G4 (H2): the apps whose sign-in tokens the embedded builder takes (SSO pass-through): their application (client) id, the
 *  audience of their tokens. Anyone with Settings read lists them; an Owner adds and removes them (the server checks). */
const TRUSTED_USAGE = 'Usage: aka sso trusted-apps [add <app> | remove <app> [--yes]] [--json]  (<app>: the application (client) id)';
async function trusted(ctx: Ctx): Promise<number> {
  const { ui, io, flags } = ctx;
  const [, , op, app, ...extra] = ctx.words;
  if (extra.length || (op !== undefined && op !== 'add' && op !== 'remove') || (op && !app)) throw ctx.usage(TRUSTED_USAGE);
  const c = client(ctx);
  if (!op) {
    let v; try { v = await trustedApps(c); } catch (e) { return failed(ctx, e); }
    if (json(ctx, v)) return 0;
    if (!v.apps.length) io.out(`  ${ui.grey(NO_TRUSTED_APPS)}\n`);
    else for (const a of v.apps) io.out(`  ${ui.white(a.app)} ${ui.grey(`· added ${str(a.added).slice(0, 10)}${a.by ? ` by ${a.by}` : ''}`)}\n`);
    if (!v.sso) io.out(`  ${ui.needs('Single sign-on is not set up, so trusted apps do nothing yet: aka sso set')}\n`);
    io.out(`\n  ${ui.grey('Add one: aka sso trusted-apps add <app (client) id>')}\n`);
    return 0;
  }
  const id = String(app).trim();
  if (!TRUSTED_APP_PATTERN.test(id)) throw ctx.usage(`${TRUSTED_APP_ERROR}. ${TRUSTED_USAGE}`);
  if (op === 'remove' && !flags.yes) {
    const a = ((await io.ask(`  ${ui.needs(`Stop trusting ${id}? Its users' sign-in tokens no longer open the embedded builder (builder tokens already made end within 15 minutes).`)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not removed.')}\n`); return 1; }
  }
  let v; try { v = op === 'add' ? await addTrustedApp(c, id) : await removeTrustedApp(c, id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, v)) return 0;
  io.out(`  ${ui.ok(op === 'add' ? trustedAppAddedText(id) : trustedAppRemovedText(id))}\n`);
  return 0;
}

/** `aka sso groups [add|remove <id>]`: the directory groups whose members may fill teams (members_from), the Owner's list. */
async function groups(ctx: Ctx, words: string[]): Promise<number> {
  const { ui, io } = ctx;
  const [op, id, ...more] = words;
  if (op === 'search') {
    // the directory's groups by name, to pick one for `aka sso groups add <id>` (an Owner)
    const text = [id, ...more].filter((x) => x !== undefined).join(' ');
    let r: SsoGroupSearch; try { r = await searchSsoGroups(client(ctx), text); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    if (!r.groups.length) { io.out(`  No ${str(r.directory)} security groups match "${text}".\n`); return 0; }
    for (const g of r.groups) io.out(`  ${ui.white(g.name)} ${ui.grey(g.id)}${g.listed ? ` ${ui.ok('listed')}` : ''}${g.description ? `\n    ${ui.grey(g.description)}` : ''}\n`);
    io.out(`\n  ${ui.grey('Add one: aka sso groups add <id>')}\n`);
    return 0;
  }
  if (more.length || (op !== undefined && op !== 'add' && op !== 'remove') || (op !== undefined && !id)) throw ctx.usage(GROUPS_USAGE);
  const c = client(ctx);
  let v: SsoGroups;
  try { v = op === 'add' ? await addSsoGroup(c, id) : op === 'remove' ? await removeSsoGroup(c, id) : await ssoGroups(c); } catch (e) { return failed(ctx, e); }
  if (json(ctx, v)) return 0;
  if (op) io.out(`  ${ui.ok(op === 'add' ? `${id} may now give teams their members.` : `${id} is off the list; teams naming it stop syncing.`)}\n`);
  if (!v.groups?.length) { io.out(`  No syncable directory groups. ${ui.grey('An Owner adds one: aka sso groups add <group id>')}\n`); return 0; }
  for (const g of v.groups) io.out(`  ${g.name ? `${ui.white(g.name)} ` : ''}${str(g.ref)} ${ui.grey(`· added ${str(g.added)} by ${str(g.by)}`)}\n`);
  io.out(`  ${ui.grey('teams.yaml: members_from: <one of these>')}\n`);
  return 0;
}

export async function sso(ctx: Ctx): Promise<number> {
  const { ui, io, flags } = ctx;
  const [, sub, ...extra] = ctx.words;
  if (sub === 'trusted-apps') return trusted(ctx);
  if (sub === 'groups') return groups(ctx, extra);
  if (sub === 'steps') {
    // how a provider's admin sets it up, with this deployment's redirect URI (the same steps as the console's Set up panel)
    if (extra.length) throw ctx.usage(STEPS_USAGE);
    const provider = typeof flags.provider === 'string' ? flags.provider : 'entra';
    const steps = setupSteps(provider, ssoRedirectUri(ctx.base));
    if (!steps) throw ctx.usage(`No set-up steps for ${provider}. Providers with steps: ${providersWithSteps().join(', ')}. ${STEPS_USAGE}`);
    if (json(ctx, { provider, steps })) return 0;
    io.out(`  ${ui.white(`${SSO_PROVIDER_NAMES[provider as SsoProviderId]}: set-up steps`)}\n`);
    steps.forEach((s, i) => { io.out(`\n  ${i + 1}. ${ui.white(s.title)}\n`); for (const d of s.detail) io.out(`     ${d}\n`); });
    io.out(`\n  ${ui.grey(`Then: aka sso set --provider ${provider}${provider === 'entra' ? ' --tenant <tenant id>' : ''} --client-id <id> --client-secret-file <path> --domains <domain>; aka sso test`)}\n`);
    return 0;
  }
  if (extra.length) throw ctx.usage(USAGE);
  const c = client(ctx);
  if (!sub) {
    let v; try { v = await ssoSettings(c); } catch (e) { return failed(ctx, e); }
    if (json(ctx, v)) return 0;
    io.out(view(ctx, v));
    return 0;
  }
  if (sub === 'set') {
    const body: SsoInput = {};
    if (flags.provider !== undefined) body.provider = flags.provider;
    if (flags.tenant !== undefined) body.tenant = flags.tenant;
    if (flags.issuer !== undefined) body.issuer = flags.issuer;
    if (flags['client-id'] !== undefined) body.clientId = flags['client-id'];
    if (flags.domains !== undefined) body.domains = flags.domains.split(/[,\s]+/).map((d) => d.trim()).filter(Boolean);
    const require = onOff(ctx, 'require', flags.require); if (require !== undefined) body.require = require;
    const join = onOff(ctx, 'join', flags.join); if (join !== undefined) body.join = join;
    if (flags['default-role'] !== undefined) body.defaultRole = flags['default-role'];
    if (flags['groups-claim'] !== undefined) body.groupsClaim = flags['groups-claim'];
    // the secret is never a flag's value (shell history, process lists): a file, or the environment
    if (flags['client-secret-file'] !== undefined) {
      let s: string;
      try { s = readFileSync(flags['client-secret-file'], 'utf8'); } catch { throw ctx.usage(`Can't read ${flags['client-secret-file']}.`); }
      body.clientSecret = s.trim();
    } else if (io.env[SSO_SECRET_ENV]) body.clientSecret = String(io.env[SSO_SECRET_ENV]).trim();
    if (!Object.keys(body).length) throw ctx.usage(USAGE);
    let v; try { v = await setSso(c, body); } catch (e) { return failed(ctx, e); }
    if (json(ctx, v)) return 0;
    io.out(`  ${ui.ok(`Single sign-on saved${body.clientSecret ? ' (client secret replaced)' : ''}.`)} ${ui.grey('Check it: aka sso test')}\n${view(ctx, v)}`);
    return 0;
  }
  if (sub === 'test') {
    let t; try { t = await testSso(c); } catch (e) { return failed(ctx, e); }
    if (json(ctx, t)) return t.ok ? 0 : 1;
    for (const x of t.checks ?? []) io.out(`  ${x.ok ? ui.ok(x.check) : ui.fail(x.check)}${x.detail ? ` ${ui.grey(`· ${x.detail}`)}` : ''}\n`);
    io.out(t.ok ? `  ${ui.ok('Single sign-on works.')} ${ui.grey(`Sign in: aka login --sso ${str(ctx.cfg.org) || '<org>'}`)}\n` : `  ${ui.fail('Single sign-on is not ready; see the checks above.')}\n`);
    return t.ok ? 0 : 1;
  }
  if (sub === 'remove') {
    if (!flags.yes) {
      const a = ((await io.ask(`  ${ui.needs('Turn single sign-on off? Its settings and client secret are removed; people sign in the other ways again.')} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
      if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not removed.')}\n`); return 1; }
    }
    let v; try { v = await removeSso(c); } catch (e) { return failed(ctx, e); }
    if (json(ctx, v)) return 0;
    io.out(`  ${ui.ok('Single sign-on is off.')}\n`);
    return 0;
  }
  throw ctx.usage(USAGE);
}
