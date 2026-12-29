// A tool's own approval request (packages held for a security advisory) in the SDK's chat: asked only with askRequests, decided
// on its Inbox item, the resumed turn streamed back.
import { describe, expect, it, vi } from 'vitest';
import { AgentKubeApp, decideInboxItem, type PendingApproval, type StreamEvent } from '../src/index.js';

const PACKAGES = [{ name: 'tar', version: '7.5.24', advisories: [{ id: 'GHSA-1', severity: 'high' }] }];
const request = (approver?: { you: boolean; who: string }) => ({ title: 'install tar 7.5.24 despite 1 security advisory', packages: PACKAGES, ...(approver ? { approver } : {}) });
const OWNER = { you: true, who: 'Owner' };
const approval = (r: object) => ({ id: 'apr_1', kind: 'tool', step: 1, items: [{ skill: 'deps', args: {} }], request: r });
const parked = (r: object): StreamEvent[] => [{ type: 'approval_needed', approval: approval(r) }, { type: 'handoff', packet: {} }, { type: 'inbox_item', id: 'h9', team: 'unassigned' }, { type: 'state', status: 'waiting_human' }, { type: 'done' }];
const RESUMED: StreamEvent[] = [{ type: 'handback', step: 1 }, { type: 'action', skill: 'deps', args: {}, result: 'ok' }, { type: 'text', delta: 'It works.' }, { type: 'done' }];

function server(o: { sends: StreamEvent[]; session?: unknown; decide?: (emit: (evs: StreamEvent[]) => void) => { status?: number; json?: unknown }; onDecided?: () => unknown }) {
  const sent: Array<{ method: string; path: string; body?: unknown }> = [];
  const enc = new TextEncoder();
  const open = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const emit = (evs: StreamEvent[]) => { for (const c of open) for (const ev of evs) c.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`)); };
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const p = new URL(String(input)).pathname; const method = init?.method ?? 'GET';
    sent.push({ method, path: p, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (p.endsWith('/events')) {
      let mine: ReadableStreamDefaultController<Uint8Array>;
      return new Response(new ReadableStream<Uint8Array>({ start(c) { mine = c; open.add(c); init?.signal?.addEventListener('abort', () => { if (open.delete(mine)) c.error(new Error('aborted')); }); } }), { headers: { 'content-type': 'text/event-stream' } });
    }
    if (p.endsWith('/messages') || p.endsWith('/approval')) return new Response((p.endsWith('/messages') ? o.sends : RESUMED).map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
    if (p.endsWith('/decision')) { const r = o.decide?.(emit) ?? (emit(RESUMED), {}); return json(r.json ?? { item: {} }, r.status); }
    return json(o.session ?? {});
  }) as typeof fetch;
  const paths = () => sent.map((s) => `${s.method} ${s.path}`);
  return { api: new AgentKubeApp({ base: 'https://x.example', token: 't', fetch: f }), sent, paths, emit };
}

describe('onApproval and a tool\'s own request', () => {
  it('a handler that always answers true, without askRequests, is never called and approves nothing', async () => {
    const s = server({ sends: parked(request(OWNER)) });
    const onApproval = vi.fn(() => true);
    const r = await s.api.chat('s1').send('go', { onApproval });
    expect(onApproval).not.toHaveBeenCalled();
    expect(r.approval?.request).toMatchObject({ inbox: 'h9', approver: OWNER });
    expect(s.paths()).toEqual(['POST /api/sessions/s1/messages']);
  });
  it('askRequests: called with the packages; true decides the Inbox item and the rest of the turn streams back', async () => {
    const s = server({ sends: parked(request(OWNER)) });
    let seen: PendingApproval | undefined;
    const r = await s.api.chat('s1').send('go', { askRequests: true, onApproval: (a) => { seen = a; return true; } });
    expect(seen?.request).toMatchObject({ inbox: 'h9', packages: PACKAGES, approver: OWNER });
    expect(r).toMatchObject({ text: 'It works.', errors: [] });
    expect(r.approval).toBeUndefined();
    // the same body as decide(): nothing else is sent
    expect(s.sent.at(-1)).toEqual({ method: 'POST', path: '/api/inbox/h9/decision', body: { as: '', decision: 'approved' } });
    expect(s.paths()).toEqual(['POST /api/sessions/s1/messages', 'GET /api/sessions/s1/events', 'POST /api/inbox/h9/decision']);
  });
  it('the decision may be answered before the turn\'s events arrive (its own connection): nothing is lost or said twice', async () => {
    const s = server({ sends: parked(request(OWNER)), decide: (emit) => { setTimeout(() => emit(RESUMED), 50); return { json: { item: {}, session: { transcript: [{ role: 'user', text: '[approver approved]' }, { role: 'assistant', text: 'It works.' }] } } }; } });
    const r = await s.api.chat('s1').send('go', { askRequests: true, onApproval: () => true });
    expect(r.text).toBe('It works.');
    expect(r.approval).toBeUndefined();
  });
  it('false leaves it waiting in the Inbox (no decision is sent)', async () => {
    const s = server({ sends: parked(request(OWNER)) });
    const r = await s.api.chat('s1').send('go', { askRequests: true, onApproval: () => false });
    expect(r.approval?.request?.inbox).toBe('h9');
    expect(s.paths().some((p) => p.includes('/decision') || p.endsWith('/approval'))).toBe(false);
  });
  it('not theirs to approve: never asked; the turn names who approves it', async () => {
    const s = server({ sends: parked(request({ you: false, who: 'Owner' })) });
    const onApproval = vi.fn(() => true);
    const r = await s.api.chat('s1').send('go', { askRequests: true, onApproval });
    expect(onApproval).not.toHaveBeenCalled();
    expect(r.approval?.request?.approver).toEqual({ you: false, who: 'Owner' });
  });
  it('an event without the approver: read from the conversation; none there either (an older server): not asked', async () => {
    const s = server({ sends: parked(request()), session: { pendingApproval: approval({ ...request(OWNER), inbox: 'h9' }) } });
    expect((await s.api.chat('s1').send('go', { askRequests: true, onApproval: () => true })).text).toBe('It works.');
    const old = server({ sends: parked(request()), session: { pendingApproval: approval({ ...request(), inbox: 'h9' }) } });
    const onApproval = vi.fn(() => true);
    expect((await old.api.chat('s1').send('go', { askRequests: true, onApproval })).approval?.id).toBe('apr_1');
    expect(onApproval).not.toHaveBeenCalled();
  });
  it('decided in the Inbox while the handler is open: the turn goes on, its late answer decides nothing', async () => {
    const s = server({ sends: parked(request(OWNER)) });
    const r = await s.api.chat('s1').send('go', { askRequests: true, onApproval: () => { setTimeout(() => s.emit(RESUMED), 10); return new Promise<boolean>((ok) => { setTimeout(() => ok(true), 150); }); } });
    expect(r.text).toBe('It works.');
    await new Promise((x) => setTimeout(x, 200));
    expect(s.paths().some((p) => p.includes('/decision'))).toBe(false);
  });
  it('a refusal is an error of the turn; it still waits, unless someone else decided it (then what was said since)', async () => {
    const no = server({ sends: parked(request(OWNER)), decide: () => ({ status: 403, json: { error: 'forbidden', message: 'Only an Owner can approve this.' } }) });
    const r = await no.api.chat('s1').send('go', { askRequests: true, onApproval: () => true });
    expect(r.errors).toHaveLength(1);
    expect(r.approval?.id).toBe('apr_1');
    const late = server({ sends: parked(request(OWNER)), decide: () => ({ status: 409, json: { error: 'that approval is no longer waiting' } }), session: { status: 'active', transcript: [{ role: 'assistant', text: 'Before.' }, { role: 'user', text: '[approver approved]' }, { role: 'assistant', text: 'Installed.' }] } });
    const l = await late.api.chat('s1').send('go', { askRequests: true, onApproval: () => true });
    expect(l).toMatchObject({ text: 'Installed.', errors: ['that approval is no longer waiting'] });
    expect(l.approval).toBeUndefined();
  });
  it('the resumed turn may ask for another one: asked again', async () => {
    let n = 0;
    const s = server({ sends: parked(request(OWNER)), decide: (emit) => { emit(n++ ? RESUMED : [{ type: 'handback', step: 1 }, ...parked({ ...request(OWNER), title: 'second' })]); return {}; } });
    const titles: string[] = [];
    const r = await s.api.chat('s1').send('go', { askRequests: true, onApproval: (a) => { titles.push(a.request!.title); return true; } });
    expect(titles).toEqual([request().title, 'second']);
    expect(r.text).toBe('It works.');
  });
  it('a Manual approval is answered as before, with or without askRequests', async () => {
    const manual: StreamEvent[] = [{ type: 'approval_needed', approval: { id: 'm1', kind: 'tool', step: 1, items: [{ skill: 'x', args: {} }] } }, { type: 'done' }];
    for (const askRequests of [undefined, true]) {
      const s = server({ sends: manual });
      expect((await s.api.chat('s1').send('go', { askRequests, onApproval: () => true })).text).toBe('It works.');
      expect(s.sent.at(-1)).toEqual({ method: 'POST', path: '/api/sessions/s1/approval', body: { id: 'm1', approve: true } });
    }
  });
  it('an aborted signal ends the wait', async () => {
    const s = server({ sends: parked(request(OWNER)) });
    const ac = new AbortController();
    await expect(s.api.chat('s1').send('go', { askRequests: true, signal: ac.signal, onApproval: () => { setTimeout(() => ac.abort(), 10); return new Promise<boolean>(() => undefined); } })).rejects.toThrow();
  });
});

describe('decideInboxItem\'s press', () => {
  it('is sent only when given', async () => {
    const s = server({ sends: [] });
    await decideInboxItem(s.api.client, 'h9', 'a@x.com', 'approved', undefined, 'p_1');
    await decideInboxItem(s.api.client, 'h9', 'a@x.com', 'approved', 'Fine');
    await s.api.decide('h9', 'a@x.com', 'approved');
    expect(s.sent.map((x) => x.body)).toEqual([{ as: 'a@x.com', decision: 'approved', press: 'p_1' }, { as: 'a@x.com', decision: 'approved', note: 'Fine' }, { as: 'a@x.com', decision: 'approved' }]);
  });
});
