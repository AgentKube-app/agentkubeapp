// addGateway(): the console's Add a gateway and `aka gateway add` (POST /api/connector/pairing), with the port; gatewayPairing()
// stays the same function; the docker commands for the gateway's machine come from spec.
import { describe, expect, it } from 'vitest';
import { AgentKubeApp, addGateway, gatewayDockerCommands, gatewayDockerText, gatewayPairing } from '../src/index.js';

function server(answer: unknown) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ method: init.method ?? 'GET', path: new URL(url).pathname, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, api: new AgentKubeApp({ base: 'http://localhost:1', fetch }) };
}

describe('addGateway()', () => {
  it('asks the pairing route for a code and the command, with the port', async () => {
    const { calls, api } = server({ code: 'acme.C1', expiresAt: '2099-01-01T00:00:00Z', docker: 'docker run … acme.C1' });
    const r = await addGateway(api, { image: 'standard', sandbox: true, port: 18003 });
    expect(r.code).toBe('acme.C1');
    expect(calls).toEqual([{ method: 'POST', path: '/api/connector/pairing', body: { image: 'standard', sandbox: true, port: 18003 } }]);
  });

  it('gatewayPairing() is the same function (its 0.2.0 name), and an image alone still works', async () => {
    expect(gatewayPairing).toBe(addGateway);
    const { calls, api } = server({ code: 'acme.C2', expiresAt: '2099-01-01T00:00:00Z' });
    await gatewayPairing(api, 'dev');
    expect(calls[0]).toEqual({ method: 'POST', path: '/api/connector/pairing', body: { image: 'dev' } });
  });

  it('refuses a port outside 1024–65535 before any request, with the shared words', async () => {
    const { calls, api } = server({});
    await expect(addGateway(api, { image: 'dev', port: 80 })).rejects.toThrow('The port is a whole number from 1024 to 65535.');
    expect(calls).toEqual([]);
  });

  it('TP11: sends the target; a bad target or a port with a cloud target throws before any request, with the server\'s words', async () => {
    const { calls, api } = server({ code: 'acme.C3', expiresAt: '2099-01-01T00:00:00Z', target: 'aci', commands: ['az container create …'] });
    const r = await addGateway(api, { image: 'standard', target: 'aci' });
    expect(r.target).toBe('aci');
    expect(r.commands).toEqual(['az container create …']);
    expect(calls).toEqual([{ method: 'POST', path: '/api/connector/pairing', body: { image: 'standard', target: 'aci' } }]);
    await expect(addGateway(api, { image: 'dev', target: 'aws' as never })).rejects.toThrow('Pick where the gateway runs: Docker, Azure Container Instances or Google Cloud Run.');
    await expect(addGateway(api, { image: 'dev', target: 'cloudrun', port: 18003 })).rejects.toThrow('port is for Docker on a machine, not Azure Container Instances or Google Cloud Run.');
    await expect(addGateway(api, { image: 'dev', target: 'cloudrun', sandbox: false })).rejects.toThrow('sandbox is for Docker on a machine, not Azure Container Instances or Google Cloud Run.');
    expect(calls).toHaveLength(1);
  });

  it('TP11: an older server\'s Docker answer to a cloud target is refused (the CLI\'s words), never handed back as the cloud\'s', async () => {
    const { calls, api } = server({ code: 'acme.C4', expiresAt: '2099-01-01T00:00:00Z', docker: 'docker run … acme.C4' });
    await expect(addGateway(api, { image: 'standard', target: 'cloudrun' })).rejects.toThrow('This server doesn’t build the commands for Google Cloud Run yet.');
    expect(calls).toHaveLength(1);
    // Docker (no target) is unchanged
    expect((await addGateway(api, { image: 'standard' })).docker).toBe('docker run … acme.C4');
  });

  it('exports the docker commands for the gateway\'s machine', () => {
    expect(gatewayDockerCommands('start', { name: 'gw2' }).commands).toEqual(['docker start gw2']);
    expect(gatewayDockerText('logs')).toContain('docker logs --tail 100 agentkubeapp-gateway');
  });
});
