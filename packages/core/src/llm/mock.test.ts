import { describe, it, expect } from "vitest";
import { MockLLMClient } from "./mock.js";
import type { LLMResponse } from "./types.js";

const r = (content: string, toolCalls: LLMResponse["toolCalls"] = []): LLMResponse => ({
  content,
  toolCalls,
});

describe("MockLLMClient", () => {
  it("returns scripted responses in order", async () => {
    const c = new MockLLMClient([r("first"), r("second")]);
    expect((await c.chat({ messages: [] })).content).toBe("first");
    expect((await c.chat({ messages: [] })).content).toBe("second");
  });

  it("returns a terminal empty response when exhausted", async () => {
    const c = new MockLLMClient([]);
    const res = await c.chat({ messages: [] });
    expect(res.content).toBe("");
    expect(res.toolCalls).toEqual([]);
  });

  it("records each request", async () => {
    const c = new MockLLMClient([r("x")]);
    await c.chat({ system: "sys", messages: [{ role: "user", content: "hi" }] });
    expect(c.calls).toHaveLength(1);
    expect(c.calls[0]?.system).toBe("sys");
  });
});
