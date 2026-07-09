import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { readFile, appendFile } from "node:fs/promises";
import type { LLMClient } from "@stella/core";
import {
  Blackboard,
  GateRunner,
  ToolRegistry,
  WorkerRunner,
  MockLLMClient,
  DeepSeekClient,
  Memory,
  MemoryStore,
  WorkerTracer,
  fsTool,
  shellTool,
  gitTool,
  blackboardTool,
  webTool,
  memoryTool,
} from "@stella/core";
import type { WorkerDef } from "@stella/shared";

export interface Primitives {
  root: string;
  blackboard: Blackboard;
  memory: Memory;
  gates: GateRunner;
  registry: ToolRegistry;
  workers: WorkerRunner;
  roster: Record<string, WorkerDef>;
  runWorker(role: string, instruction: string): Promise<string>;
}

export interface BuildPrimitivesOptions {
  vaultDir: string;
  /** Injectable LLM; defaults to DeepSeek (with key) or an offline MOCK (without). */
  llm?: LLMClient;
  /** Injectable gate executor for tests (defaults to running the repo's own scripts). */
  gateRunScript?: (script: string, cwd: string) => Promise<{ ok: boolean; output: string }>;
  /** Optional logger threaded into the worker runner (per-tool-call visibility). */
  log?: (event: string, detail?: string) => void;
  /** Global memory dir (default ~/notes/wiki/stella-memory, or STELLA_MEMORY_DIR). */
  memoryGlobalDir?: string;
  /** Directory that holds per-agent traces under an `agents/` subdir. */
  traceDir?: string;
}

function makeDefaultLLM(): LLMClient {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return new MockLLMClient([]);
  return new DeepSeekClient({ apiKey: key, model: process.env.DEEPSEEK_MODEL });
}

function defaultRoster(): Record<string, WorkerDef> {
  const model = {
    name: process.env.DEEPSEEK_MODEL ?? "deepseek-v4-pro",
    thinking: true,
    reasoningEffort: "max" as const,
    maxOutputTokens: 216000,
  };
  const mk = (role: WorkerDef["role"], initialPrompt: string, tools: string[]): WorkerDef => ({
    role,
    initialPrompt,
    skills: [],
    tools,
    model,
  });
  return {
    researcher: mk("researcher", "Research the task; gather repo and web context.", ["fs", "web", "blackboard", "memory"]),
    proposer: mk("proposer", "Propose a design approach for the design council.", ["blackboard", "memory"]),
    "red-teamer": mk("red-teamer", "Attack the proposed design; surface disagreements.", ["blackboard", "memory"]),
    coder: mk(
      "coder",
      "Implement only the files named in your instruction. Write source only — do not run package installers or modify package.json; dependency setup and gates are handled for you.",
      ["fs", "shell", "blackboard", "memory"],
    ),
    "test-writer": mk("test-writer", "Write tests per the test strategy.", ["fs", "shell", "blackboard", "memory"]),
    documenter: mk("documenter", "Document the delivered work.", ["fs", "blackboard", "memory"]),
    reviewer: mk(
      "reviewer",
      "Audit the delivered code against the design contracts and plan. Read the design artifacts and source files (read-only), then write findings as JSON to the blackboard file review-findings.json. Do not modify source.",
      ["fs", "blackboard"],
    ),
  };
}

/** Best-effort: keep project memory local by default. Never breaks a run. */
async function ensureStellaGitignored(root: string): Promise<void> {
  const gi = join(root, ".gitignore");
  try {
    let cur = "";
    try {
      cur = await readFile(gi, "utf8");
    } catch {
      // no .gitignore yet
    }
    if (/^\.stella\/?$/m.test(cur)) return;
    await appendFile(gi, (cur && !cur.endsWith("\n") ? "\n" : "") + ".stella/\n");
  } catch {
    // best-effort — never break a run over a gitignore edit
  }
}

/** Wires the reasoning-free core primitives (tools, blackboard, memory, gates, workers) for a target repo. */
export function buildPrimitives(root: string, opts: BuildPrimitivesOptions): Primitives {
  const llm = opts.llm ?? makeDefaultLLM();
  const blackboard = new Blackboard(root);
  const globalDir =
    opts.memoryGlobalDir ?? process.env.STELLA_MEMORY_DIR ?? join(homedir(), "notes", "wiki", "stella-memory");
  const memory = new Memory(new MemoryStore(globalDir, "global"), new MemoryStore(join(root, ".stella", "memory"), "project"));
  const traceBase =
    opts.traceDir ??
    process.env.STELLA_TRACE_DIR ??
    (process.env.ORCH_LOG_FILE ? dirname(process.env.ORCH_LOG_FILE) : join(root, ".logs"));
  const registry = new ToolRegistry()
    .register(fsTool)
    .register(shellTool)
    .register(gitTool)
    .register(blackboardTool)
    .register(webTool)
    .register(memoryTool);
  const workers = new WorkerRunner({ llm, registry, vaultDir: opts.vaultDir, log: opts.log, enforceContract: true });
  const gates = new GateRunner(root, opts.gateRunScript ? { runScript: opts.gateRunScript } : {});
  const roster = defaultRoster();

  const runWorker = async (role: string, instruction: string): Promise<string> => {
    const def = roster[role];
    if (!def) return `unknown role: ${role}`;
    const runId = `${role}-${Date.now().toString(36)}`;
    const tracer = new WorkerTracer(join(traceBase, "agents", `${runId}.jsonl`));
    await ensureStellaGitignored(root);
    const res = await workers.run(def, instruction, { root, blackboard, memory, role, runId }, { tracer });
    const toolStr = Object.entries(res.toolCounts).map(([k, v]) => `${k}×${v}`).join(" ") || "none";
    const invalid = res.valid ? "" : ` · ⛔ INVALID(contract): ${res.validationErrors[0] ?? "non-conformant"}`;
    const footer = `\n\n--- ${role} · ${res.iterations} iters · ${res.toolCalls.length} tools (${toolStr})${res.escalated ? " · ESCALATED" : ""}${invalid} · trace: ${res.tracePath ?? "n/a"}`;
    return res.output + footer;
  };

  return { root, blackboard, memory, gates, registry, workers, roster, runWorker };
}
