# Contract-Conformance Review + Rework-Until-Done Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the orchestrator's blind keyword review with a hybrid reviewer that audits real code against the design, emits per-implementer rework prompts, and does not PASS until the orchestrator-confirmed finding set is empty.

**Architecture:** A new DeepSeek `reviewer` worker drafts structured findings (reads code + design, writes `review-findings.json` to the blackboard). The orchestrator *reviews the reviewer's output* — curating drafts into a confirmed `ReviewReport`. The pipeline groups confirmed findings by unit into rework prompts fed to the coder, re-gates, and re-reviews; PASS only when the confirmed set is empty; bounded to 4 cycles then ESCALATE with the open findings.

**Tech Stack:** TypeScript ESM (`.js` import specifiers), zod, vitest, pnpm workspace (`@stella/shared`, `@stella/core`, `apps/server`).

## Global Constraints

- Package manager: **`corepack pnpm`** (bare `pnpm` is not on PATH in non-interactive shells).
- Run one package's tests: `corepack pnpm vitest run <path>` from repo root, or `corepack pnpm --filter @stella/core test`.
- Typecheck everything: `corepack pnpm -r typecheck` **plus** `corepack pnpm exec tsc --noEmit -p apps/server/tsconfig.json` (apps/server has no `typecheck` script).
- `noUncheckedIndexedAccess` is ON — every indexed/`.get()` access is `T | undefined`; guard with `?? …` or `?.`.
- ESM: all intra-repo imports use the `.js` extension even for `.ts` sources.
- Do NOT commit on `main` — create a feature branch first.
- Commit after each task with a conventional-commit message.
- The `role` union is `RoleSchema` in `packages/shared/src/enums.ts`; `ROLE_OUTPUT_SECTIONS` is a **total** `Record<Role, string[]>`, so adding a role forces a matching section entry (compile error otherwise — that's the safety net).

---

## Task 0: Feature branch

**Files:** none (git).

- [ ] **Step 1: Create and switch to the feature branch**

Run:
```bash
cd ~/stella-orchestrator-v2
git checkout -b feat/contract-conformance-review
```
Expected: `Switched to a new branch 'feat/contract-conformance-review'`

- [ ] **Step 2: Confirm a clean baseline**

Run: `corepack pnpm -r test`
Expected: all suites pass (the 113-test baseline). If anything fails here, STOP — the baseline is broken before we start.

---

## Task 1: `ReviewFinding` / `ReviewReport` schema (`@stella/shared`)

**Files:**
- Create: `packages/shared/src/review.ts`
- Modify: `packages/shared/src/index.ts` (add export)
- Test: `packages/shared/src/review.test.ts`

**Interfaces:**
- Produces: `ReviewSeveritySchema`, `ReviewFindingSchema`, `ReviewReportSchema` (zod) and types `ReviewSeverity`, `ReviewFinding`, `ReviewReport`. `ReviewReport = { findings: ReviewFinding[] }`. `ReviewFinding = { severity: "blocker"|"major"|"minor"; ref: string; file: string; line?: number; problem: string; requiredFix: string; unit: string }`.

- [ ] **Step 1: Write the failing test**

Create `packages/shared/src/review.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { ReviewFindingSchema, ReviewReportSchema } from "./review.js";

describe("review schema", () => {
  const good = {
    severity: "blocker",
    ref: "manifest: sanitizeDecision()",
    file: "src/engine.ts",
    line: 42,
    problem: "helper inlined instead of exported",
    requiredFix: "extract and export sanitizeDecision()",
    unit: "src/engine.ts",
  };

  it("accepts a well-formed finding, line optional", () => {
    expect(ReviewFindingSchema.parse(good).severity).toBe("blocker");
    const { line: _drop, ...noLine } = good;
    expect(ReviewFindingSchema.parse(noLine).line).toBeUndefined();
  });

  it("rejects an unknown severity", () => {
    expect(() => ReviewFindingSchema.parse({ ...good, severity: "nit" })).toThrow();
  });

  it("rejects a finding missing requiredFix", () => {
    const { requiredFix: _drop, ...bad } = good;
    expect(() => ReviewFindingSchema.parse(bad)).toThrow();
  });

  it("parses a report with a findings array", () => {
    expect(ReviewReportSchema.parse({ findings: [good] }).findings).toHaveLength(1);
    expect(ReviewReportSchema.parse({ findings: [] }).findings).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `corepack pnpm vitest run packages/shared/src/review.test.ts`
Expected: FAIL — cannot resolve `./review.js`.

- [ ] **Step 3: Create the schema**

Create `packages/shared/src/review.ts`:
```ts
import { z } from "zod";

export const ReviewSeveritySchema = z.enum(["blocker", "major", "minor"]);
export type ReviewSeverity = z.infer<typeof ReviewSeveritySchema>;

export const ReviewFindingSchema = z.object({
  severity: ReviewSeveritySchema,
  ref: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().positive().optional(),
  problem: z.string().min(1),
  requiredFix: z.string().min(1),
  unit: z.string().min(1),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

export const ReviewReportSchema = z.object({
  findings: z.array(ReviewFindingSchema),
});
export type ReviewReport = z.infer<typeof ReviewReportSchema>;
```

- [ ] **Step 4: Export it**

In `packages/shared/src/index.ts`, add after the `output-contract.js` line:
```ts
export * from "./review.js";
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `corepack pnpm vitest run packages/shared/src/review.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/review.ts packages/shared/src/review.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): add ReviewFinding/ReviewReport schema"
```

---

## Task 2: Add the `reviewer` role (enum + output-contract)

**Files:**
- Modify: `packages/shared/src/enums.ts` (add `"reviewer"` to `RoleSchema`)
- Modify: `packages/shared/src/output-contract.ts` (add `reviewer` section)
- Test: `packages/shared/src/enums.test.ts`, `packages/shared/src/output-contract.test.ts`

**Interfaces:**
- Produces: `Role` union now includes `"reviewer"`; `ROLE_OUTPUT_SECTIONS.reviewer = ["Findings"]`. No `ROLE_FILE_SECTION` entry (reviewer writes no source files).

- [ ] **Step 1: Extend the enum test**

In `packages/shared/src/enums.test.ts`, add inside `describe("enums", …)`:
```ts
  it("accepts the reviewer role", () => {
    expect(RoleSchema.parse("reviewer")).toBe("reviewer");
  });
```

- [ ] **Step 2: Extend the output-contract test**

In `packages/shared/src/output-contract.test.ts`, add inside the first `it(...)` after the existing `for` loop:
```ts
    expect(ROLE_OUTPUT_SECTIONS.reviewer).toEqual(["Findings"]);
```
And add `"reviewer"` to the role list in that `for` loop so the non-empty check covers it:
```ts
    for (const role of ["researcher", "proposer", "red-teamer", "coder", "test-writer", "documenter", "reviewer"] as const) {
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `corepack pnpm vitest run packages/shared/src/enums.test.ts packages/shared/src/output-contract.test.ts`
Expected: FAIL — `RoleSchema` rejects `"reviewer"`; `ROLE_OUTPUT_SECTIONS.reviewer` is undefined.

- [ ] **Step 4: Add the role to the enum**

In `packages/shared/src/enums.ts`, add `"reviewer",` to `RoleSchema` (after `"documenter",`):
```ts
export const RoleSchema = z.enum([
  "researcher",
  "proposer",
  "red-teamer",
  "coder",
  "test-writer",
  "documenter",
  "reviewer",
]);
```

- [ ] **Step 5: Add the output-contract section**

In `packages/shared/src/output-contract.ts`, add the `reviewer` entry to `ROLE_OUTPUT_SECTIONS` (after `documenter`):
```ts
  documenter: ["Document"],
  reviewer: ["Findings"],
```
(Leave `ROLE_FILE_SECTION` unchanged — the reviewer touches no source files.)

- [ ] **Step 6: Run the tests to verify they pass**

Run: `corepack pnpm vitest run packages/shared/src/enums.test.ts packages/shared/src/output-contract.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck shared (the total-Record safety net)**

Run: `corepack pnpm -r typecheck`
Expected: 0 errors. (If `ROLE_OUTPUT_SECTIONS` still errored on missing `reviewer`, Step 5 wasn't applied.)

- [ ] **Step 8: Commit**

```bash
git add packages/shared/src/enums.ts packages/shared/src/output-contract.ts packages/shared/src/enums.test.ts packages/shared/src/output-contract.test.ts
git commit -m "feat(shared): add reviewer role + output-contract section"
```

---

## Task 3: Review I/O helpers (`review-io.ts`)

**Files:**
- Create: `packages/core/src/orchestration/review-io.ts`
- Modify: `packages/core/src/index.ts` (export `composeReworkPrompt`)
- Test: `packages/core/src/orchestration/review-io.test.ts`

**Interfaces:**
- Consumes: `ReviewFinding`, `ReviewReport`, `ReviewReportSchema` from `@stella/shared`; `Blackboard` from `../blackboard/store.js`.
- Produces:
  - `extractJson(text: string): unknown`
  - `parseReviewReport(text: string): ReviewReport | null`
  - `readDraftFindings(blackboard: Blackboard): Promise<ReviewFinding[]>` — reads `review-findings.json`; `[]` if absent/invalid.
  - `composeReworkPrompt(unit: string, findings: ReviewFinding[]): string`
  - `composeReviewRework(findings: ReviewFinding[]): string`
  - `formatReport(report: ReviewReport): string`
  - `composeReviewerInstruction(instruction: string, priorOutputs: Record<string, string>): string`

- [ ] **Step 1: Write the failing test**

Create `packages/core/src/orchestration/review-io.test.ts`:
```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReviewFinding } from "@stella/shared";
import { Blackboard } from "../blackboard/store.js";
import {
  parseReviewReport,
  readDraftFindings,
  composeReworkPrompt,
  composeReviewRework,
  formatReport,
} from "./review-io.js";

const f = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  severity: "major",
  ref: "manifest: foo()",
  file: "src/a.ts",
  problem: "missing",
  requiredFix: "add foo()",
  unit: "src/a.ts",
  ...over,
});

describe("parseReviewReport", () => {
  it("parses a fenced JSON block", () => {
    const text = "here it is:\n```json\n{\"findings\":[]}\n```\ndone";
    expect(parseReviewReport(text)?.findings).toEqual([]);
  });
  it("parses bare JSON", () => {
    expect(parseReviewReport('{"findings":[]}')?.findings).toEqual([]);
  });
  it("returns null for garbage", () => {
    expect(parseReviewReport("no json here")).toBeNull();
  });
});

describe("composeReworkPrompt / composeReviewRework", () => {
  it("names the unit and every finding's ref, problem, fix, and location", () => {
    const p = composeReworkPrompt("src/a.ts", [f({ line: 12 })]);
    expect(p).toContain("src/a.ts");
    expect(p).toContain("manifest: foo()");
    expect(p).toContain("missing");
    expect(p).toContain("add foo()");
    expect(p).toContain("src/a.ts:12");
    expect(p).toContain("do NOT rebuild");
  });
  it("groups findings by unit into separate blocks", () => {
    const rework = composeReviewRework([f({ unit: "src/a.ts" }), f({ unit: "src/b.ts", ref: "plan: B2" })]);
    expect(rework).toContain("rework for src/a.ts");
    expect(rework).toContain("rework for src/b.ts");
    expect(rework).toContain("plan: B2");
  });
});

describe("formatReport", () => {
  it("says PASS when there are no findings", () => {
    expect(formatReport({ findings: [] })).toContain("PASS");
  });
  it("lists findings otherwise", () => {
    expect(formatReport({ findings: [f()] })).toContain("manifest: foo()");
  });
});

describe("readDraftFindings", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rio-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns [] when the file is absent", async () => {
    expect(await readDraftFindings(new Blackboard(root))).toEqual([]);
  });
  it("returns [] when the file is invalid", async () => {
    const bb = new Blackboard(root);
    await bb.write("review-findings.json", "not json");
    expect(await readDraftFindings(bb)).toEqual([]);
  });
  it("returns the findings when present and valid", async () => {
    const bb = new Blackboard(root);
    await bb.write("review-findings.json", JSON.stringify({ findings: [f()] }));
    const out = await readDraftFindings(bb);
    expect(out).toHaveLength(1);
    expect(out[0]?.ref).toBe("manifest: foo()");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `corepack pnpm vitest run packages/core/src/orchestration/review-io.test.ts`
Expected: FAIL — cannot resolve `./review-io.js`.

- [ ] **Step 3: Implement the helpers**

Create `packages/core/src/orchestration/review-io.ts`:
```ts
import type { ReviewFinding, ReviewReport } from "@stella/shared";
import { ReviewReportSchema } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";

const FINDINGS_FILE = "review-findings.json";

/** Pull the first JSON object out of a possibly fenced/prose-wrapped string. */
export function extractJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** Parse text into a ReviewReport, or null if it isn't a valid one. */
export function parseReviewReport(text: string): ReviewReport | null {
  const parsed = ReviewReportSchema.safeParse(extractJson(text));
  return parsed.success ? parsed.data : null;
}

/** Read the reviewer worker's findings file from the blackboard; [] if absent/invalid. */
export async function readDraftFindings(blackboard: Blackboard): Promise<ReviewFinding[]> {
  let raw: string;
  try {
    raw = await blackboard.read(FINDINGS_FILE);
  } catch {
    return [];
  }
  const report = parseReviewReport(raw);
  return report ? report.findings : [];
}

/** One implementer's targeted rework prompt: the SPECIFIC violations its unit must fix. */
export function composeReworkPrompt(unit: string, findings: ReviewFinding[]): string {
  const lines = findings.map((f) => {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    return `- [${f.severity}] ${f.ref} — ${f.problem} → ${f.requiredFix} (${loc})`;
  });
  return [
    `Contract-conformance rework for ${unit}. These SPECIFIC violations MUST be fixed — nothing else:`,
    ...lines,
    `Keep everything that already conforms; do NOT rebuild or you risk regressing working code.`,
  ].join("\n");
}

/** Group all confirmed findings by owning unit and compose one rework block per unit. */
export function composeReviewRework(findings: ReviewFinding[]): string {
  const byUnit = new Map<string, ReviewFinding[]>();
  for (const f of findings) {
    const arr = byUnit.get(f.unit) ?? [];
    arr.push(f);
    byUnit.set(f.unit, arr);
  }
  return [...byUnit.entries()].map(([unit, fs]) => composeReworkPrompt(unit, fs)).join("\n\n");
}

/** Human-readable markdown for a report written to the blackboard. */
export function formatReport(report: ReviewReport): string {
  if (report.findings.length === 0) {
    return "# Review — PASS\n\nNo open findings; code conforms to the design.";
  }
  const rows = report.findings.map((f) => {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    return `- **[${f.severity}] ${f.ref}** (${f.unit} · ${loc})\n  - problem: ${f.problem}\n  - fix: ${f.requiredFix}`;
  });
  return [`# Review — ${report.findings.length} open finding(s)`, ...rows].join("\n");
}

/** Drives the reviewer worker to audit code vs design and emit review-findings.json. */
export function composeReviewerInstruction(instruction: string, priorOutputs: Record<string, string>): string {
  const design = [
    `Architecture:\n${priorOutputs.architect ?? ""}`,
    `Plan:\n${priorOutputs.plan ?? ""}`,
    `Test strategy:\n${priorOutputs["test-strategy"] ?? ""}`,
  ].join("\n\n");
  return [
    `Task under review: ${instruction}`,
    design,
    `Review the DELIVERED CODE against this design. Read the design artifacts on the blackboard and the actual source files with the fs tool.`,
    `For every contracted signature/export/acceptance-criterion in the design, and every plan-unit acceptance criterion, verify it exists in the code with the right NAME and SHAPE and actually shipped (not renamed, inlined, missing, or half-built).`,
    `Write your findings as JSON to the blackboard file "${FINDINGS_FILE}" using the blackboard tool, matching exactly:`,
    `{"findings":[{"severity":"blocker|major|minor","ref":"<violated clause>","file":"<path>","line":<optional int>,"problem":"<what is wrong>","requiredFix":"<concrete change>","unit":"<owning file/unit>"}]}`,
    `An empty findings array means the code FULLY conforms. Summarize the same findings under ## Output ### Findings.`,
  ].join("\n\n");
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `corepack pnpm vitest run packages/core/src/orchestration/review-io.test.ts`
Expected: PASS (all groups).

- [ ] **Step 5: Export `composeReworkPrompt` from core**

In `packages/core/src/index.ts`, in the `// Orchestration` block, add after the `DeepSeekOrchestrator` export:
```ts
export {
  composeReworkPrompt,
  composeReviewRework,
  composeReviewerInstruction,
  readDraftFindings,
  parseReviewReport,
  formatReport,
} from "./orchestration/review-io.js";
```

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/orchestration/review-io.ts packages/core/src/orchestration/review-io.test.ts packages/core/src/index.ts
git commit -m "feat(core): review I/O helpers (findings parse, rework prompts, report format)"
```

---

## Task 4: `Orchestrator.review` + `DeepSeekOrchestrator.review`

**Files:**
- Modify: `packages/core/src/orchestration/orchestrator.ts` (replace `judge` with `review`; drop `JudgeVerdict`)
- Modify: `packages/core/src/orchestration/deepseek-orchestrator.ts` (implement `review`; remove `parseVerdict`/`judge`)
- Modify: `packages/core/src/index.ts` (drop the `JudgeVerdict` type export)
- Test: `packages/core/src/orchestration/deepseek-orchestrator.test.ts` (rewrite the judge cases as review cases)

**Interfaces:**
- Consumes: `ReviewFinding`, `ReviewReport` from `@stella/shared`; `parseReviewReport` from `./review-io.js`.
- Produces: `Orchestrator.review(ctx, gateResults, draftFindings, priorOutputs): Promise<ReviewReport>`. `JudgeVerdict` is removed.

- [ ] **Step 1: Rewrite the orchestrator test**

Replace the body of `packages/core/src/orchestration/deepseek-orchestrator.test.ts` with:
```ts
import { describe, it, expect } from "vitest";
import type { GateResult, ReviewFinding } from "@stella/shared";
import { MockLLMClient } from "../llm/mock.js";
import { Blackboard } from "../blackboard/store.js";
import { DeepSeekOrchestrator } from "./deepseek-orchestrator.js";
import type { StageContext } from "./orchestrator.js";

const ctx: StageContext = {
  root: "/tmp",
  blackboard: new Blackboard("/tmp"),
  instruction: "do X",
  mode: "auto",
};
const gatesPass: GateResult[] = [{ kind: "test", passed: true, output: "" }];
const draft: ReviewFinding[] = [
  { severity: "major", ref: "manifest: foo()", file: "src/a.ts", problem: "missing", requiredFix: "add foo()", unit: "src/a.ts" },
];

describe("DeepSeekOrchestrator", () => {
  it("returns the model content for a reasoning stage", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "the design", toolCalls: [] }]));
    expect(await orch.reason("architect", ctx, {})).toBe("the design");
  });

  it("curates the draft into the confirmed set the model returns", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: '{"findings":[]}', toolCalls: [] }]));
    const report = await orch.review(ctx, gatesPass, draft, {});
    expect(report.findings).toEqual([]);
  });

  it("falls back to the draft findings when the curation output is unparseable", async () => {
    const orch = new DeepSeekOrchestrator(new MockLLMClient([{ content: "not json", toolCalls: [] }]));
    const report = await orch.review(ctx, gatesPass, draft, {});
    expect(report.findings).toEqual(draft);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `corepack pnpm vitest run packages/core/src/orchestration/deepseek-orchestrator.test.ts`
Expected: FAIL — `orch.review` does not exist.

- [ ] **Step 3: Update the `Orchestrator` interface**

Replace `packages/core/src/orchestration/orchestrator.ts` entirely with:
```ts
import type { GateResult, Mode, ReviewFinding, ReviewReport } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";

export interface StageContext {
  root: string;
  blackboard: Blackboard;
  instruction: string;
  mode: Mode;
}

export type ReasonStage = "architect" | "plan" | "test-strategy" | "review";

/**
 * The reasoning brain of a run. In autonomous mode this is DeepSeek-backed; in
 * Claude-Code mode the equivalent logic lives in the SKILL and Claude plays this role.
 */
export interface Orchestrator {
  reason(stage: ReasonStage, ctx: StageContext, priorOutputs: Record<string, string>): Promise<string>;
  /**
   * Reviews the reviewer's draft findings against the design and returns the
   * CONFIRMED set. An empty `findings` array is the only thing that passes.
   */
  review(
    ctx: StageContext,
    gateResults: GateResult[],
    draftFindings: ReviewFinding[],
    priorOutputs: Record<string, string>,
  ): Promise<ReviewReport>;
}
```

- [ ] **Step 4: Implement `DeepSeekOrchestrator.review`**

Replace `packages/core/src/orchestration/deepseek-orchestrator.ts` entirely with:
```ts
import type { GateResult, ReviewFinding, ReviewReport } from "@stella/shared";
import type { LLMClient } from "../llm/types.js";
import type { Orchestrator, ReasonStage, StageContext } from "./orchestrator.js";
import { parseReviewReport } from "./review-io.js";

const STAGE_PROMPTS: Record<ReasonStage, string> = {
  architect: "You are the ARCHITECT. Decide the design; write requirements and exact contracts.",
  plan: "You are the PLANNER. Decompose the work into risk-ordered, namespace-safe units.",
  "test-strategy": "You are the TEST STRATEGIST. Define acceptance criteria and a test plan per unit.",
  review: "You are the REVIEWER.",
};

function summarize(outputs: Record<string, string>): string {
  return Object.entries(outputs)
    .map(([k, v]) => `## ${k}\n${v.slice(0, 500)}`)
    .join("\n\n");
}

/** Plays the reasoning/judging role using a DeepSeek (LLMClient) backend. Injectable for tests. */
export class DeepSeekOrchestrator implements Orchestrator {
  constructor(private readonly llm: LLMClient) {}

  async reason(
    stage: ReasonStage,
    ctx: StageContext,
    priorOutputs: Record<string, string>,
  ): Promise<string> {
    const res = await this.llm.chat({
      system: STAGE_PROMPTS[stage],
      messages: [
        { role: "user", content: `Task: ${ctx.instruction}\n\nPrior outputs:\n${summarize(priorOutputs)}` },
      ],
    });
    return res.content;
  }

  async review(
    ctx: StageContext,
    gateResults: GateResult[],
    draftFindings: ReviewFinding[],
    priorOutputs: Record<string, string>,
  ): Promise<ReviewReport> {
    const gatesSummary = gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join("\n");
    const res = await this.llm.chat({
      system:
        'You are the REVIEW CURATOR. A reviewer drafted findings by checking the delivered code against the design. ' +
        'Validate them: drop hallucinations and duplicates, KEEP real contract/plan violations, and ADD any obvious miss. ' +
        'Return ONLY JSON {"findings":[...]} where each finding has severity, ref, file, line?, problem, requiredFix, unit. ' +
        "An empty findings array means the code fully conforms.",
      messages: [
        {
          role: "user",
          content:
            `Task: ${ctx.instruction}\nGates:\n${gatesSummary}\n\n` +
            `Draft findings:\n${JSON.stringify(draftFindings, null, 2)}\n\n` +
            `Design + outputs:\n${summarize(priorOutputs)}`,
        },
      ],
    });
    // Conservative fallback: an unparseable curation keeps the draft (never a false PASS).
    return parseReviewReport(res.content) ?? { findings: draftFindings };
  }
}
```

- [ ] **Step 5: Drop the `JudgeVerdict` export**

In `packages/core/src/index.ts`, change the orchestrator type export line to remove `JudgeVerdict`:
```ts
export type { Orchestrator, StageContext, ReasonStage } from "./orchestration/orchestrator.js";
```

- [ ] **Step 6: Run the orchestrator test to verify it passes**

Run: `corepack pnpm vitest run packages/core/src/orchestration/deepseek-orchestrator.test.ts`
Expected: PASS (3 tests). (`pipeline.ts` and `pipeline.test.ts` still reference `.judge` and will not typecheck yet — that's Task 5.)

- [ ] **Step 7: Commit**

```bash
git add packages/core/src/orchestration/orchestrator.ts packages/core/src/orchestration/deepseek-orchestrator.ts packages/core/src/orchestration/deepseek-orchestrator.test.ts packages/core/src/index.ts
git commit -m "feat(core): Orchestrator.review returns a curated ReviewReport (replaces judge)"
```

---

## Task 5: `runPipeline` loop rewrite (gates-first, review-until-zero, escalate)

**Files:**
- Modify: `packages/core/src/orchestration/pipeline.ts`
- Test: `packages/core/src/orchestration/pipeline.test.ts` (rewrite MockOrchestrator + cases)

**Interfaces:**
- Consumes: `ReviewFinding` from `@stella/shared`; `composeReviewRework`, `composeReviewerInstruction`, `readDraftFindings`, `formatReport` from `./review-io.js`; `Orchestrator.review` from Task 4.
- Produces: `PipelineResult` gains `openFindings: ReviewFinding[]`. `composeCoderInstruction`'s 5th param renamed `lastReviewNotes` → `reviewRework`. `maxReviewCycles` default becomes **4**.

- [ ] **Step 1: Rewrite the pipeline test**

Replace `packages/core/src/orchestration/pipeline.test.ts` entirely with:
```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReviewReport, WorkerDef } from "@stella/shared";
import { MockLLMClient } from "../llm/mock.js";
import { ToolRegistry } from "../tools/registry.js";
import { blackboardTool } from "../tools/blackboard-tool.js";
import { WorkerRunner } from "../worker/runner.js";
import { GateRunner } from "../gates/runner.js";
import { Blackboard } from "../blackboard/store.js";
import { runPipeline, composeCoderInstruction, type PipelineDeps } from "./pipeline.js";
import type { Orchestrator } from "./orchestrator.js";

const vaultDir = fileURLToPath(new URL("../../../thinking/src/fixtures", import.meta.url));

function worker(role: WorkerDef["role"]): WorkerDef {
  return {
    role,
    initialPrompt: `${role} prompt`,
    skills: [],
    tools: [],
    model: { name: "deepseek-v4-pro", thinking: true, reasoningEffort: "max", maxOutputTokens: 100 },
  };
}

class MockOrchestrator implements Orchestrator {
  constructor(
    private readonly timeline: string[],
    private readonly reports: ReviewReport[],
  ) {}
  async reason(stage: string): Promise<string> {
    this.timeline.push(`reason:${stage}`);
    return `${stage} output`;
  }
  async review(): Promise<ReviewReport> {
    this.timeline.push("review");
    return this.reports.shift() ?? { findings: [] };
  }
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pipe-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { typecheck: "x", test: "y" } }));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeDeps(
  timeline: string[],
  reports: ReviewReport[],
  gateOk = true,
): { deps: PipelineDeps; workerLLM: MockLLMClient } {
  const workerLLM = new MockLLMClient([]);
  const workers = new WorkerRunner({
    llm: workerLLM,
    registry: new ToolRegistry().register(blackboardTool),
    vaultDir,
  });
  const gates = new GateRunner(root, {
    runScript: async (s) => {
      timeline.push(`gate:${s}`);
      return { ok: gateOk, output: gateOk ? "" : "boom" };
    },
  });
  const deps: PipelineDeps = {
    orchestrator: new MockOrchestrator(timeline, reports),
    workers,
    gates,
    roster: {
      researcher: worker("researcher"),
      coder: worker("coder"),
      "test-writer": worker("test-writer"),
      reviewer: worker("reviewer"),
      documenter: worker("documenter"),
    },
    blackboard: new Blackboard(root),
    maxReviewCycles: 3,
  };
  return { deps, workerLLM };
}

describe("runPipeline", () => {
  it("runs stages in order, gates before the review, and documents on PASS", async () => {
    const timeline: string[] = [];
    const { deps } = makeDeps(timeline, [{ findings: [] }]);
    const res = await runPipeline(deps, { root, instruction: "add feature X", mode: "delegated" });

    expect(res.verdict).toBe("PASS");
    expect(res.escalated).toBe(false);
    expect(res.openFindings).toEqual([]);
    expect(res.stages).toContain("research");
    expect(res.stages).toContain("architect");
    expect(res.stages).toContain("document");

    const firstGate = timeline.findIndex((e) => e.startsWith("gate:"));
    const firstReview = timeline.indexOf("review");
    expect(firstGate).toBeGreaterThanOrEqual(0);
    expect(firstGate).toBeLessThan(firstReview);

    expect(await deps.blackboard.read("architect.md")).toBe("architect output");
  });

  it("loops until the confirmed finding set is empty, feeding the coder the specific findings", async () => {
    const timeline: string[] = [];
    const finding = {
      severity: "blocker" as const,
      ref: "manifest: foo()",
      file: "src/a.ts",
      problem: "missing",
      requiredFix: "add foo()",
      unit: "src/a.ts",
    };
    const { deps, workerLLM } = makeDeps(timeline, [{ findings: [finding] }, { findings: [] }]);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("PASS");
    expect(res.reviewCycles).toBe(2);
    // the cycle-2 coder was handed the specific violation to fix
    expect(workerLLM.calls.some((c) => (c.messages[0]?.content ?? "").includes("manifest: foo()"))).toBe(true);
  });

  it("escalates after maxReviewCycles of open findings, surfacing them, and does not document", async () => {
    const timeline: string[] = [];
    const finding = {
      severity: "major" as const,
      ref: "plan: B2",
      file: "src/b.ts",
      problem: "half-built",
      requiredFix: "finish B2",
      unit: "src/b.ts",
    };
    const { deps } = makeDeps(timeline, [{ findings: [finding] }, { findings: [finding] }, { findings: [finding] }]);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("ESCALATED");
    expect(res.escalated).toBe(true);
    expect(res.reviewCycles).toBe(3);
    expect(res.openFindings).toHaveLength(1);
    expect(res.stages).not.toContain("document");
    expect(await deps.blackboard.read("review-open-findings.md")).toContain("plan: B2");
  });

  it("on a red gate, reworks on the gates and never runs the review", async () => {
    const timeline: string[] = [];
    const { deps } = makeDeps(timeline, [], false);
    const res = await runPipeline(deps, { root, instruction: "x", mode: "auto" });

    expect(res.verdict).toBe("ESCALATED");
    expect(res.openFindings).toEqual([]);
    expect(timeline).not.toContain("review");
    expect(await deps.blackboard.read("review-open-findings.md")).toContain("Escalated on gate failure");
  });

  it("emits stage log events when a logger is provided", async () => {
    const events: string[] = [];
    const { deps } = makeDeps([], [{ findings: [] }]);
    deps.log = (e) => events.push(e);
    await runPipeline(deps, { root, instruction: "x", mode: "auto" });
    expect(events).toContain("pipeline.start");
    expect(events).toContain("architect");
    expect(events).toContain("document");
    expect(events).toContain("pipeline.done");
  });
});

describe("composeCoderInstruction", () => {
  const prior = { architect: "ARCH", plan: "PLAN", "test-strategy": "TESTS" };

  it("includes design context and no rework note on cycle 1", () => {
    const c1 = composeCoderInstruction("build X", prior, 1, "", "");
    expect(c1).toContain("Task: build X");
    expect(c1).toContain("PLAN");
    expect(c1).not.toContain("REWORK");
  });

  it("embeds the gate failures and the per-unit rework on rework cycles", () => {
    const c2 = composeCoderInstruction("build X", prior, 2, "typecheck:\nerror TS2304", "rework for src/a.ts: add foo()");
    expect(c2).toContain("REWORK cycle 2");
    expect(c2).toContain("error TS2304");
    expect(c2).toContain("rework for src/a.ts: add foo()");
    expect(c2).toContain("do NOT rebuild");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `corepack pnpm vitest run packages/core/src/orchestration/pipeline.test.ts`
Expected: FAIL — `PipelineResult.openFindings` missing / `orchestrator.review` path not wired / red-gate skip not implemented.

- [ ] **Step 3: Update imports + `PipelineResult` + `composeCoderInstruction`**

In `packages/core/src/orchestration/pipeline.ts`:

Change the existing shared import from:
```ts
import type { Mode, WorkerDef } from "@stella/shared";
```
to:
```ts
import type { Mode, ReviewFinding, WorkerDef } from "@stella/shared";
```
Then add the review-io import on its own line, right after the `import type { Orchestrator, StageContext } from "./orchestrator.js";` line:
```ts
import { composeReviewRework, composeReviewerInstruction, formatReport, readDraftFindings } from "./review-io.js";
```

Update `PipelineResult`:
```ts
export interface PipelineResult {
  stages: string[];
  verdict: "PASS" | "ESCALATED";
  escalated: boolean;
  reviewCycles: number;
  openFindings: ReviewFinding[];
}
```

Rename the 5th param of `composeCoderInstruction` and update the rework text:
```ts
export function composeCoderInstruction(
  task: string,
  priorOutputs: Record<string, string>,
  cycle: number,
  lastGateFailure: string,
  reviewRework: string,
): string {
  const parts = [`Task: ${task}`, designContext(priorOutputs)];
  if (cycle > 1) {
    parts.push(
      `REWORK cycle ${cycle}. The previous attempt FAILED these gates:\n${lastGateFailure}\n\n` +
        `Reviewer rework — fix EVERY item:\n${reviewRework || "(no contract findings; fix the gate failures above)"}\n\n` +
        `Fix these SPECIFIC issues incrementally. Keep what already compiles; do NOT rebuild from scratch ` +
        `or you risk regressing working code.`,
    );
  }
  return parts.join("\n\n");
}
```

- [ ] **Step 4: Rewrite the review loop**

In `runPipeline`, change the default cycles line:
```ts
  const maxReviewCycles = deps.maxReviewCycles ?? 4;
```

Replace the entire loop-and-return block (from `let passed = false;` through the final `return { stages, verdict: "PASS", … };`) with:
```ts
  let passed = false;
  let reviewCycles = 0;
  let lastGateFailure = "";
  let reviewRework = "";
  let openFindings: ReviewFinding[] = [];
  while (reviewCycles < maxReviewCycles) {
    reviewCycles++;
    // 5. implement + write tests (rework cycles get the gate failures + per-unit findings)
    const coderInstruction = composeCoderInstruction(
      input.instruction,
      priorOutputs,
      reviewCycles,
      lastGateFailure,
      reviewRework,
    );
    await record(`implement-${reviewCycles}`, await runWorker("coder", coderInstruction));
    await record(
      `test-write-${reviewCycles}`,
      await runWorker("test-writer", composeTestWriterInstruction(input.instruction, priorOutputs)),
    );

    // 6. deterministic gates — BEFORE any review
    const gateResults = await gates.run();
    stages.push(`gates-${reviewCycles}`);
    const gateLine = gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}`).join(", ") || "no gates";
    log(`gates-${reviewCycles}`, gateLine);
    await blackboard.write(
      `gates-${reviewCycles}.md`,
      gateResults.map((g) => `${g.kind}: ${g.passed ? "PASS" : "FAIL"}\n${g.output}`).join("\n\n"),
    );
    const allGatesPass = gateResults.every((g) => g.passed);
    lastGateFailure =
      gateResults
        .filter((g) => !g.passed)
        .map((g) => `${g.kind}:\n${g.output}`)
        .join("\n\n") || "(all gates passed)";

    // Red gate: rework on the gate failures; do NOT audit broken code.
    if (!allGatesPass) {
      reviewRework = "";
      openFindings = [];
      log(`review-${reviewCycles}`, "SKIPPED (gates red)");
      continue;
    }

    // 7. review (hybrid): reviewer worker drafts findings -> orchestrator curates -> confirmed set.
    await runWorker("reviewer", composeReviewerInstruction(input.instruction, priorOutputs));
    const draft = await readDraftFindings(blackboard);
    const report = await orchestrator.review(ctx, gateResults, draft, priorOutputs);
    openFindings = report.findings;
    stages.push(`review-${reviewCycles}`);
    log(`review-${reviewCycles}`, report.findings.length === 0 ? "PASS" : `${report.findings.length} findings`);
    await blackboard.write(`review-${reviewCycles}.md`, formatReport(report));

    // 8. PASS only when the orchestrator-confirmed finding set is empty.
    if (report.findings.length === 0) {
      passed = true;
      break;
    }
    reviewRework = composeReviewRework(report.findings);
  }

  if (!passed) {
    await blackboard.write(
      "review-open-findings.md",
      openFindings.length ? formatReport({ findings: openFindings }) : `# Escalated on gate failure\n\n${lastGateFailure}`,
    );
    log("pipeline.done", "ESCALATED");
    return { stages, verdict: "ESCALATED", escalated: true, reviewCycles, openFindings };
  }
  // 9. document (worker)
  await record("document", await runWorker("documenter", composeDocumentInstruction(input.instruction, priorOutputs)));
  log("pipeline.done", "PASS");
  return { stages, verdict: "PASS", escalated: false, reviewCycles, openFindings: [] };
```

- [ ] **Step 5: Run the pipeline test to verify it passes**

Run: `corepack pnpm vitest run packages/core/src/orchestration/pipeline.test.ts`
Expected: PASS (5 runPipeline cases + 2 composeCoderInstruction cases).

- [ ] **Step 6: Full core suite + typecheck**

Run: `corepack pnpm --filter @stella/core test`
Expected: all green.
Run: `corepack pnpm -r typecheck`
Expected: 0 errors.

- [ ] **Step 7: Commit**

```bash
git add packages/core/src/orchestration/pipeline.ts packages/core/src/orchestration/pipeline.test.ts
git commit -m "feat(core): review-until-zero pipeline loop with per-unit rework + escalation"
```

---

## Task 6: Wire the `reviewer` role + SKILL.md prose + full verification

**Files:**
- Modify: `apps/server/src/primitives.ts` (`defaultRoster` gains `reviewer`)
- Modify: `skills/orchestrate-v2/SKILL.md` (rewrite the review step; both-modes prose)
- Test: full suite + all typechecks + a MOCK autonomous smoke

**Interfaces:**
- Consumes: the `reviewer` role from Task 2; the pipeline's `runWorker("reviewer", …)` call from Task 5.
- Produces: `defaultRoster().reviewer` (a `WorkerDef` with `["fs", "blackboard"]` tools), so the autonomous pipeline (which uses `prim.roster`) can dispatch the reviewer.

- [ ] **Step 1: Add the reviewer to `defaultRoster`**

In `apps/server/src/primitives.ts`, inside the object returned by `defaultRoster()`, add after the `documenter` entry:
```ts
    reviewer: mk(
      "reviewer",
      "Audit the delivered code against the design contracts and plan. Read the design artifacts and source files (read-only), then write findings as JSON to the blackboard file review-findings.json. Do not modify source.",
      ["fs", "blackboard"],
    ),
```

- [ ] **Step 2: Typecheck apps/server**

Run: `corepack pnpm exec tsc --noEmit -p apps/server/tsconfig.json`
Expected: 0 errors. (The `mk("reviewer", …)` call typechecks now that `"reviewer"` is in `RoleSchema`/`WorkerDef["role"]`.)

- [ ] **Step 3: Make the server integration test robust to the added reviewer LLM call**

The pipeline now makes an extra worker call (the reviewer) plus the curation call each cycle, all drawing from the shared mock queue. The test still ends in PASS (the mock reviewer writes no `review-findings.json` → empty draft → `DeepSeekOrchestrator.review` falls back to the empty draft → PASS on cycle 1), but give the queue slack so it never exhausts mid-worker.

In `apps/server/src/integration.test.ts`, change the mock length from 14 to 20:
```ts
    const llm = new MockLLMClient(Array.from({ length: 20 }, () => ({ content: "PASS", toolCalls: [] })));
```
(The `ARTIFACTS` list is unchanged — `review-1.md`, `implement-1.md`, `gates-1.md`, `document.md` are all still written.)

- [ ] **Step 4: Rewrite the SKILL.md review step (Claude-Code mode)**

In `skills/orchestrate-v2/SKILL.md`, replace the step-8 line (the `8. **review (you)** …` bullet) with:
```markdown
8. **review (you)** — read the gate results first. If any gate failed, the verdict is **REWORK** — loop back to step 6 with the failures as targeted feedback; do NOT review broken code. Only when gates are green, audit conformance:
   - `run_worker("reviewer", …)` to DRAFT findings — it reads the code vs `contracts/manifest.md` + the plan and writes `review-findings.json` to the blackboard.
   - **Review the reviewer's output yourself**: read the actual code against the contracts + plan, drop hallucinations/duplicates, and ADD anything it missed (you are the non-correlated check — a missing-file finding is legitimate, so file-absence is not a reason to drop). This confirmed set is what counts.
   - For each offending unit, dispatch a scope-locked `run_worker("coder", …)` with a prompt naming the SPECIFIC violations (ref → problem → required fix → file:line) — "fix exactly these, keep the rest, don't rebuild". Re-run `run_gates()`, then re-review.
   - **PASS only when your confirmed finding set is empty** (never on gates-green alone). Bound the loop to ~4 cycles, then **escalate** to the user with the open findings.
```

- [ ] **Step 5: Full suite**

Run: `corepack pnpm -r test`
Expected: all suites green (baseline + the new review-io/review/pipeline/orchestrator tests).

- [ ] **Step 6: All typechecks**

Run:
```bash
corepack pnpm -r typecheck
corepack pnpm exec tsc --noEmit -p apps/server/tsconfig.json
```
Expected: 0 errors from both.

- [ ] **Step 7: MOCK autonomous smoke (proves the wiring end-to-end)**

Run (empty key forces the offline MockLLMClient; the mock reviewer writes nothing → empty draft → mock orchestrator confirms empty → PASS or escalates, but must not crash):
```bash
DEEPSEEK_API_KEY="" corepack pnpm --filter @stella/server orchestrate --repo "$(mktemp -d)" --mode auto "add a hello function"
```
Expected: the process completes and prints a `verdict=… escalated=… stages: …` line including a `review-1` stage. It must NOT throw (the review path — reviewer worker → readDraftFindings → orchestrator.review → formatReport — runs without error). If it escalates, that's fine for a mock; we're proving the plumbing, not convergence.

- [ ] **Step 8: Commit**

```bash
git add apps/server/src/primitives.ts apps/server/src/integration.test.ts skills/orchestrate-v2/SKILL.md
git commit -m "feat(server): wire reviewer role + SKILL.md contract-conformance review step"
```

---

## Verification checklist (whole feature)

- [ ] `corepack pnpm -r test` — all green (new: review schema, review-io, orchestrator review, pipeline loop).
- [ ] `corepack pnpm -r typecheck` **and** `corepack pnpm exec tsc --noEmit -p apps/server/tsconfig.json` — 0 errors.
- [ ] MOCK autonomous smoke completes with a `review-N` stage and no crash.
- [ ] PASS requires an empty confirmed finding set (pipeline test: two-cycle-to-PASS + never-clear→ESCALATE with `openFindings`).
- [ ] Red gate reworks on gates and never runs the review (pipeline test).
- [ ] Both modes updated: autonomous (`pipeline.ts` + `defaultRoster`) and Claude-Code (`SKILL.md` step 8).

## Notes for the executor

- There are **two rosters**: `defaultRoster()` in `primitives.ts` (used by both the MCP server and the autonomous CLI via `buildPrimitives`) and the inline test roster in `pipeline.test.ts`. Both get a `reviewer` entry (Task 6 / Task 5 respectively).
- The autonomous pipeline's internal `runWorker` passes `toolCtx = { root, blackboard }` (no memory/tracer) — the reviewer only needs `fs` (read) + `blackboard` (write), both satisfied.
- `prim.workers` is built with `enforceContract: true`, so the reviewer's PROSE reply must satisfy the output contract (`## Plan / ## Output` with `### Findings` / `## Completion Checklist`). Its machine-read data is the separate `review-findings.json` — the two do not collide.
- The `ReasonStage` union still lists `"review"` (harmless dead prompt); leaving it avoids churn.
