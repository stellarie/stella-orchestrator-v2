import type { ToolResult } from "@stella/shared";
import type { Tool, ToolContext } from "./types.js";

type FetchImpl = typeof fetch;
export type SearchImpl = (query: string) => Promise<string>;

export interface WebToolOptions {
  fetchImpl?: FetchImpl;
  searchImpl?: SearchImpl;
}

/** Build a web tool. Inject `fetchImpl`/`searchImpl` for tests; without a search backend it falls back to model knowledge. */
export function makeWebTool(opts: WebToolOptions = {}): Tool {
  const fetchImpl = opts.fetchImpl ?? fetch;

  async function execute(args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const op = String(args.op ?? "");
    try {
      switch (op) {
        case "fetch": {
          const url = String(args.url ?? "");
          if (!url) return { ok: false, output: "", error: "no url provided" };
          const res = await fetchImpl(url);
          const text = (await res.text()).slice(0, 20000);
          if (res.ok) return { ok: true, output: text };
          return { ok: false, output: text, error: `HTTP ${res.status}` };
        }
        case "search": {
          const query = String(args.query ?? "");
          if (!opts.searchImpl) {
            return {
              ok: true,
              output: `[search unavailable] No search backend configured; answer "${query}" from model knowledge, then verify with a fetch.`,
            };
          }
          return { ok: true, output: await opts.searchImpl(query) };
        }
        default:
          return { ok: false, output: "", error: `unknown web op: ${op}` };
      }
    } catch (e) {
      return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
    }
  }

  return {
    name: "web",
    description: "Fetch a URL or search the web; falls back to model knowledge when no search backend is configured.",
    parameters: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["fetch", "search"] },
        url: { type: "string" },
        query: { type: "string" },
      },
      required: ["op"],
    },
    execute,
  };
}

/** Default web tool: global fetch, no search backend (fallback mode). */
export const webTool: Tool = makeWebTool();
