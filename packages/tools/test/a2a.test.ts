// A tool of kind a2a: its file (the card, the key as a ${SECRET} reference, a timeout) and the call to a remote A2A agent:
// 1.0 (SendMessage, A2A-Version) and a 0.3 card (message/send, kind parts), an outbound check before every address.
import { describe, expect, it } from "vitest";
import { parseToolFile } from "../src/toolfile.js";
import { runTool } from "../src/run.js";
import { endpointOf } from "../src/a2a.js";

const FILE = "---\nname: partner\ndescription: Asks the partner\nkind: a2a\na2a:\n  card: https://partner.example/card.json\n  key: ${PARTNER_KEY}\n---\n";

describe("kind a2a", () => {
  it("parses with default message/task args; the key must be a secret reference", () => {
    const { tool } = parseToolFile(FILE, "partner");
    expect(tool?.kind).toBe("a2a");
    expect(tool?.args.map((a) => a.name)).toEqual(["message", "task"]);
    const bad = parseToolFile(FILE.replace("${PARTNER_KEY}", "sk_live_1"), "partner");
    expect(bad.tool).toBeNull();
    expect(bad.diagnostics.map((d) => d.message).join()).toContain("never write the key in the file");
  });
  it("the endpoint: a 1.0 JSON-RPC interface first, else a 0.3 card url", () => {
    expect(endpointOf({ supportedInterfaces: [{ url: "https://x/old", protocolBinding: "JSONRPC", protocolVersion: "0.3" }, { url: "https://x/new", protocolBinding: "JSONRPC", protocolVersion: "1.0" }] })).toEqual({ url: "https://x/new", v03: false });
    expect(endpointOf({ url: "https://x/v03", preferredTransport: "JSONRPC" })).toEqual({ url: "https://x/v03", v03: true });
    expect(endpointOf({ supportedInterfaces: [{ url: "https://x/g", protocolBinding: "GRPC", protocolVersion: "1.0" }] })).toBeNull();
  });
  it("a 0.3 remote: message/send with kind parts and role user, no version header; its answer reads as 1.0", async () => {
    const sent: Array<{ url: string; headers: Record<string, string>; body?: { method: string; params: { message: { role: string; parts: Array<{ kind: string }> } } } }> = [];
    const fetchImpl = (async (u: string, i: RequestInit) => {
      sent.push({ url: u, headers: i.headers as Record<string, string>, ...(i.body ? { body: JSON.parse(String(i.body)) } : {}) });
      if (u.endsWith("card.json")) return Response.json({ url: "https://partner.example/rpc", protocolVersion: "0.3.0" });
      return Response.json({ jsonrpc: "2.0", id: 1, result: { kind: "task", id: "t9", contextId: "c9", status: { state: "completed", message: { kind: "message", role: "agent", parts: [{ kind: "text", text: "Done." }] } } } });
    }) as unknown as typeof fetch;
    const checked: string[] = [];
    const r = await runTool(parseToolFile(FILE, "partner").tool!, { message: "hi" }, { env: { PARTNER_KEY: "k" }, cwd: "/tmp", fetchImpl, checkOutbound: async (t) => { checked.push(t); } });
    expect(r).toMatchObject({ ok: true, result: { state: "completed", text: "Done.", task: "t9", context: "c9" } });
    expect(sent[1].body?.method).toBe("message/send");
    expect(sent[1].body?.params.message).toMatchObject({ role: "user", parts: [{ kind: "text" }] });
    expect(sent[1].headers["A2A-Version"]).toBeUndefined();
    expect(sent[1].headers.authorization).toBe("Bearer k");
    expect(checked).toEqual(["https://partner.example/card.json", "https://partner.example/rpc"]);
  });
  it("an address the outbound check refuses is not reached", async () => {
    let reached = false;
    const fetchImpl = (async () => { reached = true; return Response.json({}); }) as unknown as typeof fetch;
    const r = await runTool(parseToolFile(FILE.replace("https://partner.example/card.json", "http://169.254.169.254/card.json"), "partner").tool!, { message: "hi" }, { env: { PARTNER_KEY: "k" }, cwd: "/tmp", fetchImpl, checkOutbound: async () => { throw new Error("blocked address"); } });
    expect(r).toMatchObject({ ok: false });
    expect(reached).toBe(false);
  });
});
