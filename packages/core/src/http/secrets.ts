// Saving a key's value to a gateway: the one way the console, `aka gateway secrets set` and the SDK do it. The value is
// locked here, on the person's side, with the gateway's own key from the scan (GET /api/connector/secrets); only the locked
// value is sent (POST on the same address).
import { sealValue, secretNameProblem, secretValueProblem, words, type WordSurface } from '@agentkubeapp/spec';
import { setGatewaySecret } from './routes.js';
import type { Transport } from './transport.js';

/** A gateway a value can go to, from the scan. No `sealKey`: it can't take one now (`offline`, else it needs an update).
 *  `set`: the names it has a value for; `env`: the ones its container's environment sets, which win. */
export interface SecretGateway { id: string; label: string; sealKey?: string; /** Its time at the scan, which the lock holds. */ sealAt?: number; offline?: true; set?: string[]; env?: string[] }
/** The address of a key that an MCP server's header uses: where the server is in .mcp.json now, and where the key may be sent
 *  (`kept`). `confirm`: a person has to confirm `address` before the key is sent there. `several`: its servers are at
 *  different addresses, so it is sent to none. */
export interface SecretAddress { server: string; address: string; kept?: string; confirm?: true; several?: string[] }
/** The one address a value saved now can be sent to; none: the key is no MCP server's, or has several. */
export const secretSentTo = (a: SecretAddress | undefined): string | undefined => a && (a.kept ?? (a.several ? undefined : a.address));
/** What the scan says for saving; absent from older servers and while every gateway is older. */
export interface SecretsSaveInfo { org?: string; gateways?: SecretGateway[]; connector?: { label: string }; keys?: ReadonlyArray<{ name: string; address?: SecretAddress }> }
export interface SecretSaved { ok: true; name: string; source: string; gateway: { id: string; label: string }; message: string;
  /** The container's environment has the same name and wins; `note` says so. */
  shadowed?: true; note?: string; /** The one address the key can be sent to. */ address?: string }
/** A confirmed address: the key is sent there from now on, and nowhere else. */
export interface SecretAddressConfirmed { ok: true; name: string; address: string; message: string }

/** A gateway's name in a choice: its label, with its id when another has the same. */
export const secretGatewayName = (g: SecretGateway, all: readonly SecretGateway[]): string => (all.filter((x) => x.label === g.label).length > 1 ? `${g.label} (${g.id})` : g.label);
/** The gateway a value goes to: the one named (id or label), else the only one. A string: why it can't. */
export function secretGatewayOf(view: SecretsSaveInfo, gateway: string | undefined, surface: WordSurface): SecretGateway | string {
  const all = view.gateways ?? [];
  if (!all.length) return words('gateway.secretNeedsUpdate', surface, { gateway: view.connector?.label ?? 'Your gateway' });
  const named = gateway === undefined ? all : all.filter((g) => g.id === gateway).concat(all.filter((g) => g.id !== gateway && g.label === gateway));
  if (gateway !== undefined && !named.length) return words('gateway.secretNoGateway', surface, { gateway });
  if (named.length > 1 && named[0].id !== gateway) return words('gateway.secretPickGateway', surface, { gateways: all.map((g) => secretGatewayName(g, all)).join(', ') });
  const g = named[0];
  if (g.sealKey && g.sealAt) return g;
  return words(g.offline ? 'gateway.secretGatewayOffline' : 'gateway.secretNeedsUpdate', surface, { gateway: g.label });
}

/** Locks the value for one name on one gateway and saves it there. A problem is thrown before anything is sent; no error
 *  holds the value. */
export async function saveSecretValue(t: Transport, view: SecretsSaveInfo, i: { name: string; value: string; gateway?: string }, surface: WordSurface): Promise<SecretSaved> {
  const bad = secretNameProblem(i.name) ?? secretValueProblem(i.value);
  if (bad) throw new Error(bad);
  const g = secretGatewayOf(view, i.gateway, surface);
  if (typeof g === 'string') throw new Error(g);
  // the address the person sees is part of the lock: the gateway sends the key there and nowhere else
  const address = secretSentTo(view.keys?.find((k) => k.name === i.name)?.address);
  const sealed = await sealValue(i.value, g.sealKey!, { org: view.org ?? '', gateway: g.id, name: i.name, ...(address ? { address } : {}) }, g.sealAt!);
  return setGatewaySecret<SecretSaved>(t, { name: i.name, sealed, gateway: g.id, ...(address ? { address } : {}) });
}

/** A person's yes to a changed address: the one they were shown. The server refuses it when .mcp.json says another by now. */
export const confirmSecretAddress = (t: Transport, i: { name: string; address: string }): Promise<SecretAddressConfirmed> => setGatewaySecret<SecretAddressConfirmed>(t, { name: i.name, address: i.address });
