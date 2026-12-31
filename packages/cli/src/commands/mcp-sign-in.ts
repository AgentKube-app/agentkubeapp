// Signing in to an MCP server's company: `aka mcp sign-in <server>`, `aka mcp sign-out <server>`, the lines under `aka mcp`'s
// rows, and aka chat's question when a tool needs it. The browser does the sign-in at the company's own page; the terminal
// only opens it and waits. Nothing secret is typed or shown here.
import { mcpSignIn, mcpSignOut, mcpView, words, type Client, type McpServer, type McpSignInNeed } from '@agentkubeapp/core';
import { ApiError } from '@agentkubeapp/core';
import type { Io } from '../cli.js';
import type { Ui } from '../ui/index.js';
import { client, confirm, failed, json, type Ctx } from './context.js';

const EVERY_MS = 2_000; const FOR_MS = 10 * 60_000;
const serverOf = async (c: Client, name: string): Promise<McpServer | undefined> => ((await mcpView(c)).servers ?? []).find((s) => s.name === name);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** A web address in a command to copy: only one a shell reads as it is written. */
const shellSafe = (url: string): string => (/^[A-Za-z0-9:/._~%@=+,-]+$/.test(url) ? url : '<url>');
/** Under the rows: the line of each server that needs a key or offers a sign-in, and the command that does it (or who may). */
export function signInNotes(ui: Ui, list: McpServer[], added?: string): string {
  return list.flatMap((s) => {
    const v = s.signIn; const k = s.keyNeeded;
    if (k) return k.inFile ? (added === s.name ? [] : [`\n${ui.needs(str(s.error) || k.text)}\n`]) : [`\n${ui.needs(k.text)}\n${k.can.allowed && !k.header ? `${ui.needs(words('mcp.keyNeeded.header', 'cli'))}\n` : ''}${ui.needs(k.can.allowed ? words('mcp.keyNeeded.how', 'cli', { server: s.name, url: shellSafe(str(s.target)), header: k.header ?? '<header>', name: k.name }) : k.can.title)}\n`];
    if (!v) return [];
    if (v.state === 'signed-in') return [`\n  ${ui.grey(v.text)}\n`];
    return [`\n${ui.needs(v.text)}\n${ui.needs(v.can.allowed ? words('mcp.signIn.how', 'cli', { server: s.name }) : v.can.title)}\n`];
  }).join('');
}
/** The row's word: "Key needed", "Sign-in needed", "Signed in", "Sign-in ended". */
export const signInMark = (ui: Ui, s: McpServer): string => (s.keyNeeded ? ui.amber(s.keyNeeded.label) : s.signIn ? (s.signIn.state === 'signed-in' ? ui.green : ui.amber)(s.signIn.label) : '');

/** Opens the company's own page and waits until the sign-in is done there: the server as it is then, or undefined. */
async function inBrowser(c: Client, ui: Ui, io: Io, name: string, waiting: boolean): Promise<McpServer | undefined> {
  const { url } = await mcpSignIn(c, name);
  // only ever a web address: it goes to the computer's own opener
  if (new URL(url).protocol !== 'https:') return undefined;
  io.out(`  ${words('mcp.signIn.opening', 'cli')}\n  ${ui.grey(words('mcp.signIn.ifNot', 'cli', { url }))}\n`);
  await io.open(url);
  if (waiting) io.out(`  ${words('mcp.signIn.waiting', 'cli')}\n`);
  for (const until = Date.now() + FOR_MS; Date.now() < until;) {
    await new Promise((r) => setTimeout(r, EVERY_MS));
    let s: McpServer | undefined;
    try { s = await serverOf(c, name); } catch (e) { if (e instanceof ApiError && e.status === 401) throw e; continue; } // a moment without an answer: ask again
    if (s?.signIn?.state === 'signed-in') return s;
    if (!s?.signIn?.open) return undefined;
  }
  return undefined;
}

export async function signInCommand(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx; const [, , name, ...extra] = ctx.words;
  if (!name || extra.length) throw ctx.usage('Usage: aka mcp sign-in <server>');
  const c = client(ctx);
  try {
    const s = await serverOf(c, name); const v = s?.signIn;
    if (!s) throw ctx.usage(`No MCP server called "${name}". ${ui.grey('(aka mcp)')}`);
    // down: its own error, as in aka mcp; what it offers can't be told now
    if (!v) { io.err(`${ui.fail(s.error ? `${name}: ${str(s.error)}` : words('mcp.signIn.notOffered', 'cli', { server: name }))}\n`); return 1; }
    const done = (x: McpServer) => { if (!json(ctx, x)) io.out(`  ${ui.ok(words('mcp.signIn.done', 'cli', { company: v.company }))}\n  ${ui.grey(x.signIn!.text)}\n`); return 0; };
    if (v.state === 'signed-in') return done(s);
    if (!v.can.allowed) { io.err(`${ui.fail(v.can.title)}\n`); return 1; }
    // --json: the link only; the app that asked opens it, and reads the list again
    if (ctx.flags.json) { json(ctx, await mcpSignIn(c, name)); return 0; }
    const now = await inBrowser(c, ui, io, name, true);
    if (now) return done(now);
    io.err(`${ui.fail(words('mcp.signIn.failed', 'cli', { company: v.company }))}\n`); return 1;
  } catch (e) { return failed(ctx, e); }
}

export async function signOutCommand(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx; const [, , name, ...extra] = ctx.words;
  if (!name || extra.length) throw ctx.usage('Usage: aka mcp sign-out <server> [--yes]');
  const c = client(ctx);
  try {
    const s = await serverOf(c, name); const v = s?.signIn;
    if (!s) throw ctx.usage(`No MCP server called "${name}". ${ui.grey('(aka mcp)')}`);
    if (v?.state !== 'signed-in') { io.err(`${ui.fail(v ? words('mcp.signIn.nobody', 'cli', { company: v.company }) : words('mcp.signIn.notOffered', 'cli', { server: name }))}\n`); return 1; }
    if (!v.can.allowed) { io.err(`${ui.fail(v.can.title)}\n`); return 1; }
    if (!ctx.flags.yes) {
      io.out(`  ${words('mcp.signIn.outNote', 'cli')}\n`);
      if (!(await confirm(ctx, words('mcp.signIn.outAsk', 'cli', { company: v.company }), { default: false }))) return 1;
    }
    const r = await mcpSignOut(c, name);
    if (!json(ctx, r)) io.out(r.revoked === false ? `${ui.needs(r.message)}\n` : `  ${ui.ok(r.message)}\n`);
    return 0;
  } catch (e) { return failed(ctx, e); }
}

/** aka chat: a tool needed a sign-in. Who may is asked, signs in, and true comes back; everyone else reads who has to. */
export async function askSignIn(c: Client, ui: Ui, io: Io, need: McpSignInNeed): Promise<boolean> {
  try {
    const v = (await serverOf(c, need.server))?.signIn;
    if (!v) return false;
    if (v.state === 'signed-in') return true; // somebody just did
    if (!v.can.allowed) { io.out(`${ui.needs(v.can.title)}\n`); return false; }
    const a = ((await io.ask(`${ui.needs(words('mcp.signIn.now', 'cli'))} ${ui.grey('[Y/n]')} `)) ?? 'n').trim().toLowerCase();
    if (a !== '' && a !== 'y' && a !== 'yes') return false;
    const ok = await inBrowser(c, ui, io, need.server, false);
    if (ok) io.out(`  ${ui.ok(words('mcp.signIn.done', 'cli', { company: need.company }))}\n`);
    else io.out(`  ${ui.fail(words('mcp.signIn.failed', 'cli', { company: need.company }))}\n`);
    return !!ok;
  } catch (e) { io.out(`  ${ui.fail((e as Error).message)}\n`); return false; }
}
