import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { env, argv, cwd, stdout, exit } from "node:process";
import type { LLMClient } from "@stella/core";
import { DeepSeekClient, DeepSeekOrchestrator, MockLLMClient, runPipeline } from "@stella/core";
import { ModeSchema, type Mode } from "@stella/shared";
import { buildPrimitives } from "./primitives.js";
import { loadRootEnv } from "./env.js";
import { createLogger } from "./log.js";

const DEFAULT_VAULT = join(homedir(), "notes", "wiki", "how-claude-thinks");

export interface MainOptions {
  root: string;
  instruction: string;
  mode: Mode;
  vaultDir?: string;
  llm?: LLMClient;
  maxReviewCycles?: number;
  gateRunScript?: (script: string, cwd: string) => Promise<{ ok: boolean; output: string }>;
  log?: (event: string, detail?: string) => void;
}

export interface MainResult {
  verdict: string;
  escalated: boolean;
  stages: string[];
}

/** Autonomous mode: a deepseek-v4-pro orchestrator drives the pipeline with no Claude Code attached. */
export async function main(opts: MainOptions): Promise<MainResult> {
  const vaultDir = opts.vaultDir ?? DEFAULT_VAULT;
  const llm =
    opts.llm ??
    (env.DEEPSEEK_API_KEY
      ? new DeepSeekClient({ apiKey: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL })
      : new MockLLMClient([]));
  const prim = buildPrimitives(opts.root, { vaultDir, llm, gateRunScript: opts.gateRunScript, log: opts.log });
  const orchestrator = new DeepSeekOrchestrator(llm);
  const result = await runPipeline(
    {
      orchestrator,
      workers: prim.workers,
      gates: prim.gates,
      roster: prim.roster,
      blackboard: prim.blackboard,
      maxReviewCycles: opts.maxReviewCycles,
      log: opts.log,
    },
    { root: opts.root, instruction: opts.instruction, mode: opts.mode },
  );
  return { verdict: result.verdict, escalated: result.escalated, stages: result.stages };
}

function toMode(s: string | undefined, fallback: Mode): Mode {
  const r = ModeSchema.safeParse(s);
  return r.success ? r.data : fallback;
}

function parseArgs(args: string[]): { root: string; mode: Mode; instruction: string } {
  let root = env.ORCH_REPO ?? cwd();
  let mode: Mode = toMode(env.ORCH_MODE, "delegated");
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--repo") root = args[++i] ?? root;
    else if (a === "--mode") mode = toMode(args[++i], mode);
    else if (a !== undefined) rest.push(a);
  }
  return { root, mode, instruction: rest.join(" ") };
}

// CLI entrypoint (autonomous deepseek-v4-pro driver)
const entry = argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  loadRootEnv();
  const { root, mode, instruction } = parseArgs(argv.slice(2));
  if (!instruction) {
    stdout.write('usage: orchestrate --repo <path> --mode <auto|delegated|gated> "<task>"\n');
    exit(1);
  }
  const log = createLogger("orchestrate");
  log("start", `repo=${root} mode=${mode} live=${Boolean(env.DEEPSEEK_API_KEY)}`);
  const res = await main({ root, mode, instruction, log });
  log("done", `verdict=${res.verdict}`);
  stdout.write(`\nverdict=${res.verdict} escalated=${res.escalated}\nstages: ${res.stages.join(" -> ")}\n`);
}
