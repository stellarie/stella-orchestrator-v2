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
import { createLogger } from "./log.js";

const DEFAULT_VAULT = join(homedir(), "notes", "wiki", "how-claude-thinks");

/**
 * Exposes the reasoning-free primitives as MCP tools so Claude Code (the driver in
 * primary mode) can run the pipeline over them. Stdio transport; connect from an MCP client.
 * Logs lifecycle + every tool call to STDERR (stdout is reserved for the JSON-RPC protocol).
 */
export function createMcpServer(initialRoot: string, vaultDir: string): McpServer {
  const log = createLogger("mcp");
  const state = createOrchestratorState(initialRoot, vaultDir, { log });
  const server = new McpServer({ name: "stella-orchestrator-v2", version: "0.0.0" });

  server.registerTool(
    "health",
    {
      description: "Check the server is alive and see its current config (target repo, model, live/mock, roles).",
      inputSchema: {},
    },
    async () => {
      log("health");
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                ok: true,
                root: state.root,
                model: env.DEEPSEEK_MODEL ?? "deepseek-v4-pro",
                mode: env.ORCH_MODE ?? "delegated",
                live: Boolean(env.DEEPSEEK_API_KEY),
                roles: Object.keys(state.primitives().roster),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "set_repo",
    {
      description:
        "Point the orchestrator at the target repo (absolute path). In Claude-Code mode, call this FIRST with the user's project directory, so ORCH_REPO need not be set anywhere.",
      inputSchema: { path: z.string() },
    },
    async ({ path }) => {
      log("set_repo", path);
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
    async ({ role, instruction }) => {
      log("run_worker", role);
      return { content: [{ type: "text" as const, text: await state.primitives().runWorker(role, instruction) }] };
    },
  );

  server.registerTool(
    "blackboard_write",
    {
      description: "Write an artifact to the shared blackboard (.blackboard/ in the target repo).",
      inputSchema: { path: z.string(), content: z.string() },
    },
    async ({ path, content }) => {
      log("blackboard_write", path);
      await state.primitives().blackboard.write(path, content);
      return { content: [{ type: "text" as const, text: `wrote ${path}` }] };
    },
  );

  server.registerTool(
    "blackboard_read",
    { description: "Read a blackboard artifact.", inputSchema: { path: z.string() } },
    async ({ path }) => {
      log("blackboard_read", path);
      return { content: [{ type: "text" as const, text: await state.primitives().blackboard.read(path) }] };
    },
  );

  server.registerTool(
    "blackboard_list",
    { description: "List blackboard artifacts.", inputSchema: {} },
    async () => {
      log("blackboard_list");
      return { content: [{ type: "text" as const, text: (await state.primitives().blackboard.list()).join("\n") }] };
    },
  );

  server.registerTool(
    "run_gates",
    {
      description:
        "Run the deterministic gates (typecheck/lint/build/test) detected in the target repo, before any subjective review. Returns pass/fail per gate.",
      inputSchema: {},
    },
    async () => {
      log("run_gates");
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
  const log = createLogger("mcp");
  const root = env.ORCH_REPO ?? cwd();
  const vaultDir = env.THINKING_VAULT ?? DEFAULT_VAULT;
  log("server.start", `target=${root} live=${Boolean(env.DEEPSEEK_API_KEY)}`);
  const server = createMcpServer(root, vaultDir);
  await server.connect(new StdioServerTransport());
  log("server.ready", "listening on stdio");
}
