import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { argv, env, cwd } from "node:process";
import { createOrchestratorState } from "./state.js";
import { loadRootEnv } from "./env.js";

const DEFAULT_VAULT = join(homedir(), "notes", "wiki", "how-claude-thinks");

/**
 * Exposes the reasoning-free primitives as MCP tools so Claude Code (the driver in
 * primary mode) can run the pipeline over them. Stdio transport; connect from an MCP client.
 * Claude should call `set_repo` first so the target need never be set via ORCH_REPO.
 */
export function createMcpServer(initialRoot: string, vaultDir: string): McpServer {
  const state = createOrchestratorState(initialRoot, vaultDir);
  const server = new McpServer({ name: "stella-orchestrator-v2", version: "0.0.0" });

  server.registerTool(
    "set_repo",
    {
      description:
        "Point the orchestrator at the target repo (absolute path). In Claude-Code mode, call this FIRST with the user's project directory, so ORCH_REPO need not be set anywhere.",
      inputSchema: { path: z.string() },
    },
    async ({ path }) => {
      if (!existsSync(path)) {
        return { content: [{ type: "text" as const, text: `path not found: ${path}` }], isError: true };
      }
      state.setRepo(path);
      return { content: [{ type: "text" as const, text: `orchestrator target set to ${path}` }] };
    },
  );

  server.registerTool(
    "run_worker",
    {
      description:
        "Run a DeepSeek worker (researcher|proposer|red-teamer|coder|test-writer|documenter) with an instruction; the how-claude-thinks framework is injected automatically. Returns the worker's output.",
      inputSchema: { role: z.string(), instruction: z.string() },
    },
    async ({ role, instruction }) => ({
      content: [{ type: "text" as const, text: await state.primitives().runWorker(role, instruction) }],
    }),
  );

  server.registerTool(
    "blackboard_write",
    {
      description: "Write an artifact to the shared blackboard (.blackboard/ in the target repo).",
      inputSchema: { path: z.string(), content: z.string() },
    },
    async ({ path, content }) => {
      await state.primitives().blackboard.write(path, content);
      return { content: [{ type: "text" as const, text: `wrote ${path}` }] };
    },
  );

  server.registerTool(
    "blackboard_read",
    { description: "Read a blackboard artifact.", inputSchema: { path: z.string() } },
    async ({ path }) => ({
      content: [{ type: "text" as const, text: await state.primitives().blackboard.read(path) }],
    }),
  );

  server.registerTool(
    "blackboard_list",
    { description: "List blackboard artifacts.", inputSchema: {} },
    async () => ({
      content: [{ type: "text" as const, text: (await state.primitives().blackboard.list()).join("\n") }],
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
      const results = await state.primitives().gates.run();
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
