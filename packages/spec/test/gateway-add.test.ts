// Adding a gateway on another machine: the port chosen there (one rule, one message), and the docker commands for managing a
// gateway from where Docker isn't.
import { describe, expect, it } from 'vitest';
import { GATEWAY_OFFLINE, GATEWAY_PORT_RANGE, gatewayContainerOf, gatewayOfflineText, freeGatewayContainer, appPreviewLocalUrl, appPreviewRunArgs, dockerLine, gatewayDockerCommands, gatewayDockerText, gatewayPortOf, words } from '../src/index.js';

const BAD = 'The port is a whole number from 1024 to 65535.';

describe('the gateway port', () => {
  it('takes a whole number from 1024 to 65535, as a number or as typed', () => {
    expect(GATEWAY_PORT_RANGE).toEqual({ min: 1024, max: 65535 });
    for (const [v, n] of [[1024, 1024], [65535, 65535], [18003, 18003], ['18003', 18003], [' 8801 ', 8801]] as const) expect(gatewayPortOf(v)).toBe(n);
  });

  it('refuses anything else with the same words everywhere', () => {
    for (const v of [80, 1023, 65536, 0, -1, 8800.5, '80', 'abc', '18003x', '', null, undefined, true, {}]) expect(gatewayPortOf(v)).toBe(BAD);
    expect(words('gateway.portBad', 'console', { min: 1024, max: 65535 })).toBe(BAD);
  });

  it('changes only the machine side of -p and the preview address; the gateway keeps 8800 inside', () => {
    expect(appPreviewRunArgs(false, 18003)).toEqual(['-p', '127.0.0.1:18003:8800', '-e', 'AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:18003']);
    expect(appPreviewRunArgs(false)).toEqual(['-p', '127.0.0.1:8800:8800', '-e', 'AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:8800']);
    expect(appPreviewRunArgs(true, 18003)).toEqual([]);
    expect(appPreviewLocalUrl()).toBe('http://localhost:8800');
    expect(() => appPreviewRunArgs(false, 80)).toThrow(BAD);
  });
});

describe('the docker commands for the gateway\'s machine', () => {
  it('logs, start and stop name the container (the console\'s by default)', () => {
    expect(gatewayDockerCommands('logs')).toEqual({ commands: ['docker logs --tail 100 agentkubeapp-gateway'] });
    expect(gatewayDockerCommands('logs', { name: 'gw2', tail: '20', follow: true })).toEqual({ commands: ['docker logs --tail 20 --follow gw2'] });
    expect(gatewayDockerCommands('start', { name: 'gw2' })).toEqual({ commands: ['docker start gw2'] });
    expect(gatewayDockerCommands('stop')).toEqual({ commands: ['docker stop agentkubeapp-gateway'] });
  });

  it('update and switch: pull, the profile when sealed, remove, start again with the known command; else a note', () => {
    const run = ['run', '-d', '--name', 'gw2', '--security-opt', 'seccomp=/s/seccomp.json', '-v', 'gw2-data:/data', 'agentkubeapp/gateway:dev'];
    expect(gatewayDockerCommands('switch', { name: 'gw2', ref: 'agentkubeapp/gateway:dev', prepare: { args: ['run', '--rm', '--entrypoint', 'cat', 'agentkubeapp/gateway:dev', '/usr/share/agentkubeapp/seccomp.json'], file: '/s/seccomp.json' }, run })).toEqual({
      commands: [
        'docker pull agentkubeapp/gateway:dev',
        'docker run --rm --entrypoint cat agentkubeapp/gateway:dev /usr/share/agentkubeapp/seccomp.json > /s/seccomp.json',
        'docker rm -f gw2',
        'docker run -d --name gw2 --security-opt seccomp=/s/seccomp.json -v gw2-data:/data agentkubeapp/gateway:dev',
      ],
    });
    const u = gatewayDockerCommands('update');
    expect(u.commands).toEqual(['docker pull agentkubeapp/gateway:latest', 'docker rm -f agentkubeapp-gateway']);
    expect(u.note).toBe('Then start it again with the docker run command you used, without AGENTKUBEAPP_PAIR: the agentkubeapp-gateway volume keeps its pairing and data.');
  });

  it('quotes what a shell would split, and the whole text starts with the one line', () => {
    expect(dockerLine(['run', '-e', 'A=b c', "it's"])).toBe(`docker run -e 'A=b c' 'it'\\''s'`);
    expect(gatewayDockerText('stop', { name: 'gw2' })).toBe("Docker isn't installed or isn't running here. Run these on the gateway's machine:\n  docker stop gw2");
  });
});

describe('TP39: the next gateway\'s names and port', () => {
  const one = { name: 'agentkubeapp-gateway', volume: 'agentkubeapp-gateway', port: 8800 };
  const two = { name: 'agentkubeapp-gateway-2', volume: 'agentkubeapp-gateway-2', port: 8801 };
  const three = { name: 'agentkubeapp-gateway-3', volume: 'agentkubeapp-gateway-3', port: 8802 };
  it('the first one keeps today\'s; the next ones get one free name for the container and the volume, and a free port', () => {
    expect(freeGatewayContainer([])).toEqual(one);
    expect(freeGatewayContainer([], [one])).toEqual(one);
    expect(freeGatewayContainer([one])).toEqual(two);
    expect(freeGatewayContainer([one, two])).toEqual(three);
    expect(freeGatewayContainer([two])).toEqual(one);
  });
  it('gateways paired before the names were recorded hold the default ones, in order; a disconnected one\'s are not taken again', () => {
    expect(freeGatewayContainer([undefined])).toEqual(two);
    expect(freeGatewayContainer([undefined, undefined])).toEqual(three);
    expect(freeGatewayContainer([undefined, two])).toEqual(three);
    expect(freeGatewayContainer([one], [two])).toEqual(three);
  });
  it('a name used only as a volume, and a chosen port, are taken too', () => {
    expect(freeGatewayContainer([{ name: 'mine', volume: 'agentkubeapp-gateway', port: 8801 }])).toEqual({ name: 'agentkubeapp-gateway-2', volume: 'agentkubeapp-gateway-2', port: 8800 });
  });
});

describe('the container a gateway says it runs as', () => {
  const two = { name: 'agentkubeapp-gateway-2', volume: 'agentkubeapp-gateway-2', port: 8801 };
  it('a Docker name, a Docker volume name and a port in the range; nothing else of it is kept', () => {
    expect(gatewayContainerOf({ ...two, more: 'x' })).toEqual(two);
    expect(gatewayContainerOf({ name: 'a'.repeat(128), volume: 'V_1.x', port: 65535 })).toEqual({ name: 'a'.repeat(128), volume: 'V_1.x', port: 65535 });
  });
  it('anything a shell would read as more than a word, and any other port, is not a container', () => {
    const words = ['x; rm -rf /', 'a b', 'a\nb', 'gw\n', '\ngw', ' gw', '', '-v', '--rm', '.gw', '$(id)', '`id`', '$HOME', 'a|b', 'a&b', 'a>b', "a'b", 'a"b', 'a\\b', 'a/b', 'a:b', 'é', 'a\0', 'a'.repeat(129), 7, null, undefined, ['gw'], { toString: () => 'gw' }];
    for (const bad of words) { expect(gatewayContainerOf({ ...two, name: bad }), String(bad)).toBeUndefined(); expect(gatewayContainerOf({ ...two, volume: bad }), String(bad)).toBeUndefined(); }
    for (const port of [0, 80, -1, 65536, 1e12, 8800.5, NaN, Infinity, '8801', '8801; id', null, undefined, [8801]]) expect(gatewayContainerOf({ ...two, port }), String(port)).toBeUndefined();
    for (const v of [null, undefined, 'gw', 7, [], {}]) expect(gatewayContainerOf(v)).toBeUndefined();
  });
  it('the offline line names the container it is given, and the default one as before', () => {
    expect(gatewayOfflineText('agentkubeapp-gateway-2')).toContain('(docker start agentkubeapp-gateway-2)');
    expect(GATEWAY_OFFLINE).toBe('Your gateway is offline. Start the AgentKubeApp gateway again (docker start agentkubeapp-gateway), or run this tool on AgentKubeApp.');
  });
});
