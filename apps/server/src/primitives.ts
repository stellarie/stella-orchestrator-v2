import type { LLMClient } from "@stella/core";
import {
  Blackboard,
  GateRunner,
  ToolRegistry,
  WorkerRunner,
  MockLLMClient,
  DeepSeekClient,
  fsTool,
  shellTool,
  gitTool,
  blackboardTool,
  webTool,
} from "@stella/core";
import type { WorkerDef } from "@stella/shared";

export interface Primitives {
  root: string;
  blackboard: Blackboard;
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
    researcher: mk("researcher", "Research the task; gather repo and web context.", ["fs", "web", "blackboard"]),
    proposer: mk("proposer", "Propose a design approach for the design council.", ["blackboard"]),
    "red-teamer": mk("red-teamer", "Attack the proposed design; surface disagreements.", ["blackboard"]),
    coder: mk(
      "coder",
      "Implement only the files named in your instruction. Write source only — do not run package installers or modify package.json; dependency setup and gates are handled for you.",
      ["fs", "shell", "blackboard"],
    ),
    "test-writer": mk("test-writer", "Write tests per the test strategy.", ["fs", "shell", "blackboard"]),
    documenter: mk("documenter", "Document the delivered work.", ["fs", "blackboard"]),
  };
}

/** Wires the reasoning-free core primitives (tools, blackboard, gates, workers) for a target repo. */
export function buildPrimitives(root: string, opts: BuildPrimitivesOptions): Primitives {
  const llm = opts.llm ?? makeDefaultLLM();
  const blackboard = new Blackboard(root);
  const registry = new ToolRegistry()
    .register(fsTool)
    .register(shellTool)
    .register(gitTool)
    .register(blackboardTool)
    .register(webTool);
  const workers = new WorkerRunner({ llm, registry, vaultDir: opts.vaultDir, log: opts.log });
  const gates = new GateRunner(root, opts.gateRunScript ? { runScript: opts.gateRunScript } : {});
  const roster = defaultRoster();

  const runWorker = async (role: string, instruction: string): Promise<string> => {
    const def = roster[role];
    if (!def) return `unknown role: ${role}`;
    const res = await workers.run(def, instruction, { root, blackboard });
    return res.output;
  };

  return { root, blackboard, gates, registry, workers, roster, runWorker };
}
