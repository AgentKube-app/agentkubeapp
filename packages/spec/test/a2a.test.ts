// A2A (Agent2Agent 1.0): the shared wire helpers, the a2a frontmatter flag, and the words the endpoint, the tool and the CLI say.
import { describe, expect, it } from "vitest";
import {
  A2A_ERRORS, A2A_METHODS, A2A_PROTOCOL_VERSION, A2A_TERMINAL_STATES, A2A_UNSUPPORTED_METHODS, WORD_SECTIONS,
  a2aCardUrl, a2aEndpointUrl, a2aStateOf, a2aTextOf, a2aVersionSpoken, parseA2aFlag, relayedAuditSurface, words,
} from "../src/index.js";

describe("A2A wire helpers", () => {
  it("1.0 method names and error codes as the specification lists them", () => {
    expect(A2A_PROTOCOL_VERSION).toBe("1.0");
    expect(A2A_METHODS).toMatchObject({ send: "SendMessage", stream: "SendStreamingMessage", get: "GetTask", cancel: "CancelTask" });
    expect(A2A_UNSUPPORTED_METHODS).toContain("ListTasks");
    expect(A2A_ERRORS).toMatchObject({ taskNotFound: -32001, taskNotCancelable: -32002, unsupportedOperation: -32004, contentTypeNotSupported: -32005, versionNotSupported: -32009 });
    expect([...A2A_TERMINAL_STATES].sort()).toEqual(["TASK_STATE_CANCELED", "TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_REJECTED"]);
  });
  it("the version header: none or 1.x is spoken; 0.3 and 2.0 are not", () => {
    for (const v of [undefined, null, "", "1.0", "1.2"]) expect(a2aVersionSpoken(v), String(v)).toBe(true);
    for (const v of ["0.3", "2.0", "x"]) expect(a2aVersionSpoken(v), v).toBe(false);
  });
  it("a 0.3 state name reads as 1.0's; text parts join; the card and endpoint addresses", () => {
    expect(a2aStateOf("input-required")).toBe("TASK_STATE_INPUT_REQUIRED");
    expect(a2aStateOf("TASK_STATE_COMPLETED")).toBe("TASK_STATE_COMPLETED");
    expect(a2aTextOf([{ text: "a" }, { data: { x: 1 } }, { text: "b" }])).toContain("a");
    expect(a2aCardUrl("https://agentkube.app/console/", "my agent")).toBe("https://agentkube.app/console/api/agents/my%20agent/agent-card.json");
    expect(a2aEndpointUrl("http://localhost:4000", "quotes")).toBe("http://localhost:4000/api/agents/quotes/a2a");
  });
  it("the frontmatter flag: true or false (and on/off, yes/no); anything else is a warning", () => {
    expect(parseA2aFlag(true)).toEqual({ value: true });
    expect(parseA2aFlag("off")).toEqual({ value: false });
    expect(parseA2aFlag(3).warning).toContain("a2a");
  });
  it("the audit surface a2a is relayed; its words exist for every surface", () => {
    expect(relayedAuditSurface("a2a")).toBe("a2a");
    expect(words("audit.surface.a2a", "console")).toBe("A2A");
    expect(words("a2a.off", "sdk", { agent: "quotes" })).toContain("aka agent quotes a2a on");
    expect(Object.keys(WORD_SECTIONS)).toContain("a2a");
  });
});
