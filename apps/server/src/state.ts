import type { LLMClient } from "@stella/core";
import { buildPrimitives, type Primitives } from "./primitives.js";
import type { Logger } from "./log.js";

/** Holds the orchestrator's current target repo; `setRepo` re-wires the primitives at runtime. */
export interface OrchestratorState {
  readonly root: string;
  primitives(): Primitives;
  setRepo(path: string): void;
}

export function createOrchestratorState(
  initialRoot: string,
  vaultDir: string,
  opts: { llm?: LLMClient; log?: Logger } = {},
): OrchestratorState {
  let root = initialRoot;
  let prim = buildPrimitives(root, { vaultDir, llm: opts.llm, log: opts.log });
  return {
    get root() {
      return root;
    },
    primitives() {
      return prim;
    },
    setRepo(path: string) {
      root = path;
      prim = buildPrimitives(path, { vaultDir, llm: opts.llm, log: opts.log });
    },
  };
}
