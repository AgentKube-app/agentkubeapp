// A tool that waits for held packages (src/held.ts): the words and the link in every app, the card's buttons only in an app
// whose card may approve, the proof of a person's press only in the result's _meta, and the card's own behavior.
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { words } from '@agentkubeapp/core';
import { CARD_APPROVE_APPS, CARD_HTML, CARD_META_KEY, createDoor, heldCardOf, TOOLS, type HeldCard } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const PRESS = 'press-SECRET-7f3a';
const HELD = [
  { name: 'image-size', version: '1.2.1', advisories: [{ id: 'GHSA-a', severity: 'high' }, { id: 'GHSA-b', severity: 'high' }] },
  { name: 'postcss', version: '8.4.49', advisories: [{ id: 'GHSA-c', severity: 'high' }] },
  { name: 'tar', version: '7.5.24', advisories: [{ id: 'GHSA-d', severity: 'high' }, { id: 'GHSA-e', severity: 'high' }, { id: 'GHSA-f', severity: 'high' }] },
];
const WAITING = { action: 'a-1', inboxItem: 'i-7', title: 'install 3 packages despite 6 security advisories', packages: ['ffmpeg'], held: HELD, approver: { you: true, who: 'Owner' } };
const RUN = { conversation: 'c-42', tool: 'pulse-mobile-deps', args: { a: 1 }, position: 'p1', step: 2, max_file_mb: 20 };
const LINK = `${PUBLIC}/console/conversations?c=c-42`;

type Result = { content: Array<{ text: string }>; structuredContent?: { waiting?: Record<string, unknown> }; isError?: boolean; _meta: Record<string, { hold?: HeldCard } & Record<string, unknown>> };
type Answer = { status?: number; body: unknown };
/** One tools/call through the door, with the site's answers and what it was sent. The site gives `press` only when asked. */
async function call(name: string, args: Record<string, unknown>, o: { app?: string; listed?: string[]; access?: string[]; waiting?: Record<string, unknown>; answers?: Record<string, Answer>; always?: boolean } = {}) {
  const sent: Array<{ route: string; body: Record<string, unknown> }> = [];
  const site = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.slice('/console'.length);
    const route = `${init?.method ?? 'GET'} ${path}`;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    if (init?.method === 'POST') sent.push({ route, body });
    const waiting = { ...(o.waiting ?? WAITING), ...(body.press === true || o.always ? { press: PRESS } : {}) };
    const a: Answer = o.answers?.[route]
      ?? (path === '/api/auth/me' ? { body: { user: { email: 'ana@acme.test' }, oauth: { scopes: ['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide'], app: o.app ?? 'Card App', ...(o.access ? { access: o.access } : {}) } } }
        : path === '/api/sessions/c-42/tools/pulse-mobile-deps' ? { status: 202, body: { waiting } } : { status: 404, body: { error: 'not found' } });
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const door = createDoor({ base: BASE, secret: 's', publicUrl: PUBLIC, fetch: site, ...(o.listed ? { cardApproveApps: o.listed } : {}) });
  const res = await door.fetch(new Request(`${PUBLIC}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  const result = ((await res.json()) as { result: Result }).result;
  return { result, sent, text: result.content.map((c) => c.text).join('\n') };
}
const LISTED = { listed: ['Card App'] };

describe('run_agent_tool waits for held packages', () => {
  it('no app is on the list yet', () => { expect(CARD_APPROVE_APPS).toEqual([]); });

  it('a listed app, an Owner: the press is asked for, and is only in the card\'s _meta', async () => {
    const r = await call('run_agent_tool', { ...RUN, message: 'Check it' }, LISTED);
    expect(r.sent).toEqual([{ route: 'POST /api/sessions/c-42/tools/pulse-mobile-deps', body: { args: { a: 1 }, press: true, maxFileMb: 20, message: 'Check it', position: 'p1', step: 2 } }]);
    const hold = r.result._meta[CARD_META_KEY].hold!;
    expect(hold).toMatchObject({
      id: 'i-7', press: PRESS, title: 'Install 3 packages for pulse-mobile-deps?', why: 'They have high security advisories. Approving installs these exact versions on your gateway.',
      packages: [{ name: 'image-size 1.2.1', note: '2 advisories' }, { name: 'postcss 8.4.49', note: '1 advisory' }, { name: 'tar 7.5.24', note: '3 advisories' }],
    });
    // the whole answer, serialized: the press is there once, and gone without _meta
    expect(JSON.stringify(r.result).split(PRESS)).toHaveLength(2);
    const { _meta, ...model } = r.result;
    expect(JSON.stringify(_meta)).toContain(PRESS);
    expect(JSON.stringify(model)).not.toMatch(/press-SECRET|"press"/);
    expect(r.text).toContain(LINK);
  });

  it('an app not on the list, an Owner: the link, no press asked, no buttons', async () => {
    const r = await call('run_agent_tool', RUN);
    expect(r.sent[0].body).toEqual({ args: { a: 1 }, maxFileMb: 20, position: 'p1', step: 2 });
    expect(r.text.split('\n').slice(0, 3)).toEqual([
      'You need to approve this before it works: image-size 1.2.1, postcss 8.4.49 and tar 7.5.24 have high security advisories.',
      `Open it to decide: ${LINK}`,
      'The link opens this conversation with the approval card. The AI app cannot approve it for you.',
    ]);
    expect(r.text).toContain('Only a person can approve this: do not call approve_inbox_item for it.');
    expect(r.result._meta[CARD_META_KEY].hold).toBeUndefined();
    // an app that gives its model only the structured content reads the same words
    expect(r.result.structuredContent!.waiting).toEqual({ ...WAITING, message: r.text });
    expect(r.result.isError).toBeFalsy();
  });

  it('a site that sends a press nobody asked for: it reaches nothing', async () => {
    expect(JSON.stringify((await call('run_agent_tool', RUN, { always: true })).result)).not.toContain('SECRET');
  });

  it('the link opens the conversation in its project; the default project has no prefix', async () => {
    expect((await call('run_agent_tool', { ...RUN, project: 'mobile' })).text).toContain(`${PUBLIC}/console/p/mobile/conversations?c=c-42`);
    expect((await call('run_agent_tool', { ...RUN, project: 'default' })).text).toContain(LINK);
  });

  it('not an Owner: who has to approve, no link, no buttons, on a listed app too', async () => {
    const waiting = { ...WAITING, approver: { you: false, who: 'Owner' } };
    for (const o of [{}, { ...LISTED, always: true }]) {
      const r = await call('run_agent_tool', RUN, { ...o, waiting });
      expect(r.text).toContain('Owner needs to approve this before it works: image-size 1.2.1');
      expect(r.text).toContain('It waits in the Inbox on AgentKube.app.');
      expect(r.text).not.toContain('http');
      expect(r.result._meta[CARD_META_KEY].hold).toBeUndefined();
      expect(JSON.stringify(r.result)).not.toContain('SECRET');
    }
  });

  it('an organization without the console: the person is asked in the chat, with every advisory; no link', async () => {
    const r = await call('run_agent_tool', RUN, { access: [] });
    expect(r.text.split('\n').slice(0, 5)).toEqual([
      'You need to approve this before it works: image-size 1.2.1, postcss 8.4.49 and tar 7.5.24 have high security advisories.',
      '- image-size 1.2.1: GHSA-a (high), GHSA-b (high)',
      '- postcss 8.4.49: GHSA-c (high)',
      '- tar 7.5.24: GHSA-d (high), GHSA-e (high), GHSA-f (high)',
      words('heldApproval.app.askPerson', 'sdk', { item: 'i-7' }),
    ]);
    expect(r.text).toContain('Call approve_inbox_item with id "i-7" only after they say yes to exactly this.');
    expect(r.text).not.toContain('do not call approve_inbox_item');
    expect(r.text).not.toContain('http');
    expect(r.sent[0].body).not.toHaveProperty('press');
    expect(r.result.structuredContent!.waiting).toEqual({ ...WAITING, message: r.text });
  });
  it('without the console, someone who may not approve: who has to, and the app is told not to', async () => {
    const r = await call('run_agent_tool', RUN, { access: [], waiting: { ...WAITING, approver: { you: false, who: 'Owner' } } });
    expect(r.text).toContain('Owner needs to approve this before it works');
    expect(r.text).toContain('do not call approve_inbox_item for it');
    expect(r.text).not.toContain('Ask the person in this chat');
  });
  it('the console opened by staff: the link again, not the question in the chat', async () => {
    const r = await call('run_agent_tool', RUN, { access: ['console'] });
    expect(r.text).toContain(`Open it to decide: ${LINK}`);
    expect(r.text).toContain('do not call approve_inbox_item for it');
  });

  it('an older gateway that does not say the packages: today\'s words; a listed app\'s card shows the title', async () => {
    const { held: _held, ...waiting } = WAITING;
    const r = await call('run_agent_tool', RUN, { waiting });
    expect(r.text.startsWith(words('agentChat.approveYou', 'sdk', { title: WAITING.title }))).toBe(true);
    expect(r.result.structuredContent).toEqual({ waiting });
    expect((await call('run_agent_tool', RUN, { ...LISTED, waiting })).result._meta[CARD_META_KEY].hold).toMatchObject({ title: WAITING.title, why: '', packages: [], press: PRESS });
  });

  it('one package, and how severe', async () => {
    const one = { ...WAITING, held: [HELD[1]] };
    expect((await call('run_agent_tool', RUN, { waiting: one })).text).toContain('postcss 8.4.49 has a high security advisory.');
    const both = { ...WAITING, held: [HELD[1], { name: 'x', version: '1.0.0', advisories: [{ id: 'g', severity: 'critical' }] }] };
    expect((await call('run_agent_tool', RUN, { waiting: both })).text).toContain('postcss 8.4.49 and x 1.0.0 have high or critical security advisories.');
    expect(heldCardOf(one, PRESS, 'deps')).toMatchObject({ title: 'Install 1 package for deps?' });
  });
});

describe('approve_inbox_item and request_changes', () => {
  const route = 'POST /api/inbox/i-7/decision';
  it('the press goes on in the decision; without one, the body is as before', async () => {
    const answers = { [route]: { body: { item: { id: 'i-7' } } } };
    expect((await call('approve_inbox_item', { id: 'i-7', note: 'ok', press: PRESS }, { answers })).sent).toEqual([{ route, body: { as: '', decision: 'approved', note: 'ok', press: PRESS } }]);
    expect((await call('approve_inbox_item', { id: 'i-7', note: 'ok' }, { answers })).sent).toEqual([{ route, body: { as: '', decision: 'approved', note: 'ok' } }]);
    expect((await call('approve_inbox_item', { id: 'i-7', press: PRESS }, { answers })).result.structuredContent).toEqual({ item: { id: 'i-7' } });
    expect((await call('request_changes', { id: 'i-7' }, { answers })).sent).toEqual([{ route, body: { as: '', decision: 'changes' } }]);
  });
  it('refused without a press: the server\'s words and the link, once; without the console no link', async () => {
    const message = 'A person has to approve this package.';
    const refused = (link?: string, said = message) => ({ [route]: { status: 403, body: { error: 'forbidden', message: said, needsPerson: true, ...(link ? { link } : {}) } } });
    const r = await call('approve_inbox_item', { id: 'i-7' }, { answers: refused(LINK) });
    expect(r.result.isError).toBe(true);
    expect(r.text).toContain(message);
    expect(r.text).toContain(`Open it to decide: ${LINK}`);
    expect((await call('approve_inbox_item', { id: 'i-7' }, { answers: refused() })).text).toContain(`${PUBLIC}/console/inbox/i-7`);
    expect((await call('approve_inbox_item', { id: 'i-7' }, { answers: refused(LINK, `${message} ${LINK}`) })).text.split(LINK)).toHaveLength(2);
    expect((await call('approve_inbox_item', { id: 'i-7' }, { answers: refused(LINK), access: [] })).text).not.toContain('http');
  });
  it('another refusal keeps its words only', async () => {
    const r = await call('approve_inbox_item', { id: 'i-7' }, { answers: { [route]: { status: 403, body: { error: 'forbidden', message: 'needs Owner' } } } });
    expect(r.text).not.toContain('http');
  });
});

describe('every other answer is the same on a listed app', () => {
  it('a read tool, a finished tool run, another approval', async () => {
    const run = 'POST /api/sessions/c-42/tools/pulse-mobile-deps';
    for (const [name, args, answers] of [
      ['whoami', {}, undefined], ['run_agent_tool', RUN, { [run]: { body: { ok: true, output: 'made it' } } }], ['run_agent_tool', RUN, { [run]: { status: 202, body: { running: { tool: 'x' } } } }],
      ['run_agent_tool', RUN, { [run]: { status: 202, body: { waiting: { action: 'a', inboxItem: 'i', title: 'Refund', approver: { you: true, who: 'Owner' } } } } }],
    ] as Array<[string, Record<string, unknown>, Record<string, Answer> | undefined]>) {
      const plain = await call(name, args, { answers });
      expect((await call(name, args, { answers, ...LISTED })).result, name).toEqual(plain.result);
      expect(JSON.stringify(plain.result)).not.toContain('hold');
    }
  });
  it('only two tools have a call of the card', () => { expect(TOOLS.filter((t) => t.card).map((t) => t.name).sort()).toEqual(['approve_inbox_item', 'run_agent_tool']); });
});

// ---- the card's own script, over a page of plain objects (no browser): its messages to the host and what it shows --------
interface El { textContent: string; className: string; hidden: boolean; disabled: boolean; children: El[]; onclick?: () => void }
function openCard() {
  const made = (hidden = false): El => {
    const e = { className: '', hidden, disabled: false, children: [] as El[], own: '' };
    return Object.assign(Object.create({ setAttribute() {}, addEventListener() {}, focus() {}, appendChild(this: El, c: El) { this.children.push(c); }, set innerHTML(_v: string) { throw new Error('innerHTML'); } }) as object, e, {}) as unknown as El;
  };
  const els: Record<string, El> = Object.fromEntries([...CARD_HTML.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)].map((m) => [m[1], made(/\shidden/.test(m[0]))]));
  for (const e of Object.values(els)) { let t = ''; Object.defineProperty(e, 'textContent', { get: () => t, set: (v: string) => { t = String(v); e.children.length = 0; } }); }
  const sent: Array<{ id?: number; method: string; params: Record<string, unknown> }> = [];
  let listen: (e: { data: unknown }) => void = () => undefined;
  const body = made();
  const document = { getElementById: (id: string) => els[id], createElement: () => made(), body, documentElement: { getBoundingClientRect: () => ({ width: 300.2, height: 240.6 }), setAttribute() {}, style: { setProperty() {} } } };
  const window = { parent: { postMessage: (m: never) => sent.push(m) }, addEventListener: (_n: string, f: typeof listen) => { listen = f; } };
  runInNewContext(/<script>([\s\S]*)<\/script>/.exec(CARD_HTML)![1], { window, document, Promise, Object, Math });
  const post = async (m: Record<string, unknown>) => { listen({ data: { jsonrpc: '2.0', ...m } }); await new Promise((r) => setTimeout(r, 0)); };
  return { els, body, sent, post, calls: () => sent.filter((m) => m.method === 'tools/call') };
}
describe('the card', () => {
  const show = async (extra: Partial<typeof WAITING> = {}) => {
    const c = openCard();
    await c.post({ method: 'ui/notifications/tool-result', params: { _meta: { [CARD_META_KEY]: { title: 'Run agent tool', hold: heldCardOf({ ...WAITING, ...extra }, PRESS, 'pulse-mobile-deps') } } } });
    return c;
  };
  it('asks: the title, the packages, two buttons, and its size to the host', async () => {
    const c = await show({ held: [{ ...HELD[0], name: '<img src=x>' }] });
    expect(c.els['hold-badge'].textContent).toBe('Waiting for you');
    expect(c.els['hold-title'].textContent).toBe('Install 1 package for pulse-mobile-deps?');
    expect(c.els['hold-packages'].children[0].children.map((e) => e.textContent)).toEqual(['<img src=x> 1.2.1', '2 advisories']);
    expect([c.els.approve.textContent, c.els.changes.textContent]).toEqual(['Approve', 'Request changes']);
    expect([c.els.hold.hidden, c.els['hold-buttons'].hidden]).toEqual([false, false]);
    expect(c.sent[c.sent.length - 1]).toMatchObject({ method: 'ui/notifications/size-changed', params: { width: 301, height: 241 } });
  });
  it('Approve sends approve_inbox_item with the item and the press, once; then approved', async () => {
    const c = await show();
    c.els.approve.onclick!();
    expect(c.els.approve.disabled && c.els.changes.disabled).toBe(true);
    expect(c.calls().map((m) => m.params)).toEqual([{ name: 'approve_inbox_item', arguments: { id: 'i-7', press: PRESS } }]);
    await c.post({ id: c.calls()[0].id, result: { content: [{ type: 'text', text: 'ok' }] } });
    expect([c.els['hold-badge'].textContent, c.els['hold-title'].textContent, c.els['hold-buttons'].hidden]).toEqual(['Approved', '3 packages approved by you', true]);
    expect(c.els['hold-why'].textContent).toBe('AgentKube.app installs them and runs pulse-mobile-deps. The result comes with your next message.');
  });
  it('Request changes sends request_changes without the press; then changes asked', async () => {
    const c = await show();
    c.els.changes.onclick!();
    expect(c.calls().map((m) => m.params)).toEqual([{ name: 'request_changes', arguments: { id: 'i-7' } }]);
    await c.post({ id: c.calls()[0].id, result: { content: [] } });
    expect(c.els['hold-badge'].textContent).toBe('Changes requested');
  });
  it('refused: the server\'s words, no buttons; not passed on by the app: the buttons come back', async () => {
    const c = await show();
    c.els.approve.onclick!();
    await c.post({ id: c.calls()[0].id, error: { code: -32000, message: 'no' } });
    expect([c.els.approve.disabled, c.els['hold-buttons'].hidden, c.els['hold-note'].hidden]).toEqual([false, false, false]);
    c.els.approve.onclick!();
    await c.post({ id: c.calls()[1].id, result: { isError: true, content: [{ type: 'text', text: 'This item is done' }] } });
    expect([c.els['hold-title'].textContent, c.els['hold-why'].textContent, c.els['hold-buttons'].hidden]).toEqual(['Your decision was not saved', 'This item is done', true]);
  });
  it('any other result: the card as before, no question', async () => {
    const c = openCard();
    await c.post({ method: 'ui/notifications/tool-result', params: { _meta: { [CARD_META_KEY]: { title: 'Whoami', does: 'd', effect: 'read', aka: 'aka whoami', summary: 'Done.' } } } });
    expect([c.els.title.textContent, c.els.badge.textContent, c.els.hold.hidden, c.els['hold-badge'].hidden, c.body.className]).toEqual(['Whoami', 'Read only', true, true, 'ready']);
  });
});
