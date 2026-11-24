// A fake AgentKubeApp engine for the gateway clock's Docker check (schedules.sh, ), built only from wire.ts: it pairs one
// connector, hands it one signed schedules.sync (an every-30s schedule) once, then a meta.hello after each fire, and
// prints each signed schedule.fire it receives on PATHS.events as `FIRE <agent>/<id> <slot>`. Listens on 127.0.0.1:8787;
// the connector container shares its network (docker run --network container:<this>), so plain http to localhost is allowed.
import http from 'node:http';
import { checkRequest, newKeyPair, nonce, PATHS, sha256, signTools, signWork, stableJson, type EventsRequest, type PairRequest, type WorkAnswer } from '../../../packages/gateway/connector/src/wire.js';

const server = newKeyPair();
const CODE = process.env.PAIR_CODE ?? 'SCHED-CHECK-1';
let connector: { id: string; publicKey: string } | null = null;
let synced = false;
let helloWanted = false;
const seen = new Set<string>();
const say = (m: string) => console.log(`${new Date().toISOString()} ${m}`);

http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString('utf8');
  const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  const p = req.url ?? '';
  if (p === PATHS.pair) {
    const r = JSON.parse(body) as PairRequest;
    if (r.code !== CODE || connector) return send(400, { error: 'bad code' });
    connector = { id: 'org-check.c1', publicKey: r.publicKey };
    say('PAIRED');
    return send(200, { connectorId: connector.id, org: 'org-check', serverKey: server.publicKey });
  }
  if (!connector || req.headers['x-akc-connector'] !== connector.id) return send(401, { error: 'unknown connector' });
  const ok = checkRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p, body, publicKey: connector.publicKey, seen: (c, n) => { const k = c + n; const had = seen.has(k); seen.add(k); return had; } });
  if (!ok.ok) { say(`REFUSED ${ok.error}`); return send(401, { error: ok.error }); }
  const files: Array<{ path: string; content: string }> = [];
  if (p === PATHS.poll) {
    const work = [];
    const item = (op: string, args: Record<string, unknown>) => signWork({ id: `w-${nonce()}`, connectorId: connector!.id, op: op as never, args, expiresAt: Date.now() + 20_000, nonce: nonce() }, server.privateKey);
    if (!synced) { synced = true; work.push(item('schedules.sync', { schedules: [{ agent: 'check', id: 'every30', every: '30s', missed: 'once' }] })); say('SYNC sent'); }
    else if (helloWanted) { helloWanted = false; work.push(item('meta.hello', {})); }
    else await new Promise((r) => setTimeout(r, 3000));
    return send(200, { work, toolsVersion: sha256(stableJson(files)), demo: false });
  }
  if (p === PATHS.tools) return send(200, signTools({ version: sha256(stableJson(files)), files, connectorId: connector.id, issuedAt: Date.now() }, server.privateKey));
  if (p === PATHS.answer) {
    const a = JSON.parse(body) as WorkAnswer;
    const r = 'result' in a ? a.result as { schedules?: unknown; count?: unknown } : null;
    if (r && 'schedules' in r) say(`HELLO ${JSON.stringify(r.schedules)}`);
    else say(`ANSWER ${JSON.stringify('result' in a ? a.result : a.error)}`);
    return send(200, { ok: true });
  }
  if (p === PATHS.events) {
    const e = JSON.parse(body) as EventsRequest;
    for (const f of e.events) if (f.type === 'schedule.fire') say(`FIRE ${f.agent}/${f.id} ${f.slot}`);
    helloWanted = true;
    return send(200, { accepted: e.events.length });
  }
  send(404, { error: 'not found' });
}).listen(8787, '127.0.0.1', () => say('ENGINE listening'));
