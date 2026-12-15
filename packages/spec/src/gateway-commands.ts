// Managing a gateway from where Docker isn't: the exact `docker` commands to run on the gateway's machine for logs, start,
// stop, update and switch. Built once here, so the CLI's message, the console's gateway card and the SDK show the same text.
import { GATEWAY_CONTAINER, GATEWAY_IMAGE, GATEWAY_VOLUME } from './gateway-names.js';
import { words } from './words.js';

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
