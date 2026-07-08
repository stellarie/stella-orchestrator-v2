# Worker Output Contract + Validation Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enforce a per-role output contract (announce a plan → role-specific output → proof-bearing completion checklist) on every DeepSeek worker, with one corrective retry, marking non-conforming output invalid.

**Architecture:** A pure `validateWorkerOutput` in `@stella/core`, backed by `ROLE_OUTPUT_SECTIONS`/`ROLE_FILE_SECTION` in `@stella/shared`; the contract prose is injected into the worker system prompt via `buildWorkerSystemPrompt`; `WorkerRunner.run` captures the first-turn announcement, validates the terminal output, does one corrective retry, and returns `valid`/`validationErrors`/`corrected`. Injection + validation are gated behind a runner dep `enforceContract` (on for real workers via `primitives`, off in unrelated unit tests).

**Tech Stack:** TypeScript (strict, ESM), pnpm workspace, zod, vitest.

## Global Constraints

- **ESM:** relative imports end in `.js`. `noUncheckedIndexedAccess` is ON — array/regex indexing yields `T | undefined`; guard with `?? ""`, `!`, or a length check.
- **Tests colocated** as `<file>.test.ts`; use the fixtures vault `fileURLToPath(new URL("./fixtures", import.meta.url))` (or `../../../packages/thinking/src/fixtures` from apps/server); `MockLLMClient` for the LLM; `mkdtempSync(join(tmpdir(),"p-"))` + `rmSync(..,{recursive,force})` for fs.
- **Run a test:** `corepack pnpm vitest run <relative/path.test.ts>` (pnpm is NOT on PATH — use `corepack pnpm`).
- **Typecheck:** `corepack pnpm -r typecheck` (covers shared/thinking/core) **plus** `corepack pnpm exec tsc --noEmit -p apps/server/tsconfig.json` (apps/server has no typecheck script).
- **Commit** after each task (conventional commits). Cross-package imports use `@stella/shared`, `@stella/core`, `@stella/thinking`.
- **`valid` semantics:** contract conformance, only meaningful when `enforceContract` is true; when false, `valid` is `true` (vacuous), `validationErrors: []`, `corrected: false`.

---

## File Structure

- `packages/shared/src/output-contract.ts` *(new)* — `ROLE_OUTPUT_SECTIONS`, `ROLE_FILE_SECTION`.
- `packages/core/src/worker/contract.ts` *(new)* — pure `validateWorkerOutput`.
- `packages/thinking/src/constants.ts` *(modify)* — `OUTPUT_CONTRACT` prose.
- `packages/thinking/src/inject.ts` *(modify)* — inject the contract when `contract:true`.
- `packages/core/src/worker/runner.ts` *(modify)* — `enforceContract` dep, first-turn capture, validate + corrective retry, new result fields, `contract` trace event.
- `packages/shared/src/index.ts`, `packages/core/src/index.ts` *(modify)* — exports.
- `apps/server/src/primitives.ts` *(modify)* — `enforceContract: true`; footer shows `INVALID(contract)`.

---

## Task 1: shared — ROLE_OUTPUT_SECTIONS + ROLE_FILE_SECTION

**Files:**
- Create: `packages/shared/src/output-contract.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/output-contract.test.ts`

**Interfaces:**
- Produces: `ROLE_OUTPUT_SECTIONS: Record<Role, string[]>`, `ROLE_FILE_SECTION: Partial<Record<Role, string>>`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/shared/src/output-contract.test.ts
import { describe, it, expect } from "vitest";
import { ROLE_OUTPUT_SECTIONS, ROLE_FILE_SECTION } from "./output-contract.js";

describe("output-contract maps", () => {
  it("has required sections for every role", () => {
    expect(ROLE_OUTPUT_SECTIONS.coder).toEqual(["Files Changed", "Notes"]);
    expect(ROLE_OUTPUT_SECTIONS.researcher).toContain("Sources");
    for (const role of ["researcher", "proposer", "red-teamer", "coder", "test-writer", "documenter"] as const) {
      expect(ROLE_OUTPUT_SECTIONS[role].length).toBeGreaterThan(0);
    }
  });
  it("marks coder + test-writer file sections for cross-check", () => {
    expect(ROLE_FILE_SECTION.coder).toBe("Files Changed");
    expect(ROLE_FILE_SECTION["test-writer"]).toBe("Tests Added");
    expect(ROLE_FILE_SECTION.documenter).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/shared/src/output-contract.test.ts`
Expected: FAIL — cannot find `./output-contract.js`.

- [ ] **Step 3: Implement**

```ts
// packages/shared/src/output-contract.ts
import type { Role } from "./enums.js";

/** Required `### ` sub-sections of a worker's `## Output`, per role. Single source of truth. */
export const ROLE_OUTPUT_SECTIONS: Record<Role, string[]> = {
  researcher: ["Findings", "Sources"],
  proposer: ["Approach", "Trade-offs", "Risks"],
  "red-teamer": ["Attacks", "Disagreements"],
  coder: ["Files Changed", "Notes"],
  "test-writer": ["Tests Added", "How to run"],
  documenter: ["Document"],
};

/** Roles whose file-list section is cross-checked against what the worker actually wrote. */
export const ROLE_FILE_SECTION: Partial<Record<Role, string>> = {
  coder: "Files Changed",
  "test-writer": "Tests Added",
};
```

Append to `packages/shared/src/index.ts`:

```ts
export * from "./output-contract.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/shared/src/output-contract.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/output-contract.ts packages/shared/src/output-contract.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): role output-section + file-section maps for the output contract"
```

---

## Task 2: core — pure validateWorkerOutput

**Files:**
- Create: `packages/core/src/worker/contract.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/worker/contract.test.ts`

**Interfaces:**
- Consumes: `ROLE_OUTPUT_SECTIONS`, `ROLE_FILE_SECTION`, `Role` (Task 1 / shared).
- Produces: `validateWorkerOutput(input: ContractInput): ContractResult` where `ContractInput = { role: Role; firstAnnouncement: string; finalOutput: string; filesTouched: string[] }` and `ContractResult = { valid: boolean; errors: string[] }`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/core/src/worker/contract.test.ts
import { describe, it, expect } from "vitest";
import { validateWorkerOutput } from "./contract.js";

const PLAN = "## Plan\n1. Do the thing.";
const coderFinal = [
  "## Output",
  "### Files Changed",
  "- src/a.ts — does the thing",
  "### Notes",
  "No dependency changes.",
  "",
  "## Completion Checklist",
  "- [x] wrote the file — proof: src/a.ts",
].join("\n");

describe("validateWorkerOutput", () => {
  it("accepts a fully-conformant coder output whose file claim is backed by filesTouched", () => {
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: coderFinal, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("rejects a missing ## Plan announcement", () => {
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: "let me start", finalOutput: coderFinal, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Plan/);
  });

  it("rejects a missing role section", () => {
    const noNotes = coderFinal.replace("### Notes\nNo dependency changes.\n", "");
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: noNotes, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Notes/);
  });

  it("rejects an unchecked checklist item", () => {
    const unchecked = coderFinal.replace("- [x] wrote", "- [ ] wrote");
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: unchecked, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/unchecked/);
  });

  it("rejects a checklist item with no proof", () => {
    const noProof = coderFinal.replace("- [x] wrote the file — proof: src/a.ts", "- [x] wrote the file");
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: noProof, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/proof/);
  });

  it("rejects a proof that claims a file the worker never wrote", () => {
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: coderFinal, filesTouched: ["src/other.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/never wrote|src\/a\.ts/);
  });

  it("accepts a narrative (non-path) proof without cross-checking it", () => {
    const rf = [
      "## Output",
      "### Findings",
      "- the sky is blue",
      "### Sources",
      "- https://example.com",
      "",
      "## Completion Checklist",
      "- [x] gathered sources — proof: cited 1 source above",
    ].join("\n");
    const r = validateWorkerOutput({ role: "researcher", firstAnnouncement: PLAN, finalOutput: rf, filesTouched: [] });
    expect(r.valid).toBe(true);
  });

  it("rejects a missing completion checklist", () => {
    const noChecklist = coderFinal.split("## Completion Checklist")[0]!;
    const r = validateWorkerOutput({ role: "coder", firstAnnouncement: PLAN, finalOutput: noChecklist, filesTouched: ["src/a.ts"] });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Completion Checklist/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/core/src/worker/contract.test.ts`
Expected: FAIL — cannot find `./contract.js`.

- [ ] **Step 3: Implement**

```ts
// packages/core/src/worker/contract.ts
import { basename } from "node:path";
import type { Role } from "@stella/shared";
import { ROLE_OUTPUT_SECTIONS, ROLE_FILE_SECTION } from "@stella/shared";

export interface ContractInput {
  role: Role;
  firstAnnouncement: string;
  finalOutput: string;
  filesTouched: string[];
}
export interface ContractResult {
  valid: boolean;
  errors: string[];
}

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|mdx|css|scss|html|yml|yaml|txt|py|go|rs|java)$/i;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True if a markdown heading (level >=2) with this exact text exists. */
function hasHeading(md: string, heading: string): boolean {
  return new RegExp(`^#{2,6}[ \\t]+${escapeRe(heading)}[ \\t]*$`, "im").test(md);
}

/** Text between a heading and the next heading (or EOF); "" if the heading is absent. */
function sectionBody(md: string, heading: string): string {
  const lines = md.split(/\r?\n/);
  const hre = new RegExp(`^#{2,6}[ \\t]+${escapeRe(heading)}[ \\t]*$`, "i");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (hre.test(lines[i] ?? "")) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return "";
  const out: string[] = [];
  for (let i = start; i < lines.length; i++) {
    if (/^#{2,6}[ \t]+/.test(lines[i] ?? "")) break;
    out.push(lines[i] ?? "");
  }
  return out.join("\n").trim();
}

function extractPaths(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,;()<>]+/)) {
    const tok = raw.replace(/^[`'"*_]+/, "").replace(/[`'"*_.,:]+$/, "").trim();
    if (!tok) continue;
    if (tok.includes("/") || CODE_EXT.test(tok)) out.push(tok.replace(/\\/g, "/"));
  }
  return out;
}

export function validateWorkerOutput(input: ContractInput): ContractResult {
  const { role, firstAnnouncement, finalOutput, filesTouched } = input;
  const errors: string[] = [];

  // 1. Plan announced up front (first turn; single-turn workers pass finalOutput as firstAnnouncement).
  if (!hasHeading(firstAnnouncement, "Plan") || sectionBody(firstAnnouncement, "Plan") === "") {
    errors.push("missing '## Plan' announcement in the first turn (announce your plan before acting)");
  }

  // 2. ## Output present.
  if (!hasHeading(finalOutput, "Output")) {
    errors.push("missing '## Output' section in the final answer");
  }

  // 3. Role-specific sections.
  for (const s of ROLE_OUTPUT_SECTIONS[role]) {
    if (!hasHeading(finalOutput, s)) errors.push(`missing required Output section '### ${s}' for role ${role}`);
  }

  // 4-7. Completion checklist + proof cross-check.
  if (!hasHeading(finalOutput, "Completion Checklist")) {
    errors.push("missing '## Completion Checklist' section");
  } else {
    const body = sectionBody(finalOutput, "Completion Checklist");
    const items = body.split(/\r?\n/).filter((l) => /^\s*-\s*\[[ xX]\]/.test(l));
    if (items.length === 0) errors.push("'## Completion Checklist' has no items");
    for (const item of items) {
      if (/^\s*-\s*\[\s\]/.test(item)) errors.push(`unchecked checklist item: ${item.trim()}`);
      if (!/proof\s*:/i.test(item) || /proof\s*:\s*$/i.test(item.trimEnd())) {
        errors.push(`checklist item missing a 'proof:' clause: ${item.trim()}`);
      }
    }
    // cross-check claimed paths against reality
    const touchedNorm = filesTouched.map((f) => f.replace(/\\/g, "/"));
    const touchedBase = new Set(touchedNorm.map((f) => basename(f)));
    const claimed = new Set<string>();
    for (const item of items) {
      const proof = item.replace(/^.*?proof\s*:/i, "");
      for (const p of extractPaths(proof)) claimed.add(p);
    }
    const fileSection = ROLE_FILE_SECTION[role];
    if (fileSection) for (const p of extractPaths(sectionBody(finalOutput, fileSection))) claimed.add(p);
    for (const c of claimed) {
      if (!touchedNorm.includes(c) && !touchedBase.has(basename(c))) {
        errors.push(`proof claims file '${c}' but the worker never wrote it (not in filesTouched)`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
```

Append to `packages/core/src/index.ts`:

```ts
export { validateWorkerOutput } from "./worker/contract.js";
export type { ContractInput, ContractResult } from "./worker/contract.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/core/src/worker/contract.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/worker/contract.ts packages/core/src/worker/contract.test.ts packages/core/src/index.ts
git commit -m "feat(core): validateWorkerOutput — pure output-contract gate with proof cross-check"
```

---

## Task 3: thinking — OUTPUT_CONTRACT constant + inject

**Files:**
- Modify: `packages/thinking/src/constants.ts`, `packages/thinking/src/inject.ts`
- Test: `packages/thinking/src/inject.test.ts` (add cases)

**Interfaces:**
- Consumes: `ROLE_OUTPUT_SECTIONS` (shared).
- Produces: `BuildPromptOptions.contract?: boolean`; when true the prompt ends with the `OUTPUT_CONTRACT` prose + this role's `### ` sections.

- [ ] **Step 1: Write the failing test** (append to `inject.test.ts`)

```ts
describe("buildWorkerSystemPrompt output contract", () => {
  it("injects the contract + role sections when contract:true", () => {
    const out = buildWorkerSystemPrompt({ role: "coder", rolePrompt: "impl", vaultDir, contract: true });
    expect(out).toContain("## Plan");
    expect(out).toContain("## Completion Checklist");
    expect(out).toContain("### Files Changed");
    expect(out).toContain("### Notes");
  });
  it("omits the contract when contract is absent", () => {
    const out = buildWorkerSystemPrompt({ role: "coder", rolePrompt: "impl", vaultDir });
    expect(out).not.toContain("## Completion Checklist");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/thinking/src/inject.test.ts`
Expected: FAIL — the first new test can't find the contract text.

- [ ] **Step 3: Implement**

Append to `packages/thinking/src/constants.ts`:

```ts
export const OUTPUT_CONTRACT = `## OUTPUT CONTRACT (mandatory — non-conforming output is rejected as INVALID)
Announce your plan in your FIRST message, then deliver a final message containing ALL of:

## Plan
A numbered list of what you will do — stated up front, before you act.

## Output
The role-specific sections listed below.

## Completion Checklist
- [x] <what you did> — proof: <concrete evidence: exact file paths you wrote, blackboard artifacts, or command results>

Rules: announce ## Plan in your FIRST message; every checklist item MUST be checked [x] and MUST carry a real \`proof:\`; when proof references a file you wrote, name its exact path — a path you did not actually write will be rejected.`;
```

Rewrite `packages/thinking/src/inject.ts`:

```ts
import type { Role } from "@stella/shared";
import { ROLE_OUTPUT_SECTIONS } from "@stella/shared";
import { compileThinking } from "./compile.js";
import { PREAMBLE, ROLE_EMPHASIS, OUTPUT_CONTRACT } from "./constants.js";

export interface BuildPromptOptions {
  role: Role;
  rolePrompt: string;
  vaultDir: string;
  skills?: string[];
  memoryIndex?: string;
  contract?: boolean;
}

export function buildWorkerSystemPrompt(opts: BuildPromptOptions): string {
  const emphasis = ROLE_EMPHASIS[opts.role] ?? "";
  const framework = compileThinking(opts.vaultDir);
  const skillList = opts.skills ?? [];
  const skills = skillList.length
    ? `\n\n## Skills\n${skillList.map((s) => `- ${s}`).join("\n")}`
    : "";
  const memory = opts.memoryIndex?.trim()
    ? `## Memory (accumulated knowledge — read full entries with the \`memory\` tool; propose new ones with memory/propose)\n${opts.memoryIndex.trim()}`
    : "";
  const contract = opts.contract
    ? `${OUTPUT_CONTRACT}\n\nYour \`## Output\` must contain these sections:\n${ROLE_OUTPUT_SECTIONS[opts.role].map((s) => `### ${s}`).join("\n")}`
    : "";
  return [
    PREAMBLE,
    emphasis,
    "---",
    framework,
    "---",
    memory,
    `## Your role\n${opts.rolePrompt}${skills}`,
    contract,
  ]
    .filter(Boolean)
    .join("\n\n");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/thinking/src/inject.test.ts`
Expected: PASS (all — the 4 original + 2 memory + 2 contract).

- [ ] **Step 5: Commit**

```bash
git add packages/thinking/src/constants.ts packages/thinking/src/inject.ts packages/thinking/src/inject.test.ts
git commit -m "feat(thinking): OUTPUT_CONTRACT + inject per-role contract when contract:true"
```

---

## Task 4: core — WorkerRunner enforces the contract (+ corrective retry)

**Files:**
- Modify: `packages/core/src/worker/runner.ts`
- Test: `packages/core/src/worker/runner.test.ts` (add a describe block; keep the 7 existing tests)

**Interfaces:**
- Consumes: `validateWorkerOutput` (Task 2), `buildWorkerSystemPrompt` with `contract` (Task 3).
- Produces: `WorkerRunnerDeps.enforceContract?: boolean`; `WorkerRunResult` gains `valid: boolean`, `validationErrors: string[]`, `corrected: boolean`.

- [ ] **Step 1: Write the failing tests** (append to `runner.test.ts`)

```ts
describe("WorkerRunner output contract enforcement", () => {
  const PLAN_TURN = { content: "## Plan\n1. Write src/a.ts.", toolCalls: [{ id: "1", name: "fs", arguments: { op: "write", path: "src/a.ts", content: "x" } }] };
  const CONFORMANT = {
    content: [
      "## Output",
      "### Files Changed",
      "- src/a.ts — does the thing",
      "### Notes",
      "none",
      "",
      "## Completion Checklist",
      "- [x] wrote src/a.ts — proof: src/a.ts",
    ].join("\n"),
    toolCalls: [],
  };

  it("passes a conformant worker (valid, not corrected)", async () => {
    const llm = new MockLLMClient([PLAN_TURN, CONFORMANT]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, enforceContract: true }).run(coder, "go", { root });
    expect(res.valid).toBe(true);
    expect(res.corrected).toBe(false);
    expect(res.validationErrors).toEqual([]);
  });

  it("retries once with the errors fed back, then passes (valid, corrected)", async () => {
    const llm = new MockLLMClient([PLAN_TURN, { content: "done", toolCalls: [] }, CONFORMANT]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, enforceContract: true }).run(coder, "go", { root });
    expect(res.valid).toBe(true);
    expect(res.corrected).toBe(true);
    // the corrective user message was injected into the conversation
    expect(llm.calls.some((c) => c.messages.some((m) => m.role === "user" && /rejected by the output-contract/i.test(m.content)))).toBe(true);
  });

  it("fails after the single retry when still non-conformant (valid:false, corrected)", async () => {
    const llm = new MockLLMClient([PLAN_TURN, { content: "done", toolCalls: [] }, { content: "still bad", toolCalls: [] }]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir, enforceContract: true }).run(coder, "go", { root });
    expect(res.valid).toBe(false);
    expect(res.corrected).toBe(true);
    expect(res.output).toMatch(/INVALID/);
  });

  it("does not enforce when enforceContract is off (valid:true vacuously)", async () => {
    const llm = new MockLLMClient([{ content: "whatever", toolCalls: [] }]);
    const registry = new ToolRegistry().register(fsTool);
    const res = await new WorkerRunner({ llm, registry, vaultDir }).run(coder, "go", { root });
    expect(res.valid).toBe(true);
    expect(res.output).toBe("whatever");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/core/src/worker/runner.test.ts`
Expected: FAIL — `res.valid`/`enforceContract` undefined (new contract tests fail; the 7 existing tests still pass).

- [ ] **Step 3: Implement** — replace `packages/core/src/worker/runner.ts` entirely:

```ts
import type { WorkerDef } from "@stella/shared";
import { buildWorkerSystemPrompt } from "@stella/thinking";
import type { ChatMessage, LLMClient, LLMToolCall } from "../llm/types.js";
import type { ToolContext } from "../tools/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { WorkerTracer } from "./trace.js";
import { validateWorkerOutput } from "./contract.js";

const CORRECTIVE_ITERATIONS = 5;

export interface WorkerRunResult {
  output: string;
  iterations: number;
  escalated: boolean;
  toolCalls: LLMToolCall[];
  toolCounts: Record<string, number>;
  filesTouched: string[];
  tokens?: { prompt: number; completion: number };
  tracePath?: string;
  valid: boolean;
  validationErrors: string[];
  corrected: boolean;
}

export interface WorkerRunnerDeps {
  llm: LLMClient;
  registry: ToolRegistry;
  vaultDir: string;
  maxIterations?: number;
  log?: (event: string, detail?: string) => void;
  /** When true, inject the output contract and validate/enforce it (with one corrective retry). */
  enforceContract?: boolean;
}

export interface WorkerRunOptions {
  tracer?: WorkerTracer;
}

function fileArg(call: LLMToolCall): string | null {
  const p = call.arguments.path ?? call.arguments.file;
  return typeof p === "string" ? p : null;
}

function summarize(role: string, iterations: number, counts: Record<string, number>, files: string[]): string {
  const tools = Object.entries(counts).map(([k, v]) => `${k}×${v}`).join(" ") || "none";
  const f = files.length ? `; files: ${[...new Set(files)].join(", ")}` : "";
  return `(${role} completed with no closing summary) — ${iterations} iterations, tools: ${tools}${f}`;
}

function correctiveMessage(errors: string[]): string {
  return `Your final answer was rejected by the output-contract gate for these reasons:\n${errors.map((e) => `- ${e}`).join("\n")}\n\nResend a final answer that satisfies the contract (do more work with tools if an item isn't actually done). It must contain: ## Plan, ## Output (with the required role sections), and ## Completion Checklist where every item is checked [x] and carries a real \`proof:\`.`;
}

export class WorkerRunner {
  constructor(private readonly deps: WorkerRunnerDeps) {}

  async run(
    worker: WorkerDef,
    instruction: string,
    ctx: ToolContext,
    opts: WorkerRunOptions = {},
  ): Promise<WorkerRunResult> {
    const tracer = opts.tracer;
    const enforce = this.deps.enforceContract ?? false;
    const memoryIndex = ctx.memory ? await ctx.memory.compileIndex() : undefined;
    const system = buildWorkerSystemPrompt({
      role: worker.role,
      rolePrompt: worker.initialPrompt,
      vaultDir: this.deps.vaultDir,
      skills: worker.skills,
      memoryIndex,
      contract: enforce,
    });
    const tools = this.deps.registry.list().filter((t) => worker.tools.includes(t.name));
    const messages: ChatMessage[] = [{ role: "user", content: instruction }];
    const allToolCalls: LLMToolCall[] = [];
    const toolCounts: Record<string, number> = {};
    const filesTouched: string[] = [];
    const log = this.deps.log ?? (() => {});
    let lastNonEmpty = "";
    let lastTokens: { prompt: number; completion: number } | undefined;
    let firstAnnouncement = "";
    let corrected = false;
    let i = 0;
    let cap = this.deps.maxIterations ?? 25;

    tracer?.emit({ t: "run_start", role: worker.role, instruction: instruction.slice(0, 500) });

    // Outer loop lets us run one corrective attempt after a contract rejection.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      let terminal: string | null = null;
      while (i < cap) {
        i++;
        const res = await this.deps.llm.chat({ system, messages, tools });
        if (i === 1) firstAnnouncement = res.content;
        lastTokens = res.usage ?? lastTokens;
        if (res.reasoning) tracer?.appendThinking(`## Iteration ${i}\n\n${res.reasoning}\n`);
        tracer?.emit({ t: "iteration", i, content: res.content, reasoning: res.reasoning ?? "" });
        if (res.content.trim()) lastNonEmpty = res.content;
        if (res.toolCalls.length === 0) {
          terminal = res.content.trim() ? res.content : lastNonEmpty.trim() ? lastNonEmpty : summarize(worker.role, i, toolCounts, filesTouched);
          break;
        }
        messages.push({ role: "assistant", content: res.content, toolCalls: res.toolCalls });
        for (const call of res.toolCalls) {
          allToolCalls.push(call);
          toolCounts[call.name] = (toolCounts[call.name] ?? 0) + 1;
          const f = fileArg(call);
          if (f) filesTouched.push(f);
          log("tool", `${worker.role}:${call.name}`);
          tracer?.emit({ t: "tool_call", i, name: call.name, args: call.arguments });
          const result = await this.deps.registry.dispatch(call.name, call.arguments, ctx);
          tracer?.emit({ t: "tool_result", i, name: call.name, ok: result.ok, output: result.output.slice(0, 2000), error: result.error ?? null });
          messages.push({ role: "tool", content: result.ok ? result.output : `ERROR: ${result.error ?? "tool failed"}`, toolCallId: call.id });
        }
      }

      // Escalation: hit the cap with no terminal answer.
      if (terminal === null) {
        const escMsg = `[escalated: hit ${i} iterations without a final answer] last content: ${lastNonEmpty.slice(0, 500) || "(none)"}`;
        tracer?.emit({ t: "run_end", iterations: i, escalated: true, valid: !enforce, toolCounts, filesTouched, tokens: lastTokens, outputPreview: escMsg.slice(0, 500) });
        return { output: escMsg, iterations: i, escalated: true, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path, valid: !enforce, validationErrors: enforce ? ["escalated: no contract-conformant output produced"] : [], corrected };
      }

      // Not enforcing: return the terminal output as valid.
      if (!enforce) {
        tracer?.emit({ t: "run_end", iterations: i, escalated: false, valid: true, toolCounts, filesTouched, tokens: lastTokens, outputPreview: terminal.slice(0, 500) });
        return { output: terminal, iterations: i, escalated: false, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path, valid: true, validationErrors: [], corrected: false };
      }

      const verdict = validateWorkerOutput({ role: worker.role, firstAnnouncement, finalOutput: terminal, filesTouched });
      tracer?.emit({ t: "contract", attempt: corrected ? 2 : 1, valid: verdict.valid, errors: verdict.errors });

      if (verdict.valid || corrected) {
        const output = verdict.valid ? terminal : `${terminal}\n\n[contract gate: INVALID]\n${verdict.errors.map((e) => `- ${e}`).join("\n")}`;
        tracer?.emit({ t: "run_end", iterations: i, escalated: false, valid: verdict.valid, toolCounts, filesTouched, tokens: lastTokens, outputPreview: output.slice(0, 500) });
        return { output, iterations: i, escalated: false, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path, valid: verdict.valid, validationErrors: verdict.errors, corrected };
      }

      // Invalid on attempt 1 → one corrective retry. Show the worker its rejected answer + why.
      corrected = true;
      messages.push({ role: "assistant", content: terminal });
      messages.push({ role: "user", content: correctiveMessage(verdict.errors) });
      cap = i + CORRECTIVE_ITERATIONS;
    }
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `corepack pnpm vitest run packages/core/src/worker/runner.test.ts`
Expected: PASS (7 existing + 4 new = 11).

- [ ] **Step 5: Full typecheck + suite**

Run: `corepack pnpm -r typecheck && corepack pnpm vitest run`
Expected: typecheck Done for shared/thinking/core; all tests pass.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/worker/runner.ts packages/core/src/worker/runner.test.ts
git commit -m "feat(core): enforce output contract in WorkerRunner (corrective retry, valid/errors/corrected)"
```

---

## Task 5: server — turn enforcement on + footer

**Files:**
- Modify: `apps/server/src/primitives.ts`
- Test: `apps/server/src/primitives.test.ts` (add a case)

**Interfaces:**
- Consumes: `WorkerRunResult.valid`/`validationErrors` (Task 4).
- Produces: real workers run with `enforceContract: true`; `runWorker` footer appends `⛔ INVALID(contract): <first error>` when `!valid`.

- [ ] **Step 1: Write the failing test** (append to `primitives.test.ts`, reusing its `opts(llm)` helper)

```ts
it("flags a non-conformant worker as INVALID in the footer", async () => {
  const llm = new MockLLMClient([
    { content: "no plan here", toolCalls: [{ id: "1", name: "blackboard", arguments: { op: "write", path: "x.md", content: "y" } }] },
    { content: "just done, no contract sections", toolCalls: [] },
    { content: "still nothing", toolCalls: [] },
  ]);
  const prim = buildPrimitives(root, opts(llm));
  const out = await prim.runWorker("documenter", "doc it");
  expect(out).toMatch(/INVALID\(contract\)/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run apps/server/src/primitives.test.ts`
Expected: FAIL — no `INVALID(contract)` in the footer (enforcement is off / footer not added).

- [ ] **Step 3: Implement** — in `apps/server/src/primitives.ts`:

Add `enforceContract: true` to the `WorkerRunner` construction:

```ts
  const workers = new WorkerRunner({ llm, registry, vaultDir: opts.vaultDir, log: opts.log, enforceContract: true });
```

And extend the footer in `runWorker` (replace the existing `footer` line):

```ts
    const toolStr = Object.entries(res.toolCounts).map(([k, v]) => `${k}×${v}`).join(" ") || "none";
    const invalid = res.valid ? "" : ` · ⛔ INVALID(contract): ${res.validationErrors[0] ?? "non-conformant"}`;
    const footer = `\n\n--- ${role} · ${res.iterations} iters · ${res.toolCalls.length} tools (${toolStr})${res.escalated ? " · ESCALATED" : ""}${invalid} · trace: ${res.tracePath ?? "n/a"}`;
    return res.output + footer;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run apps/server/src/primitives.test.ts`
Expected: PASS.

- [ ] **Step 5: Full verification — typechecks + suite + real MCP smoke**

Run:
```bash
corepack pnpm -r typecheck
corepack pnpm exec tsc --noEmit -p apps/server/tsconfig.json
corepack pnpm vitest run
```
Expected: all clean; full suite green.

Then a real MCP `run_worker` stdio smoke in MOCK mode (no `DEEPSEEK_API_KEY`) — the MOCK LLM returns non-conformant output, so `run_worker`'s result must carry `⛔ INVALID(contract)` in its footer, proving enforcement is live end-to-end. (Adapt the Task-9 smoke harness from the prior feature: initialize → `tools/call run_worker {role:"documenter", instruction:"x"}` → assert the returned text matches `/INVALID\(contract\)/`.) Note: MOCK mode returns a terminal empty response, which is non-conformant, so this reliably exercises the gate.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/primitives.ts apps/server/src/primitives.test.ts
git commit -m "feat(server): enforce the worker output contract; footer flags INVALID(contract)"
```

---

## Self-Review (completed by plan author)

**Spec coverage:**
- §4 wrapper + §5 per-role sections → Task 1 (maps) + Task 3 (injected prose). ✓
- §6 validation rules incl. proof cross-check → Task 2 (`validateWorkerOutput`, 8 tests incl. cross-check pass/fail + narrative). ✓
- §7 enforcement flow (first-turn capture, 2 attempts, +5 iterations, new fields, contract trace event) → Task 4. ✓
- §8 interfaces (`ROLE_OUTPUT_SECTIONS`/`ROLE_FILE_SECTION`, `ContractInput`/`ContractResult`, WorkerRunResult fields, `contract?` prompt opt) → Tasks 1,2,3,4. ✓
- §9 footer + surfacing → Task 5; autonomous-pipeline honoring is a read of `valid` (field is present for both drivers). ✓
- §10 error handling (pure/total validator, escalated⇒valid:false-no-retry, best-effort trace) → Tasks 2,4. ✓
- §11 testing → each task; §5 adds the real MCP smoke. ✓
- §13 sequence → Tasks 1–5 in order. ✓

**Deviation (surfaced):** the runner gates injection+validation behind `enforceContract` (default off) so the 7 existing runner tests and the existing inject/primitives tests stay valid; `primitives` sets it `true`, so all *real* workers are enforced (the spec's intent). This is additive, not a scope change.

**Placeholder scan:** none — every step has concrete code + commands.

**Type consistency:** `validateWorkerOutput`/`ContractInput`/`ContractResult`, `ROLE_OUTPUT_SECTIONS`/`ROLE_FILE_SECTION`, `WorkerRunResult.{valid,validationErrors,corrected}`, `WorkerRunnerDeps.enforceContract`, `BuildPromptOptions.contract`, `CORRECTIVE_ITERATIONS=5` are used identically across Tasks 1–5. `run(worker, instruction, ctx, {tracer})` signature unchanged. Footer reads `res.validationErrors[0]` (guarded with `?? "non-conformant"` for `noUncheckedIndexedAccess`). ✓
