// Managing a gateway from where Docker isn't: the exact `docker` commands to run on the gateway's machine for logs, start,
// stop, update and switch. Built once here, so the CLI's message, the console's gateway card and the SDK show the same text.
import { APP_PREVIEW_PORT, gatewayPortOf } from './app-preview.js';
import { GATEWAY_CONTAINER, GATEWAY_IMAGE, GATEWAY_VOLUME } from './gateway-names.js';
import { words } from './words.js';

/** What one gateway holds on its machine: its container, its /data volume (its identity is in it) and its app preview port. */
export interface GatewayContainer { name: string; volume: string; port: number }
/** What whoever starts the container (the installer) sets in it, so the gateway can say at pairing what it really runs as. */
export const GATEWAY_CONTAINER_ENV = { name: 'AGENTKUBEAPP_CONTAINER', volume: 'AGENTKUBEAPP_VOLUME', port: 'AGENTKUBEAPP_HOST_PORT' } as const;
/** Docker's own rule for a container or volume name (128 characters at most): nothing a shell would read as more than a word. */
const DOCKER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
/** A container as a gateway reported it, or undefined when any part of it is not valid: these values are printed inside
 *  commands people paste into a shell, so nothing but a Docker name and a port in the range gets through. */
export function gatewayContainerOf(v: unknown): GatewayContainer | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { name, volume, port } = v as Record<string, unknown>;
  if (typeof name !== 'string' || !DOCKER_NAME.test(name) || typeof volume !== 'string' || !DOCKER_NAME.test(volume)) return undefined;
  return typeof port === 'number' && typeof gatewayPortOf(port) === 'number' ? { name, volume, port } : undefined;
}
/** TP39: the names and port of the next Docker or Podman gateway. `active`: the organization's gateways that run by Docker
 *  (undefined: paired before this was recorded; each is taken to hold the next default name). None: today's names. Else a free
 *  name for both the container and the volume (agentkubeapp-gateway-2, -3…) and a free port (8801, 8802…). `past`: what
 *  disconnected gateways held, whose containers may still be on the machine. */
export function freeGatewayContainer(active: ReadonlyArray<GatewayContainer | undefined>, past: readonly GatewayContainer[] = []): GatewayContainer {
  if (!active.length) return { name: GATEWAY_CONTAINER, volume: GATEWAY_VOLUME, port: APP_PREVIEW_PORT };
  const held = [...active.filter((c) => c !== undefined), ...past];
  const names = new Set(held.flatMap((c) => [c.name, c.volume])); const ports = new Set(held.map((c) => c.port));
  const next = () => {
    let n = 1; let port: number = APP_PREVIEW_PORT;
    const name = () => (n === 1 ? GATEWAY_CONTAINER : `${GATEWAY_CONTAINER}-${n}`);
    while (names.has(name())) n++;
    while (ports.has(port)) port++;
    return { name: name(), volume: name(), port };
  };
  for (const c of active) if (!c) { const d = next(); names.add(d.name); ports.add(d.port); }
  return next();
}

/** What can be done to a running gateway with Docker on its own machine. */
export type GatewayManageAction = 'logs' | 'start' | 'stop' | 'update' | 'switch';
export const GATEWAY_MANAGE_ACTIONS: readonly GatewayManageAction[] = ['logs', 'start', 'stop', 'update', 'switch'];

export interface GatewayDockerParams {
  /** The container (default: the console's name). */
  name?: string;
  /** The /data volume (default: the console's name); named in the note when the start command isn't known. */
  volume?: string;
  /** The image to pull (update, switch). Default: the standard image. */
  ref?: string;
  /** `docker` argv that starts the gateway again without the pairing code (update, switch). Unknown: the note says so. */
  run?: string[];
  /** Saving the image's seccomp profile before the start, when sealed: `docker` argv and the file it is saved to. */
  prepare?: { args: string[]; file: string };
  /** logs: the lines to show (default 100) and whether to follow. */
  tail?: string;
  follow?: boolean;
}

/** A word safe in a shell as written, else single-quoted. */
export function shellWord(x: string): string {
  return /^[A-Za-z0-9_./:=@%+,-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`;
}
/** `docker` argv as one line a person pastes. */
export const dockerLine = (args: readonly string[]) => `docker ${args.map(shellWord).join(' ')}`;

/** The commands for one action, in order, and a note when the start command isn't known (update, switch). */
export function gatewayDockerCommands(action: GatewayManageAction, p: GatewayDockerParams = {}): { commands: string[]; note?: string } {
  const name = p.name ?? GATEWAY_CONTAINER;
  const volume = p.volume ?? GATEWAY_VOLUME;
  switch (action) {
    case 'logs': return { commands: [dockerLine(['logs', '--tail', p.tail ?? '100', ...(p.follow ? ['--follow'] : []), name])] };
    case 'start': return { commands: [dockerLine(['start', name])] };
    case 'stop': return { commands: [dockerLine(['stop', name])] };
    default: {
      // update and switch: the image pulled, its profile saved (sealed), the old container gone, the same name and volume
      // started again, so it reconnects as itself with no new pairing
      const commands = [
        dockerLine(['pull', p.ref ?? `${GATEWAY_IMAGE}:latest`]),
        ...(p.prepare ? [`${dockerLine(p.prepare.args)} > ${shellWord(p.prepare.file)}`] : []),
        dockerLine(['rm', '-f', name]),
        ...(p.run ? [dockerLine(p.run)] : []),
      ];
      return p.run ? { commands } : { commands, note: words('gateway.runAgainNote', 'cli', { volume }) };
    }
  }
}

/** The whole message: the line, the commands, and the note when there is one. */
export function gatewayDockerText(action: GatewayManageAction, p: GatewayDockerParams = {}): string {
  const { commands, note } = gatewayDockerCommands(action, p);
  return [words('gateway.noDockerHere', 'cli'), ...commands.map((c) => `  ${c}`), ...(note ? [note] : [])].join('\n');
}
