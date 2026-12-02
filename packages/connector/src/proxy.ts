// The sandbox's only way out (item 6a): an HTTP proxy in the connector (CONNECT for HTTPS, absolute-URI requests for plain
// HTTP) that lets a run reach only its tool's `hosts` (plus the agent's web: sites for page tools). A tool without `hosts`
// (legacy) gets open egress through it. Sealed sandboxes have no network of their own: socat inside bridges
// 127.0.0.1:<port> to this proxy's unix socket. Weak isolation listens on 127.0.0.1 instead.
import http from 'node:http';
import net from 'node:net';
import { promises as fs } from 'node:fs';
import { FRONT, FRONT_HOST, isRegistryHost, REGISTRY_DIRECT, type FrontRun, type RegistryGate } from './registry-gate.js';

/** A host name or `*.example.com`, lower case; anything else (URLs with a path, ports) is reduced to its host or dropped. */
export function normalizeHost(h: string): string | null {
  let s = h.trim().toLowerCase();
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) { try { s = new URL(s).hostname; } catch { return null; } }
  s = s.replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  return /^(\*\.)?[a-z0-9.-]+$/.test(s) && !s.includes('..') ? s : null;
}

/** null = open egress (a legacy tool without `hosts`). */
export type Allow = Set<string> | null;
export function allowList(hosts: unknown, sites?: unknown): Allow {
  if (hosts === undefined || hosts === null) return null;
  if (!Array.isArray(hosts)) throw new Error('hosts must be a list of host names');
  const out = new Set<string>();
  for (const h of [...hosts, ...(Array.isArray(sites) ? sites : [])]) {
    if (typeof h !== 'string' || h.length > 300) throw new Error('hosts must be a list of host names');
    const n = normalizeHost(h);
    if (n) out.add(n);
  }
  return out;
}

/** Exact names, and `*.example.com` for its subdomains (not example.com itself). */
export function hostAllowed(allow: Allow, host: string): boolean {
  if (allow === null) return true;
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (allow.has(h)) return true;
  for (const a of allow) if (a.startsWith('*.') && h.endsWith(a.slice(1)) && h.length > a.length - 1) return true;
  return false;
}

export interface ProxyHandle { close(): Promise<void>; /** The TCP port, when listening on 127.0.0.1. */ port?: number; socket?: string }

/** A proxy for one run. `listen`: a unix socket path (sealed) or 'tcp' (127.0.0.1, a free port). `front`: the package
 *  checkpoint (registry-gate.ts) this run's package downloads go through, at http://registry.agentkube.internal/; the
 *  public registries themselves are refused on every connection, listed or not (open egress too). */
export async function startProxy(allow: Allow, listen: string, log: (m: string) => void = () => undefined, front?: { gate: RegistryGate; run: FrontRun }): Promise<ProxyHandle> {
  const conns = new Set<net.Socket>();
  const refused = (what: string) => log(`sandbox network: refused ${what.slice(0, 200)} (not in the tool's hosts)`);
  const server = http.createServer((req, res) => {
    req.on('error', () => undefined); res.on('error', () => undefined);
    // Plain HTTP through a proxy: the request line carries the absolute URL. A client that tunnels to the registry front
    // (CONNECT registry.agentkube.internal:80, as Node's fetch does) sends origin-form requests on that tunnel.
    let url: URL;
    try { url = (req.socket as net.Socket & { akcFront?: boolean }).akcFront && (req.url ?? '').startsWith('/') ? new URL(req.url ?? '/', FRONT) : new URL(req.url ?? ''); } catch { res.writeHead(400).end('proxy: absolute URL required'); return; }
    if (url.protocol !== 'http:') { res.writeHead(400).end('proxy: only http:// here; https goes through CONNECT'); return; }
    if (url.hostname === FRONT_HOST) {
      if (!front) { res.writeHead(403).end('proxy: this run has no package registry'); return; }
      void front.gate.handle(req, res, url, front.run);
      return;
    }
    if (isRegistryHost(url.hostname)) { log(`sandbox network: refused ${url.hostname} (${REGISTRY_DIRECT})`); res.writeHead(403).end(`proxy: ${REGISTRY_DIRECT}`); return; }
    if (!hostAllowed(allow, url.hostname)) { refused(url.hostname); res.writeHead(403).end(`proxy: ${url.hostname} is not in this tool's hosts`); return; }
    const headers = { ...req.headers }; delete headers['proxy-connection']; delete headers['proxy-authorization'];
    const up = http.request({ host: url.hostname, port: url.port || 80, method: req.method, path: url.pathname + url.search, headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on('error', (e) => { if (!res.headersSent) res.writeHead(502); res.end(`proxy: ${e.message}`); });
    req.pipe(up);
  });
  // A tool may hang up at any moment: no socket error ever reaches the connector's process.
  server.on('clientError', (_e, s: net.Socket) => s.destroy());
  server.on('connect', (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    conns.add(client); client.on('close', () => conns.delete(client));
    const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? '');
    if (!m) { client.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
    const host = m[1].replace(/^\[|\]$/g, ''); const port = Number(m[2]);
    // a tunnel to the registry front (plain HTTP inside): served here, by this proxy's own HTTP handler, never connected out
    if (host.toLowerCase() === FRONT_HOST && port === 80 && front) {
      (client as net.Socket & { akcFront?: boolean }).akcFront = true;
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) client.unshift(head);
      server.emit('connection', client);
      return;
    }
    if (isRegistryHost(host)) { log(`sandbox network: refused ${host} (${REGISTRY_DIRECT})`); client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\nproxy: ${REGISTRY_DIRECT}\n`); return; }
    if (!hostAllowed(allow, host)) { refused(host); client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\nproxy: ${host} is not in this tool's hosts\n`); return; }
    const up = net.connect({ host, port }, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) up.write(head);
      up.pipe(client); client.pipe(up);
    });
    conns.add(up); up.on('close', () => conns.delete(up));
    up.on('error', () => client.destroy());
    client.on('close', () => up.destroy());
  });
  server.on('connection', (s: net.Socket) => { s.on('error', () => undefined); conns.add(s); s.on('close', () => conns.delete(s)); });
  let port: number | undefined;
  if (listen === 'tcp') {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
    port = (server.address() as net.AddressInfo).port;
  } else {
    await fs.rm(listen, { force: true });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(listen, () => resolve()); });
    // The sandbox runs as the tools user: the group (tools) may connect.
    await fs.chmod(listen, 0o660).catch(() => undefined);
  }
  return {
    port, socket: listen === 'tcp' ? undefined : listen,
    close: async () => {
      for (const c of conns) c.destroy();
      await new Promise<void>((r) => server.close(() => r()));
      if (listen !== 'tcp') await fs.rm(listen, { force: true }).catch(() => undefined);
    },
  };
}

/** The variables that send a run's traffic through the proxy (curl, Python requests, pip, npm, Node 24's fetch). */
export function proxyEnv(port: number): Record<string, string> {
  const u = `http://127.0.0.1:${port}`;
  return {
    HTTP_PROXY: u, HTTPS_PROXY: u, ALL_PROXY: u, http_proxy: u, https_proxy: u, all_proxy: u,
    npm_config_proxy: u, npm_config_https_proxy: u,
    NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
  };
}
