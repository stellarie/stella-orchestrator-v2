# Contract-Conformance Review + Rework-Until-Done — Design

- **Status:** approved (design), pending implementation plan
- **Date:** 2026-07-09
- **Repo:** stella-orchestrator-v2
- **Scope:** replace the orchestrator's blind keyword-based review step with a hybrid reviewer that checks the actual code against the contracts + plan, emits validated per-implementer rework prompts, and does not PASS until the orchestrator-confirmed finding set is empty.

## 1. Problem (evidence-backed)

The rework loop already exists (`runPipeline`, `pipeline.ts:119-160`; bounded by `maxReviewCycles`, default 3; rework feeds the coder the gate failures via `composeCoderInstruction`). The **reviewer is the gap**:

- `DeepSeekOrchestrator.judge` (`deepseek-orchestrator.ts:44-62`) **never reads the code** — it receives only `summarize(priorOutputs)`, the **first 500 chars** of each blackboard doc, plus a gate PASS/FAIL line, and emits a `PASS`/`REWORK` **keyword**.
- Nothing ever compares the real code to `contracts/manifest.md` or the plan. This is exactly why the deepseek-link-crawler shipped drift (a named `sanitizeDecision()` helper inlined to a comment; a red-team "ACCEPT (blocker)" B2 wall-clock only half-built) — gates were green, so the keyword judge PASSed.
- PASS is a keyword, so **gates-green + contract-drift = false PASS**.

## 2. Goals / Non-goals

**Goals:** a reviewer that reads real code vs contracts + plan + accepted red-team resolutions; structured findings compiled into per-implementer rework prompts feeding scope-locked coders; PASS only when the **orchestrator-confirmed** finding set is empty (never a keyword); the reviewer's *own output* is reviewed (false positives dropped, misses caught); a bounded loop that escalates the open findings rather than looping forever or silently passing. Both run modes.

**Non-goals:** replacing the deterministic gates (they stay, and run first); reviewing style/quality beyond contract+plan conformance; a review UI; changing the per-worker output-contract gate (orthogonal — it validates a worker's own output format, not codebase conformance).

## 3. Decisions (locked)

| Decision | Choice |
|---|---|
| Reviewer identity | **Hybrid** — a DeepSeek `reviewer` worker *drafts* findings; the orchestrator *curates* (validates + augments) |
| Review-the-reviewer | The curation step is a **first-class review of the reviewer's findings**: validate each against reality (drop false positives) + an independent completeness pass (catch misses). PASS uses the orchestrator-confirmed set |
| PASS gate | **PASS ⇔ orchestrator-confirmed `findings.length === 0` AND gates green** — no keyword |
| Loop bound | Loop until zero, or hit `maxReviewCycles` (default **4**) → **ESCALATE** with the open findings surfaced |
| Coverage | **Both modes** — autonomous `pipeline.ts` + Claude-Code `SKILL.md` |
| Gate ordering | Deterministic gates first; **red gate ⇒ rework on gate failures, skip the review** (don't audit broken code); the contract review runs only when gates are green |

## 4. Architecture

### 4.1 The `reviewer` worker (drafts)
New DeepSeek role in `defaultRoster` with the `fs` + `blackboard` tools. Its instruction: read the **design artifacts on the blackboard** (whatever exists for this run — the architecture/contracts artifact, `plan.md`, `test-strategy.md`, and red-team resolutions if a design council ran) plus the **actual code files**, then **write a schema-validated `ReviewReport` JSON to the blackboard** (`review-findings.json`) via the `blackboard` write tool — one finding per violation. It reads real files (no 500-char truncation). Its prose reply still satisfies the per-worker output-contract gate normally (it gets a `reviewer` entry in `ROLE_OUTPUT_SECTIONS` = `["Findings"]`); the machine-read report lives in the blackboard file, so the two don't collide. The pipeline reads + schema-parses `review-findings.json`; **absent/invalid → empty draft**, and the orchestrator's completeness pass then carries the check (no worker re-run).

**Contracts location differs by mode:** Claude-Code mode has a dedicated `contracts/manifest.md`; autonomous mode carries the contracts inside the `architect` reason-stage output. The reviewer reads whichever design artifacts the run produced — it does not assume a fixed filename.

### 4.2 Review protocol (what "checks code vs contracts + plans" means)
For **each** of the following that the run produced, verify the code actually satisfies it; emit a finding if not:
- **Contract clause** — every declared signature / schema / export / acceptance criterion: exists in code with the same **name and shape** (not renamed, inlined, missing, or shape-changed).
- **Plan-unit acceptance criterion** — each is implemented.
- **Accepted red-team resolution** (if a red-team ran) — the change actually **shipped** (not merely named/declared).

### 4.3 The orchestrator curates = **reviews the reviewer's output**
The orchestrator takes the reviewer's draft findings and produces the **final** `ReviewReport`:
1. **Validate the draft against reality** — a deterministic pass first (schema-validate the draft `ReviewReport`; a malformed or absent report yields an empty draft), then judgment + dedup (the orchestrator drops duplicates and hallucinations, keeps real violations). File-absence is deliberately **not** a drop signal — a legitimate finding can report a whole unit/file that was never created. Dropped false positives are logged, not acted on — so a hallucinated violation never churns a coder on correct code.
2. **Independent completeness pass** — the orchestrator does its own contract-vs-code check and **adds** any violation the reviewer missed. Even a zero-finding draft is independently checked before PASS.
- **Claude-Code mode:** Claude performs both steps by reading the code directly — a *non-correlated* audit of DeepSeek's code (the check that caught the crawler's drift).
- **Autonomous mode:** the DeepSeek orchestrator performs them (same-model, weaker on misses, but the mechanical contract cross-check + false-positive filter still catch drift).

## 5. Data model

`@stella/shared/src/review.ts` (zod, mirroring the output-contract work):
```ts
export const ReviewSeveritySchema = z.enum(['blocker', 'major', 'minor']);
export const ReviewFindingSchema = z.object({
  severity: ReviewSeveritySchema,
  ref: z.string().min(1),        // the violated clause, e.g. "manifest: sanitizeDecision()", "redteam B2 wall-clock"
  file: z.string().min(1),       // where the fix belongs
  line: z.number().int().positive().optional(),
  problem: z.string().min(1),    // what's wrong (drift / missing / half-built)
  requiredFix: z.string().min(1),// the concrete change
  unit: z.string().min(1),       // owning coder unit/file — used to group rework
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;
export const ReviewReportSchema = z.object({ findings: z.array(ReviewFindingSchema) });
export type ReviewReport = z.infer<typeof ReviewReportSchema>;
```

## 6. Findings → per-implementer rework prompts

`composeReworkPrompt(unit: string, findings: ReviewFinding[]): string` — groups the confirmed findings by `unit` and emits a targeted, scope-locked coder instruction:
> "Contract-conformance rework for `<unit>`. These SPECIFIC violations MUST be fixed — nothing else: \n- [`<ref>`] `<problem>` → `<requiredFix>` (`<file>:<line>`)\n… Keep everything that already conforms; do NOT rebuild or you risk regressing working code."

One prompt per offending unit → each is dispatched to a scope-locked `coder` (only its own files). Replaces today's gate-failure-only rework text; gate failures (when present) are still appended.

## 7. The loop (rewrite of `runPipeline`'s review cycle)

Per cycle:
1. Run coder(s) + test-writer (unchanged for cycle 1; rework cycles use §6 prompts).
2. **Deterministic gates first.** Red gate ⇒ this cycle is REWORK on the gate failures; **skip the contract review** (don't audit broken code).
3. **Gates green ⇒ run the reviewer** (worker drafts `ReviewReport`) → **orchestrator curates** (§4.3: validate + independent completeness) → **final `ReviewReport`**.
4. `finalReport.findings.length === 0` ⇒ **PASS** (record + break). Else group findings by `unit` → §6 rework prompts → next cycle re-runs the offending coders, **re-gates**, and **re-reviews — re-verifying each prior finding is now resolved**.
5. Bound: `maxReviewCycles` (default 4). Findings remaining at the cap ⇒ **ESCALATE**, surfacing the open findings (blackboard `review-open-findings.md` + `PipelineResult`).

## 8. Interfaces

```ts
// orchestrator.ts — replace judge() with a report-returning review()
review(
  ctx: StageContext,
  gateResults: GateResult[],
  draftFindings: ReviewFinding[],   // from the reviewer worker
  priorOutputs: Record<string, string>,
): Promise<ReviewReport>;           // the curated/confirmed set

// pipeline verdict is derived, not spoken:
//   PASS  ⇔ allGatesPass && finalReport.findings.length === 0
```
- `defaultRoster` gains a `reviewer` role: `mk('reviewer', '<protocol prompt>', ['fs', 'blackboard'])` (read-only usage).
- `PipelineResult` gains `openFindings?: ReviewFinding[]` (populated on ESCALATE).
- `composeReworkPrompt` exported from `pipeline.ts`.

## 9. Both modes

- **Autonomous** (`pipeline.ts` + `deepseek-orchestrator.ts`): add the `reviewer` worker call, read + schema-parse its `review-findings.json` from the blackboard (absent/bad JSON → empty draft, forcing the orchestrator's own completeness pass), `DeepSeekOrchestrator.review()` curates, loop per §7.
- **Claude-Code** (`SKILL.md` step 8): rewrite the review step — Claude runs the `reviewer` worker (or reads directly), then **reviews the reviewer's output** (validate + complete) against the code, emits per-unit rework prompts via `run_worker('coder', …)`, and loops until the confirmed set is empty (cap → escalate to the user).

## 10. Error handling

- Reviewer's `review-findings.json` is absent or unparseable ⇒ the draft is treated as **empty**, which forces the orchestrator's own completeness pass to carry the check (no worker re-run). The orchestrator's curated set — not the reviewer's raw claim — decides PASS, so a missing report can never silently PASS on the reviewer's say-so. If the orchestrator's *own* curation output is unparseable, it falls back to keeping the draft findings (conservative — no false PASS).
- Malformed or duplicate draft findings ⇒ dropped deterministically before curation. A well-formed but hallucinated finding is caught by the orchestrator's semantic curation (Claude-Code mode reads the code; autonomous mode reasons over the draft). File-absence is not a drop signal (missing-file findings are legitimate).
- Gates red ⇒ rework on gate failures; review deferred to a green cycle.
- Non-convergence ⇒ ESCALATE at the cap with the open findings, never an infinite loop.
- All reviewer/orchestrator LLM steps are best-effort about tracing (existing tracer), never crash the run.

## 11. Testing

- `review` schema: parse/reject; severity enum; optional `line`.
- `composeReworkPrompt`: groups by `unit`; every finding's `ref`/`problem`/`requiredFix`/`file` appears; a unit with no findings yields no prompt.
- Orchestrator curation (`DeepSeekOrchestrator.review`, MockLLM): returns the model's confirmed set (empty when the model judges the code conforms); falls back to the draft findings when the curation output is unparseable (never a false PASS).
- **Pipeline loop (MockLLM-driven):** reviewer returns findings on cycle 1, zero on cycle 2 ⇒ PASS with 2 cycles, and the cycle-2 coder was dispatched with the §6 rework prompt (assert the instruction contained the finding's `ref`). Findings never clear ⇒ ESCALATE at the cap with `openFindings` populated. Gates red on a cycle ⇒ rework on gates, reviewer NOT run that cycle.
- Full suite + all typechecks (incl. `apps/server`) green.

## 12. Units / files

New: `packages/shared/src/review.ts` (+ index export) + `review.test.ts`; `packages/core/src/orchestration/review-io.ts` (findings parse, `composeReworkPrompt`/`composeReviewRework`, `formatReport`, `composeReviewerInstruction`, `readDraftFindings`) + `review-io.test.ts`.
Edit: `packages/core/src/orchestration/orchestrator.ts` (`review` signature + `ReviewReport`), `deepseek-orchestrator.ts` (`review` curation + reviewer-JSON parse), `pipeline.ts` (reviewer call, loop rewrite, `openFindings`), `apps/server/src/primitives.ts` (`reviewer` role), core/shared index exports; edit `pipeline.test.ts`, `deepseek-orchestrator.test.ts`, `apps/server/src/integration.test.ts`. Prose: `skills/` SKILL.md review step (the orchestrate-v2 skill Claude follows).

## 13. Implementation sequence

1. `@stella/shared` review schema (+ export, tested).
2. `composeReworkPrompt` + the `reviewer` role prompt/roster entry.
3. `Orchestrator.review` interface + `DeepSeekOrchestrator.review` (curate: validate + complete) + reviewer-JSON parse.
4. `runPipeline` loop rewrite (gates-first, reviewer→curate→confirmed set, PASS-iff-zero, cap→escalate, `openFindings`).
5. SKILL.md review-step rewrite.
6. Full verification: suite + typechecks + a MockLLM pipeline run proving the two-cycle-to-PASS and cap→ESCALATE paths.

## 14. Open questions

None — resolved in brainstorming (hybrid reviewer, PASS=zero-confirmed-findings + cap→escalate, both modes, review-the-reviewer's-output).
