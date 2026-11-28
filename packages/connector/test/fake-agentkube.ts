// A fake AgentKubeApp side for the connector's tests, built only from wire.ts: pairing codes, signed polls, signed work items,
// answers and a tools bundle, over real HTTP on 127.0.0.1.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { checkRequest, newKeyPair, nonce, PATHS, sha256, signTools, signWork, stableJson, type PairRequest, type PollRequest, type ToolsResponse, type WorkAnswer, type WorkItem } from '../src/wire.js';

export class FakeAgentKube {
  readonly server = newKeyPair();
  codes = new Set<string>(['PAIR-1234']);
  connectors = new Map<string, { publicKey: string; revoked: boolean }>();
  pairs: PairRequest[] = [];
  polls: PollRequest[] = [];
  answers: WorkAnswer[] = [];
  refused: string[] = [];
  toolFetches = 0;
  /** Raw items to hand out on the next poll (already signed, or deliberately not). */
  queue: unknown[] = [];
  files: ToolsResponse['files'] = [];
  demo = false;
  /** How long a poll with no work waits. */
  pollWaitMs = 50;
  private seen = new Set<string>();
  private http = http.createServer((req, res) => { void this.handle(req, res); });
  private waiters: Array<(a: WorkAnswer) => void> = [];
  url = '';
  /** Test knobs: serve the tools bundle unsigned, or signed with a key that is not AgentKubeApp's. */
  unsignedTools = false;
  forgeTools = false;

  get toolsVersion(): string { return sha256(stableJson(this.files)); }

  async start(port = 0): Promise<this> {
    await new Promise<void>((r) => this.http.listen(port, '127.0.0.1', () => r()));
    this.url = `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`;
    return this;
  }
  async stop(): Promise<void> {
    this.http.closeAllConnections();
    await new Promise<void>((r) => this.http.close(() => r()));
  }

  /** A properly signed work item for this connector. */
  work(connectorId: string, op: string, args: Record<string, unknown>, over: Partial<Omit<WorkItem, 'signature'>> = {}): WorkItem {
    return signWork({ id: `w-${nonce()}`, connectorId, op: op as WorkItem['op'], args, expiresAt: Date.now() + 20_000, nonce: nonce(), ...over }, this.server.privateKey);
  }
  /** Resolves with the next answer posted. */
  nextAnswer(): Promise<WorkAnswer> { return new Promise((r) => this.waiters.push(r)); }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const path = req.url ?? '';
    if (path === PATHS.pair) {
      const p = JSON.parse(body) as PairRequest; this.pairs.push(p);
      if (!this.codes.delete(p.code)) return send(400, { error: 'unknown or used pairing code' });
      const id = `c-${this.connectors.size + 1}`;
      this.connectors.set(id, { publicKey: p.publicKey, revoked: false });
      return send(200, { connectorId: id, org: 'org-1', serverKey: this.server.publicKey });
    }
    const id = String(req.headers['x-akc-connector'] ?? '');
    const c = this.connectors.get(id);
    if (!c || c.revoked) return send(401, { error: 'unknown connector' });
    const ok = checkRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path, body, publicKey: c.publicKey, seen: (cid, n) => { const k = cid + n; const had = this.seen.has(k); this.seen.add(k); return had; } });
    if (!ok.ok) { this.refused.push(ok.error); return send(401, { error: ok.error }); }
    if (path === PATHS.poll) {
      this.polls.push(JSON.parse(body) as PollRequest);
      if (!this.queue.length) await new Promise((r) => setTimeout(r, this.pollWaitMs));
      const work = this.queue.splice(0);
      return send(200, { work, toolsVersion: this.toolsVersion, demo: this.demo });
    }
    if (path === PATHS.tools) {
      this.toolFetches++;
      const t = { version: this.toolsVersion, files: this.files, connectorId: id, issuedAt: Date.now() };
      return send(200, this.unsignedTools ? { ...t, signature: '' } : signTools(t, this.forgeTools ? newKeyPair().privateKey : this.server.privateKey));
    }
    if (path === PATHS.answer) {
      const a = JSON.parse(body) as WorkAnswer; this.answers.push(a);
      for (const w of this.waiters.splice(0)) w(a);
      return send(200, { ok: true });
    }
    send(404, { error: 'not found' });
  }
}

export const TOOL = (name: string, body: string, fm = '') => `---\nname: ${name}\ndescription: The ${name} tool.\n${fm}---\n\n${body}\n`;
