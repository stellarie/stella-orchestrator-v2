import { describe, it, expect } from "vitest";
import { makeWebTool } from "./web-tool.js";

const root = process.cwd();

describe("web tool", () => {
  it("fetches a URL via the injected fetch", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      text: async () => "<html>hi</html>",
    })) as unknown as typeof fetch;
    const tool = makeWebTool({ fetchImpl });
    const r = await tool.execute({ op: "fetch", url: "https://example.com" }, { root });
    expect(r.ok).toBe(true);
    expect(r.output).toContain("hi");
  });

  it("falls back gracefully when no search backend is configured", async () => {
    const r = await makeWebTool().execute({ op: "search", query: "deepseek v4" }, { root });
    expect(r.ok).toBe(true);
    expect(r.output).toMatch(/search unavailable/i);
  });

  it("uses an injected search backend when provided", async () => {
    const tool = makeWebTool({ searchImpl: async (q) => `results for ${q}` });
    const r = await tool.execute({ op: "search", query: "x" }, { root });
    expect(r.output).toBe("results for x");
  });
});
