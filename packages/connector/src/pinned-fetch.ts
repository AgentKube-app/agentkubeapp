// fetch to exactly the addresses that were checked. The host is looked up once, every address is checked to be public, and
// the connection goes to one of those: a name that answers something else a moment later changes nothing. The host's name
// stays in the Host header, in the TLS server name and for the certificate. Redirects are never followed.
import http from 'node:http';
import https from 'node:https';
import { lookup as systemLookup, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

/** Headers of the connection itself: never the caller's. */
const OWN_HEADER = /^(host|connection|content-length|transfer-encoding|keep-alive|upgrade|expect|te|trailer|proxy-.*)$/i;

/** `addresses`: the host's, already checked. The other hosts of the connection (a proxy) are looked up as usual. */
export function pinnedFetch(addresses: string[]): typeof fetch {
  return (input, init = {}) => new Promise<Response>((yes, no) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const all: LookupAddress[] = addresses.map((address) => ({ address, family: isIP(address) }));
    const lookup: LookupFunction = (name, o, cb) => {
      if (name !== host) { systemLookup(name, o, cb); return; }
      const fit = all.filter((a) => !o.family || a.family === (o.family === 'IPv4' ? 4 : o.family === 'IPv6' ? 6 : o.family));
      if (!fit.length) { cb(Object.assign(new Error('no address'), { code: 'ENOTFOUND' }), '', 0); return; }
      if (o.all) (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, fit); else cb(null, fit[0].address, fit[0].family);
    };
    const headers: Record<string, string> = { accept: '*/*', 'user-agent': 'node', 'accept-encoding': 'gzip, deflate' };
    new Headers(init.headers).forEach((v, k) => { if (!OWN_HEADER.test(k)) headers[k] = v; });
    const body = typeof init.body === 'string' ? Buffer.from(init.body) : undefined;
    if (body || init.method === 'POST') headers['content-length'] = String(body?.length ?? 0);
    const req = (url.protocol === 'https:' ? https : http).request(url, { method: init.method ?? 'GET', headers, lookup, signal: init.signal ?? undefined }, (res) => {
      const out = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) { try { out.append(res.rawHeaders[i], res.rawHeaders[i + 1]); } catch { /* not a header a Response can have */ } }
      const status = res.statusCode ?? 0;
      if ([204, 205, 304].includes(status) || init.method === 'HEAD') { res.resume(); yes(new Response(null, { status, headers: out })); return; }
      const packed = (res.headers['content-encoding'] ?? '').trim().toLowerCase();
      const open = packed === 'gzip' || packed === 'x-gzip' ? createGunzip() : packed === 'deflate' ? createInflate() : packed === 'br' ? createBrotliDecompress() : null;
      let from: Readable = res;
      if (open) { res.on('error', (e) => open.destroy(e)); open.on('close', () => res.destroy()); from = res.pipe(open); }
      try { yes(new Response(Readable.toWeb(from) as ReadableStream<Uint8Array>, { status, statusText: res.statusMessage, headers: out })); } catch (e) { res.destroy(); no(e as Error); }
    });
    req.on('error', no);
    req.end(body);
  });
}
