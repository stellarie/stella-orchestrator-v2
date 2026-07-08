import { describe, it, expect } from "vitest";
import { DeepSeekClient } from "./deepseek.js";

interface Captured {
  body?: Record<string, unknown>;
}

function okFetch(captured: Captured): typeof fetch {
  return (async (_url: string, init: { body: string }) => {
    captured.body = JSON.parse(init.body) as Record<string, unknown>;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "hi",
              reasoning_content: "because",
              tool_calls: [{ id: "t1", function: { name: "fs", arguments: '{"op":"read","path":"a"}' } }],
            },
          },
        ],
      }),
      text: async () => "",
    };
  }) as unknown as typeof fetch;
}

describe("DeepSeekClient", () => {
  it("sends an OpenAI-shaped request and maps the response", async () => {
    const captured: Captured = {};
    const client = new DeepSeekClient({ apiKey: "k", model: "deepseek-v4-pro", fetchImpl: okFetch(captured) });
    const res = await client.chat({
      system: "sys",
      messages: [{ role: "user", content: "hello" }],
      tools: [{ name: "fs", description: "fs tool", parameters: { type: "object" } }],
    });

    const body = captured.body as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      tools: Array<{ function: { name: string } }>;
      thinking: { type: string };
      reasoning_effort: string;
    };
    expect(body.model).toBe("deepseek-v4-pro");
    expect(body.messages[0]).toEqual({ role: "system", content: "sys" });
    expect(body.tools[0]?.function.name).toBe("fs");
    // regression: `thinking` must be the ThinkingOptions struct, not a boolean (DeepSeek API 400)
    expect(body.thinking).toEqual({ type: "enabled" });
    expect(body.reasoning_effort).toBe("high");

    expect(res.content).toBe("hi");
    expect(res.reasoning).toBe("because");
    expect(res.toolCalls[0]).toEqual({ id: "t1", name: "fs", arguments: { op: "read", path: "a" } });
  });

  it("throws on a non-ok response", async () => {
    const badFetch = (async () => ({ ok: false, status: 500, text: async () => "boom" })) as unknown as typeof fetch;
    const client = new DeepSeekClient({ apiKey: "k", fetchImpl: badFetch });
    await expect(client.chat({ messages: [] })).rejects.toThrow(/500/);
  });

  it("maps token usage from the completion", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "hi", reasoning_content: "thought" } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 },
      }),
      text: async () => "",
    })) as unknown as typeof fetch;
    const client = new DeepSeekClient({ apiKey: "k", fetchImpl });
    const res = await client.chat({ messages: [{ role: "user", content: "x" }] });
    expect(res.reasoning).toBe("thought");
    expect(res.usage).toEqual({ prompt: 11, completion: 7 });
  });
});
