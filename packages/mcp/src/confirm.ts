// The confirm question before a change: MCP elicitation (elicitation/create, form mode, an empty schema so the person
// only accepts or declines). Only when the connected client declared the elicitation capability; otherwise none is
// asked here (the AI app's own box asks, from the tool's hint).
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { RequestId } from '@modelcontextprotocol/sdk/types.js';

/** Asks the person one question; their answer. */
export type Ask = (message: string) => Promise<'accept' | 'decline' | 'cancel'>;

/** The ask for one tool call, or undefined when the client cannot be asked (no elicitation capability). `requestId` is
 *  the tool call's, so the question travels with that call. */
export function confirmer(server: Server, requestId?: RequestId): Ask | undefined {
  if (!server.getClientCapabilities()?.elicitation?.form) return undefined;
  return async (message) => {
    const r = await server.elicitInput({ mode: 'form', message, requestedSchema: { type: 'object', properties: {} } }, requestId !== undefined ? { relatedRequestId: requestId } : undefined);
    return r.action;
  };
}
