// Step 1 E: a conversation's files read through Client.requestBytes, the named Download all (.zip) route, and the retry
// while the file or the gateway is not ready yet (the console's fetchWhenReady: 404, 5xx and network errors, 8 tries).
import { describe, it, expect } from 'vitest';
import { ApiError, Client, FILE_READ_TRIES, conversationZip, fileReadWait, getBytes, getFile, readWhenReady } from '../src/index.js';

type Answer = Response | Error;
function stub(answers: Answer[]) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const a = answers.length > 1 ? answers.shift()! : answers[0];
    if (a instanceof Error) throw a;
    return a.clone();
  }) as unknown as typeof globalThis.fetch;
  return { client: new Client({ base: 'https://a.test/console/', token: 'tok', project: 'p', fetch }), calls };
}
const bytes = (s: string) => new Response(s, { status: 200 });
const json = (status: number, o: unknown) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const fast = { whenReady: { wait: () => 0 } };

describe('Client.requestBytes', () => {
  it('reads bytes with the client\'s headers, and throws ApiError with the server\'s message and body', async () => {
    const { client, calls } = stub([bytes('hello')]);
    expect(new TextDecoder().decode(await client.requestBytes('GET', '/api/x'))).toBe('hello');
    expect(calls[0].url).toBe('https://a.test/console/api/x');
    expect(calls[0].headers).toMatchObject({ accept: '*/*', authorization: 'Bearer tok', 'x-agentkubeapp-project': 'p' });
    const bad = stub([json(403, { error: 'no', message: 'not allowed' })]);
    const e = await bad.client.requestBytes('GET', '/api/x').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect([e.status, e.message, e.body]).toEqual([403, 'not allowed', { error: 'no', message: 'not allowed' }]);
  });
});

describe('getFile / getBytes / conversationZip', () => {
  it('getFile and conversationZip read the named routes; getBytes goes through requestBytes', async () => {
    const { client, calls } = stub([bytes('a')]);
    await getFile(client, 's 1', 'a/b.txt');
    await conversationZip(client, 's 1');
    await getBytes(client, '/api/view/x');
    expect(calls.map((c) => c.url)).toEqual([
      'https://a.test/console/api/sessions/s%201/files/a%2Fb.txt',
      'https://a.test/console/api/sessions/s%201/files.zip',
      'https://a.test/console/api/view/x',
    ]);
  });

  it('without whenReady a read gives up on the first error, as before', async () => {
    const { client, calls } = stub([json(404, { error: 'not found' }), bytes('late')]);
    await expect(getFile(client, 's', 'f')).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(1);
  });

  it('whenReady retries a 404, a 5xx and a network error until the file is there', async () => {
    const { client, calls } = stub([json(404, { error: 'not found' }), json(502, { error: 'bad gateway' }), new TypeError('fetch failed'), bytes('ok')]);
    expect(new TextDecoder().decode(await getFile(client, 's', 'f', fast))).toBe('ok');
    expect(calls).toHaveLength(4);
    const zip = stub([json(503, { error: 'starting' }), bytes('PK')]);
    expect(new TextDecoder().decode(await conversationZip(zip.client, 's', fast))).toBe('PK');
  });

  it('whenReady stops at once on any other answer, and on the gateway being off (503 offline)', async () => {
    for (const a of [json(403, { error: 'no' }), json(401, { error: 'signed out' }), json(400, { error: 'bad' }), json(503, { error: 'offline', offline: true })]) {
      const { client, calls } = stub([a, bytes('never')]);
      await expect(getBytes(client, '/api/x', fast)).rejects.toBeInstanceOf(ApiError);
      expect(calls).toHaveLength(1);
    }
  });

  it('whenReady gives up after the console\'s 8 tries with the last error', async () => {
    const { client, calls } = stub([json(404, { error: 'not found' })]);
    await expect(getFile(client, 's', 'f', fast)).rejects.toMatchObject({ status: 404, message: 'not found' });
    expect(calls).toHaveLength(FILE_READ_TRIES);
    expect(FILE_READ_TRIES).toBe(8);
  });
});

describe('readWhenReady', () => {
  it('waits as the console does: 400 ms doubling to 4 s', async () => {
    expect([0, 1, 2, 3, 4, 7].map(fileReadWait)).toEqual([400, 800, 1600, 3200, 4000, 4000]);
    const waits: number[] = [];
    let n = 0;
    await expect(readWhenReady(async () => { n++; throw new ApiError(404, 'x'); }, { tries: 3, wait: (i) => { waits.push(i); return 0; } })).rejects.toThrow('x');
    expect([n, waits]).toEqual([3, [0, 1]]);
  });
});
