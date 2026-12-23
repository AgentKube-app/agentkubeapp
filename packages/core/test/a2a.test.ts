// A2A from the SDK: the Agent Card, A2A on/off in the agent file (Steps › Save), and calling a remote A2A agent through its
// tool (Settings › Tools › Test); the routes the console and the CLI use, nothing of its own.
import { describe, expect, it } from "vitest";
import { Client, a2aCard, agentA2a, callA2aTool, setAgentA2a } from "../src/index.js";

function server(routes: Record<string, unknown>) {
  const calls: Array<{ call: string; body?: unknown }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const key = `${init.method ?? "GET"} ${u.pathname}`;
    calls.push({ call: key, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const r = routes[key];
    return new Response(JSON.stringify(r ?? { error: "not found" }), { status: r === undefined ? 404 : 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}
const FILE = { frontmatter: { name: "quotes", description: "d" }, steps: [], guardrails: [] };
const STEPS = { agent: "quotes", path: "agents/quotes.md", diagnostics: [], save: { allowed: true, title: "Save" }, file: FILE, steps: [], guardrails: [] };

describe("A2A in the SDK", () => {
  it("setAgentA2a: the file with a2a: true through PUT …/steps; already on: nothing saved", async () => {
    const s = server({ "GET /api/agents/quotes/steps": STEPS, "PUT /api/agents/quotes/steps": { path: "agents/quotes.md", mtime: "t", diagnostics: [] } });
    const c = new Client({ base: "https://x.test", token: "t", fetch: s.fetch });
    expect((await setAgentA2a(c, "quotes", true)).changed).toBe(true);
    expect(s.calls[1]).toEqual({ call: "PUT /api/agents/quotes/steps", body: { file: { ...FILE, frontmatter: { ...FILE.frontmatter, a2a: true } } } });
    const on = server({ "GET /api/agents/quotes/steps": { ...STEPS, file: { ...FILE, frontmatter: { ...FILE.frontmatter, a2a: true } } } });
    const c2 = new Client({ base: "https://x.test", token: "t", fetch: on.fetch });
    expect(await agentA2a(c2, "quotes")).toBe(true);
    expect(await setAgentA2a(c2, "quotes", true)).toEqual({ changed: false });
    expect(on.calls.map((x) => x.call)).toEqual(["GET /api/agents/quotes/steps", "GET /api/agents/quotes/steps"]);
  });
  it("a2aCard reads the card route; callA2aTool is the tool test route with message and task", async () => {
    const s = server({ "GET /api/agents/quotes/agent-card.json": { name: "quotes" }, "POST /api/tools/partner/test": { ok: true, result: { state: "completed", text: "ok", task: "t1" } } });
    const c = new Client({ base: "https://x.test", token: "t", fetch: s.fetch });
    expect(await a2aCard(c, "quotes")).toEqual({ name: "quotes" });
    const r = await callA2aTool(c, "partner", "hi", "t1");
    expect(r.result?.state).toBe("completed");
    expect(s.calls[1].call).toBe("POST /api/tools/partner/test");
    expect(JSON.stringify(s.calls[1].body)).toContain("\"message\":\"hi\"");
    expect(JSON.stringify(s.calls[1].body)).toContain("\"task\":\"t1\"");
  });
});
