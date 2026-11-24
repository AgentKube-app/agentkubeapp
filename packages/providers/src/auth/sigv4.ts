// AWS Signature Version 4 with node:crypto only (no SDK). Used by the Bedrock adapter.
import { createHash, createHmac } from 'node:crypto';

export interface AwsCredentials { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

export interface SigV4Request {
  method: string;
  url: string;                       // absolute URL; query string is canonicalised from it
  headers: Record<string, string>;   // caller headers (Content-Type etc.); host and x-amz-date are added
  body: string | Uint8Array;
}

export interface SigV4Options {
  region: string;
  service?: string;                  // default 'bedrock'
  credentials: AwsCredentials;
  /** Signing time; defaults to now. Tests pass a fixed date. */
  date?: Date;
}

export interface SigV4Result {
  headers: Record<string, string>;   // the input headers plus host, x-amz-date, x-amz-content-sha256, authorization (and x-amz-security-token)
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
}

const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest();

/** 20240101T120000Z */
export function amzDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** RFC 3986 encoding as AWS wants it (encode everything but unreserved characters). */
export function awsUriEncode(s: string, encodeSlash = true): string {
  let out = '';
  for (const ch of s) {
    if (/[A-Za-z0-9\-_.~]/.test(ch) || (ch === '/' && !encodeSlash)) out += ch;
    else for (const b of Buffer.from(ch, 'utf8')) out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** Canonical path: each segment URI-encoded once more (AWS double-encodes for every service but S3). */
export function canonicalPath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname.split('/').map((seg) => awsUriEncode(seg)).join('/');
}

export function canonicalQuery(search: string): string {
  const params = new URLSearchParams(search);
  const pairs: Array<[string, string]> = [];
  for (const [k, v] of params) pairs.push([awsUriEncode(k), awsUriEncode(v)]);
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

/** Lower-case names, trimmed values with runs of spaces collapsed, sorted by name. */
export function canonicalHeaders(headers: Record<string, string>): { canonical: string; signed: string } {
  const entries = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase().trim(), v.trim().replace(/\s+/g, ' ')] as [string, string])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { canonical: entries.map(([k, v]) => `${k}:${v}\n`).join(''), signed: entries.map(([k]) => k).join(';') };
}

export function signingKey(secret: string, dateStamp: string, region: string, service: string): Buffer {
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

/** Sign a request. Pure: the same inputs and date always give the same headers. */
export function signV4(req: SigV4Request, opts: SigV4Options): SigV4Result {
  const service = opts.service ?? 'bedrock';
  const date = opts.date ?? new Date();
  const amz = amzDate(date);
  const dateStamp = amz.slice(0, 8);
  const url = new URL(req.url);
  const payloadHash = sha256Hex(req.body);

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (k.toLowerCase() !== 'host' && k.toLowerCase() !== 'authorization') headers[k] = v;
  headers.host = url.host;
  headers['x-amz-date'] = amz;
  headers['x-amz-content-sha256'] = payloadHash;
  if (opts.credentials.sessionToken) headers['x-amz-security-token'] = opts.credentials.sessionToken;

  const { canonical, signed } = canonicalHeaders(headers);
  const canonicalRequest = [req.method.toUpperCase(), canonicalPath(url.pathname), canonicalQuery(url.search), canonical, signed, payloadHash].join('\n');
  const scope = `${dateStamp}/${opts.region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(opts.credentials.secretAccessKey, dateStamp, opts.region, service)).update(stringToSign, 'utf8').digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${opts.credentials.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;

  return { headers, canonicalRequest, stringToSign, signature };
}

/** Credentials from explicit config fields, else the AWS_* environment variables. */
export function resolveAwsCredentials(
  cfg: { access_key_id?: string; secret_access_key?: string; session_token?: string } = {},
  env: Record<string, string | undefined> = process.env,
): AwsCredentials | null {
  const accessKeyId = cfg.access_key_id || env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = cfg.secret_access_key || env.AWS_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) return null;
  const sessionToken = cfg.session_token || env.AWS_SESSION_TOKEN || undefined;
  return sessionToken ? { accessKeyId, secretAccessKey, sessionToken } : { accessKeyId, secretAccessKey };
}
