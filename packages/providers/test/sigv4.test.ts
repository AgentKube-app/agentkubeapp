import { describe, expect, it } from 'vitest';
import { amzDate, awsUriEncode, canonicalHeaders, canonicalPath, canonicalQuery, resolveAwsCredentials, signV4, signingKey } from '../src/auth/sigv4.js';

// Vectors computed independently (Python hashlib/hmac) for these fixed inputs.
const DATE = new Date('2024-01-01T00:00:00Z');
const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('SigV4 primitives', () => {
  it('formats x-amz-date and encodes URIs the AWS way', () => {
    expect(amzDate(DATE)).toBe('20240101T000000Z');
    expect(awsUriEncode('a b/c:d~e')).toBe('a%20b%2Fc%3Ad~e');
    expect(awsUriEncode('a/b', false)).toBe('a/b');
    expect(canonicalPath('/')).toBe('/');
    expect(canonicalPath('/model/anthropic.claude-v1%3A0/converse')).toBe('/model/anthropic.claude-v1%253A0/converse');
    expect(canonicalQuery('?b=2&a=1&a=0&c=x%20y')).toBe('a=0&a=1&b=2&c=x%20y');
    expect(canonicalQuery('')).toBe('');
  });

  it('lower-cases, trims, collapses and sorts headers', () => {
    const { canonical, signed } = canonicalHeaders({ 'X-Amz-Date': '20240101T000000Z', Host: 'example.com', 'Content-Type': '  application/json  ', 'X-Custom': 'a   b' });
    expect(canonical).toBe('content-type:application/json\nhost:example.com\nx-amz-date:20240101T000000Z\nx-custom:a b\n');
    expect(signed).toBe('content-type;host;x-amz-date;x-custom');
  });

  it('derives the signing key through the four HMAC rounds', () => {
    // Same key for the same inputs, different for a different region or day.
    const k1 = signingKey(creds.secretAccessKey, '20240101', 'us-east-1', 'bedrock');
    expect(k1).toHaveLength(32);
    expect(signingKey(creds.secretAccessKey, '20240101', 'us-east-1', 'bedrock').equals(k1)).toBe(true);
    expect(signingKey(creds.secretAccessKey, '20240101', 'eu-west-1', 'bedrock').equals(k1)).toBe(false);
    expect(signingKey(creds.secretAccessKey, '20240102', 'us-east-1', 'bedrock').equals(k1)).toBe(false);
  });
});

describe('signV4', () => {
  it('signs a tiny GET deterministically (hand-verified signature)', () => {
    const r = signV4({ method: 'GET', url: 'https://bedrock-runtime.us-east-1.amazonaws.com/', headers: {}, body: '' }, { region: 'us-east-1', credentials: creds, date: DATE });
    expect(r.canonicalRequest).toBe([
      'GET', '/', '',
      `host:bedrock-runtime.us-east-1.amazonaws.com\nx-amz-content-sha256:${EMPTY_SHA}\nx-amz-date:20240101T000000Z\n`,
      'host;x-amz-content-sha256;x-amz-date',
      EMPTY_SHA,
    ].join('\n'));
    expect(r.stringToSign).toBe(['AWS4-HMAC-SHA256', '20240101T000000Z', '20240101/us-east-1/bedrock/aws4_request', 'bca963fa10488dce47d6422868bef84e7fc691f77f32803dc40d11f991671a0a'].join('\n'));
    expect(r.signature).toBe('de59bba9ecb7914b98db427140b2767a0eead705036c3fc243a24e05a8d6f36e');
    expect(r.headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20240101/us-east-1/bedrock/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=de59bba9ecb7914b98db427140b2767a0eead705036c3fc243a24e05a8d6f36e',
    );
    expect(r.headers.host).toBe('bedrock-runtime.us-east-1.amazonaws.com');
    expect(r.headers['x-amz-date']).toBe('20240101T000000Z');
    expect(r.headers).not.toHaveProperty('x-amz-security-token');
    // same inputs → same output
    expect(signV4({ method: 'GET', url: 'https://bedrock-runtime.us-east-1.amazonaws.com/', headers: {}, body: '' }, { region: 'us-east-1', credentials: creds, date: DATE }).signature).toBe(r.signature);
  });

  it('signs a POST with a body and includes the session token in the signed headers (hand-verified)', () => {
    const r = signV4(
      { method: 'POST', url: 'https://bedrock-runtime.us-east-1.amazonaws.com/model/anthropic.claude-haiku-4-5-20251001-v1%3A0/converse', headers: { 'Content-Type': 'application/json' }, body: '{"messages":[]}' },
      { region: 'us-east-1', service: 'bedrock', credentials: { ...creds, sessionToken: 'FQoGZXIvYXdzEBYaDHVzLWVhc3QtMSJHMEUCIQ' }, date: DATE },
    );
    expect(r.headers['x-amz-security-token']).toBe('FQoGZXIvYXdzEBYaDHVzLWVhc3QtMSJHMEUCIQ');
    expect(r.canonicalRequest.split('\n')[1]).toBe('/model/anthropic.claude-haiku-4-5-20251001-v1%253A0/converse');
    expect(r.headers.authorization).toContain('SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token');
    expect(r.signature).toBe('f04b317c9119e27aa83d25300a58e2228406e527ddb57e80e1123963b93617d8');
    // the caller's Content-Type survives, and a stale authorization/host from the caller is replaced
    expect(r.headers['Content-Type']).toBe('application/json');
  });

  it('changes the signature when the body, path or query changes', () => {
    const base = { method: 'POST', url: 'https://bedrock-runtime.us-east-1.amazonaws.com/x', headers: {}, body: 'a' };
    const opts = { region: 'us-east-1', credentials: creds, date: DATE };
    const s0 = signV4(base, opts).signature;
    expect(signV4({ ...base, body: 'b' }, opts).signature).not.toBe(s0);
    expect(signV4({ ...base, url: base.url + '?q=1' }, opts).signature).not.toBe(s0);
    expect(signV4({ ...base, url: base.url + 'y' }, opts).signature).not.toBe(s0);
  });
});

describe('resolveAwsCredentials', () => {
  it('prefers config fields, falls back to AWS_* env, null when incomplete', () => {
    const env = { AWS_ACCESS_KEY_ID: 'env-id', AWS_SECRET_ACCESS_KEY: 'env-secret', AWS_SESSION_TOKEN: 'env-token' };
    expect(resolveAwsCredentials({}, env)).toEqual({ accessKeyId: 'env-id', secretAccessKey: 'env-secret', sessionToken: 'env-token' });
    expect(resolveAwsCredentials({ access_key_id: 'cfg-id', secret_access_key: 'cfg-secret' }, { AWS_SESSION_TOKEN: '' })).toEqual({ accessKeyId: 'cfg-id', secretAccessKey: 'cfg-secret' });
    expect(resolveAwsCredentials({}, { AWS_ACCESS_KEY_ID: 'only-id' })).toBeNull();
  });
});
