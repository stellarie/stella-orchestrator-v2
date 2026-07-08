import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MemoryEntryFrontmatterSchema } from "@stella/shared";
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

  // ── Memory curation (orchestrator-side: the "promote" half of hybrid memory) ──
  const mem = () => state.primitives().memory;
  const scopeArg = z.enum(["global", "project"]);

  server.registerTool(
    "memory_list",
    { description: "List durable memory entries (both scopes, or one).", inputSchema: { scope: scopeArg.optional() } },
    async ({ scope }) => {
      log("memory_list", scope);
      const text = scope ? await mem().store(scope).compileIndex() : await mem().compileIndex();
      return { content: [{ type: "text" as const, text: text || "(empty)" }] };
    },
  );

  server.registerTool(
    "memory_read",
    { description: "Read a durable memory entry.", inputSchema: { scope: scopeArg, name: z.string() } },
    async ({ scope, name }) => {
      log("memory_read", `${scope}:${name}`);
      return { content: [{ type: "text" as const, text: await mem().store(scope).readEntry(name) }] };
    },
  );

  server.registerTool(
    "memory_candidates",
    { description: "List proposed (not yet promoted) memory candidates for a scope.", inputSchema: { scope: scopeArg } },
    async ({ scope }) => {
      log("memory_candidates", scope);
      const cs = await mem().store(scope).listCandidates();
      const text = cs.map((c) => `${c.id} · ${c.title} · by ${c.proposedBy} (${c.run})`).join("\n") || "(none)";
      return { content: [{ type: "text" as const, text }] };
    },
  );

  server.registerTool(
    "memory_promote",
    {
      description:
        "Promote a proposed candidate into durable memory (curated). Provide the final name + description; type/confidence/body optional (body defaults to the candidate's).",
      inputSchema: {
        scope: scopeArg,
        id: z.string(),
        name: z.string(),
        description: z.string(),
        type: z.string().optional(),
        confidence: z.string().optional(),
        body: z.string().optional(),
      },
    },
    async ({ scope, id, name, description, type, confidence, body }) => {
      log("memory_promote", `${scope}:${id}->${name}`);
      await mem().store(scope).promote(id, { name, description, type, confidence, body });
      return { content: [{ type: "text" as const, text: `promoted ${id} -> ${name} (${scope})` }] };
    },
  );

  server.registerTool(
    "memory_write",
    {
      description: "Write a durable memory entry directly (curated). Frontmatter is schema-validated.",
      inputSchema: {
        scope: scopeArg,
        name: z.string(),
        description: z.string(),
        body: z.string(),
        type: z.string().optional(),
        confidence: z.string().optional(),
      },
    },
    async ({ scope, name, description, body, type, confidence }) => {
      log("memory_write", `${scope}:${name}`);
      const now = new Date().toISOString();
      const fm = MemoryEntryFrontmatterSchema.parse({
        name,
        description,
        scope,
        type,
        confidence,
        source_run: "orchestrator",
        created: now,
        updated: now,
      });
      await mem().store(scope).writeEntry(fm, body);
      return { content: [{ type: "text" as const, text: `wrote ${scope}:${name}` }] };
    },
  );

  server.registerTool(
    "memory_forget",
    { description: "Delete a durable memory entry.", inputSchema: { scope: scopeArg, name: z.string() } },
    async ({ scope, name }) => {
      log("memory_forget", `${scope}:${name}`);
      await mem().store(scope).forget(name);
      return { content: [{ type: "text" as const, text: `forgot ${scope}:${name}` }] };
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
