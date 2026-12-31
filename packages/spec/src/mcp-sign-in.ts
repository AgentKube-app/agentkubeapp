// Signing in to an MCP server's company: what every surface says and reads the same way. The sign-in itself is made and kept
// on the organization's own gateway; none of this ever holds a token.

/** Our public addresses: where a company sends the browser back to, the page before and after, and our published client file
 *  (an OAuth Client ID Metadata Document: its own address is the client's id). */
export const MCP_SIGN_IN_PAGE = '/mcp/sign-in';
export const MCP_SIGN_IN_RETURN = '/mcp/sign-in/return';
export const MCP_CLIENT_FILE = '/mcp/client.json';

export type McpSignInState = 'needed' | 'signed-in' | 'ended';
/** GET /api/actions' `signIn` of one server: only on a server that offers a sign-in. */
export interface McpSignInView {
  state: McpSignInState;
  /** The state's word ("Sign-in needed") and the line under it. */
  label: string; text: string;
  /** The company's name. */
  company: string;
  /** Whether the caller may sign in (or out, when signed in), with the control's words, or why not. */
  can: { allowed: boolean; title: string };
  /** Signed in: who, and the day (2026-12-30). */
  by?: string; at?: string;
  /** The gateway that keeps the sign-in, or will keep it. */
  gateway?: string;
  /** The caller started a sign-in that is not finished yet. */
  open?: true;
}
/** The header a key goes in, when the server doesn't say. */
export const MCP_KEY_HEADER = 'Authorization: Bearer';
/** GET /api/actions' `keyNeeded` of one server: only on one that refuses without a key and offers no sign-in, or whose key has
 *  no value on the gateway yet. */
export interface McpKeyView {
  /** "Key needed", and the sentence. */
  label: string; text: string;
  /** The key's name: `${name}` in .mcp.json, its value on the gateway. */
  name: string;
  /** Its header is already in .mcp.json: only the value is missing. */
  inFile?: true;
  /** The header, when the server says it; else a person does (MCP_KEY_HEADER unless they change it). */
  header?: string;
  /** Whether the caller may add it, with the control's words, or why not. */
  can: { allowed: boolean; title: string };
}
/** On a tool run that failed because nobody is signed in: the server's name in .mcp.json, the company and the tool. */
export interface McpSignInNeed { server: string; company: string; tool: string }
export const mcpSignInNeed = (v: unknown): McpSignInNeed | undefined => {
  const x = v as Partial<McpSignInNeed> | null | undefined;
  return x && typeof x === 'object' && typeof x.server === 'string' && typeof x.company === 'string' && typeof x.tool === 'string' ? { server: x.server, company: x.company, tool: x.tool } : undefined;
};
/** Our page before the company's own, for a link in an AI app's answer. */
export const mcpSignInLink = (publicUrl: string, server: string): string => `${publicUrl.replace(/\/+$/, '')}${MCP_SIGN_IN_PAGE}?server=${encodeURIComponent(server)}`;
