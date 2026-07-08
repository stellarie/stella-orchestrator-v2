import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { join } from "node:path";
import { argv, env, cwd } from "node:process";
import { buildPrimitives } from "./primitives.js";
import { loadRootEnv } from "./env.js";

const DEFAULT_VAULT = join(homedir(), "notes", "wiki", "how-claude-thinks");

/**
 * Exposes the reasoning-free primitives as MCP tools so Claude Code (the driver in
 * primary mode) can run the pipeline over them. Stdio transport; connect from an MCP client.
 */
export function createMcpServer(root: string, vaultDir: string): McpServer {
  const prim = buildPrimitives(root, { vaultDir });
  const server = new McpServer({ name: "stella-orchestrator-v2", version: "0.0.0" });

  server.registerTool(
    "run_worker",
    {
      description:
        "Run a DeepSeek worker (researcher|proposer|red-teamer|coder|test-writer|documenter) with an instruction; the how-claude-thinks framework is injected automatically. Returns the worker's output.",
      inputSchema: { role: z.string(), instruction: z.string() },
    },
    async ({ role, instruction }) => ({
      content: [{ type: "text" as const, text: await prim.runWorker(role, instruction) }],
    }),
  );

  server.registerTool(
    "blackboard_write",
    {
      description: "Write an artifact to the shared blackboard (.blackboard/ in the target repo).",
      inputSchema: { path: z.string(), content: z.string() },
    },
    async ({ path, content }) => {
      await prim.blackboard.write(path, content);
      return { content: [{ type: "text" as const, text: `wrote ${path}` }] };
    },
  );

  server.registerTool(
    "blackboard_read",
    { description: "Read a blackboard artifact.", inputSchema: { path: z.string() } },
    async ({ path }) => ({
      content: [{ type: "text" as const, text: await prim.blackboard.read(path) }],
    }),
  );

  server.registerTool(
    "blackboard_list",
    { description: "List blackboard artifacts.", inputSchema: {} },
    async () => ({
      content: [{ type: "text" as const, text: (await prim.blackboard.list()).join("\n") }],
    }),
  );

  server.registerTool(
    "run_gates",
    {
      description:
        "Run the deterministic gates (typecheck/lint/build/test) detected in the target repo, before any subjective review. Returns pass/fail per gate.",
      inputSchema: {},
    },
    async () => {
      const results = await prim.gates.run();
      return {
        content: [
          {
            type: "text" as const,
            text: results.map((r) => `${r.kind}: ${r.passed ? "PASS" : "FAIL"}\n${r.output}`).join("\n\n"),
          },
        ],
      };
    },
  );

  return server;
}

// stdio entrypoint: launched by an MCP client (e.g. Claude Code).
const entry = argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  loadRootEnv();
  const root = env.ORCH_REPO ?? cwd();
  const vaultDir = env.THINKING_VAULT ?? DEFAULT_VAULT;
  const server = createMcpServer(root, vaultDir);
  await server.connect(new StdioServerTransport());
}
