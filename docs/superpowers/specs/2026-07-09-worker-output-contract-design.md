# Worker Output Contract + Validation Gate — Design

- **Status:** approved (design), pending implementation plan
- **Date:** 2026-07-09
- **Repo:** stella-orchestrator-v2
- **Scope:** a per-role output contract every DeepSeek worker must satisfy — announce a plan up front, produce a role-specific output format, and end with a proof-bearing completion checklist — enforced as a validation gate that marks non-conforming output invalid.

## 1. Problem

Worker output today is free-form. Documentation is inconsistent across roles, workers don't announce intent before acting, and there is no machine-checkable notion of "done." Nothing rejects a worker that produces vague or unverifiable output.

## 2. Goals / Non-goals

**Goals:** a universal wrapper (Plan → Output → Completion Checklist); a tailored Output format per role; the plan announced in the worker's first turn (before execution); a completion checklist whose every item is checked and carries proof; **machine cross-checked** proof (claims about files verified against what the worker actually wrote); non-conforming output is **invalid**, with one corrective retry before the result is failed; the `valid` signal surfaced to the orchestrator in both the Claude-driven and autonomous modes.

**Non-goals:** configurable/per-repo contract templates (one canonical contract); partial-credit scoring (binary valid/invalid); changes to the deterministic `GateRunner` (this validates a worker's *response*, not the repo); any UI.

## 3. Decisions (locked)

| Decision | Choice |
|---|---|
| Invalid handling | Auto-retry **once** with the validation errors fed back; if still invalid → `valid:false` (failed) |
| Proof rigor | **Machine cross-checked** against `filesTouched`/tool calls from the trace; narrative proofs presence-checked |
| Format shape | **Per-role Output templates** inside a shared wrapper |
| Announcement | `## Plan` must appear in the worker's **first assistant turn** |
| Coverage | All six roles, uniform wrapper + per-role Output |
| Enforcement site | `WorkerRunner.run` (covers both run modes); contract injected via `buildWorkerSystemPrompt` |

## 4. The contract (universal wrapper)

Injected into every worker's system prompt. The worker must announce its plan in its first turn, then produce a final message containing all three sections:

```
## Plan
<numbered list of what I will do — stated up front, before execution>

## Output
<role-specific format — section 5>

## Completion Checklist
- [x] <item> — proof: <concrete evidence>
- [x] <item> — proof: <concrete evidence>
```

Rules the worker is told (and that the validator enforces): announce `## Plan` in the FIRST turn; every checklist item must be checked `[x]`; every item must carry a `proof:` clause; when proof references a file/artifact you wrote, name its exact path so it can be verified.

## 5. Per-role Output templates

Canonical required `###` sub-sections per role (single source of truth: `ROLE_OUTPUT_SECTIONS` in `@stella/shared`):

| Role | Required `### ` sections |
|---|---|
| researcher | `Findings`, `Sources` |
| proposer | `Approach`, `Trade-offs`, `Risks` |
| red-teamer | `Attacks`, `Disagreements` |
| coder | `Files Changed`, `Notes` |
| test-writer | `Tests Added`, `How to run` |
| documenter | `Document` |

`ROLE_FILE_SECTION` (roles whose file list is cross-checked against reality): `coder → "Files Changed"`, `test-writer → "Tests Added"`. Each path listed there must be among the worker's actual `filesTouched`.

## 6. Validation rules

`validateWorkerOutput` returns `{ valid, errors }`. Output is **invalid** if any hold:
1. **No plan:** `firstAnnouncement` contains no `## Plan` heading with non-empty body. (For a single-turn worker, `firstAnnouncement` IS the final output, so its Plan counts. A worker that tool-calls immediately with empty first content has not announced → invalid.)
2. **No `## Output`** heading in the final output.
3. **Missing role section:** any heading in `ROLE_OUTPUT_SECTIONS[role]` absent (as `### <name>`).
4. **No `## Completion Checklist`**, or it has zero `- [ ]`/`- [x]` items.
5. **Unchecked item:** any checklist item is `- [ ]`.
6. **Proofless item:** any checklist item lacks a non-empty `proof:` clause.
7. **Unverified file claim (cross-check):** a path named in a proof clause or in the role's file section that is NOT present in `filesTouched` (matched by normalized path or basename).

**Path extraction (cross-check):** from proof/file-section text, extract path-like tokens — tokens containing `/` or a known code extension (`.ts .tsx .js .json .md .css .html …`), and values after `path:` / `wrote ` / `blackboard:`. Normalize (trim quotes/backticks, forward slashes). A claimed path is satisfied if some entry in `filesTouched` equals it or shares its basename. Non-path proofs (e.g. "gathered 4 sources") are presence-checked only (rule 6), never cross-checked. The validator is **pure and total** — it never throws; malformed input yields errors, not exceptions.

## 7. Enforcement flow (in `WorkerRunner.run`)

1. Run the tool-call loop to a terminal (no-tool-call) output; capture `firstAnnouncement` = content of the **first** assistant turn of the run.
2. If the run **escalated** (hit the iteration cap), return `valid:false` (no contract output) — do NOT spend a corrective retry.
3. Otherwise `validateWorkerOutput({ role, firstAnnouncement, finalOutput, filesTouched })`.
4. If **invalid** and this was attempt 1: append a corrective user turn and continue the same conversation for attempt 2. Attempt 2 reuses the loop with the iteration cap raised to allow up to a small fixed number of extra iterations (`CORRECTIVE_ITERATIONS = 5`), so a nearly-exhausted attempt 1 can still be corrected:
   > "Your final answer was rejected by the output-contract gate for these reasons:\n<errors>\nResend a final answer that satisfies the contract (do more work with tools if an item isn't actually done). Sections required: ## Plan, ## Output (with <role sections>), ## Completion Checklist (every item checked, each with a real `proof:`)."
5. Re-validate attempt 2. Return with the final verdict.

`WorkerRunResult` gains: `valid: boolean`, `validationErrors: string[]`, `corrected: boolean` (true if a corrective attempt ran). Each attempt's verdict is emitted as a `contract` trace event `{ attempt, valid, errors }`.

## 8. Interfaces

```ts
// @stella/shared
export const ROLE_OUTPUT_SECTIONS: Record<Role, string[]>;
export const ROLE_FILE_SECTION: Partial<Record<Role, string>>;

// packages/core/src/worker/contract.ts
export interface ContractInput {
  role: Role;
  firstAnnouncement: string;
  finalOutput: string;
  filesTouched: string[];
}
export interface ContractResult { valid: boolean; errors: string[]; }
export function validateWorkerOutput(input: ContractInput): ContractResult;

// packages/core/src/worker/runner.ts — WorkerRunResult additions
valid: boolean;
validationErrors: string[];
corrected: boolean;

// packages/thinking/src/inject.ts — BuildPromptOptions gains
contract?: boolean; // when true, inject the OUTPUT_CONTRACT + this role's ROLE_OUTPUT_SECTIONS template
```

## 9. Surfacing / integration

- `run_worker` footer (primitives) appends `· ⛔ INVALID(contract): <first error>` when `!valid`; the full `validationErrors` are appended to the returned output so the orchestrator reads them.
- The Claude-driven orchestrator treats `valid:false` like a red gate — rework or escalate before judging (consistent with gate-red-before-judge).
- Autonomous pipeline (`deepseek-orchestrator`/`pipeline`): check `valid` alongside `escalated` when deciding a stage outcome.

## 10. Error handling

- `validateWorkerOutput` is pure/total: any parse issue becomes an error string, never a throw.
- Contract trace events are best-effort (same discipline as the tracer).
- Escalated (iteration-cap) runs are `valid:false` with a single clear error; no corrective retry.
- A worker returning empty/synthesized fallback output → invalid (fails the wrapper checks), which triggers the corrective retry.

## 11. Testing

- **contract validator** (`contract.test.ts`): a fully-conformant output → valid; each invalid rule (no Plan, no Output, missing role section, no checklist, unchecked item, proofless item) → invalid with a matching error; **proof cross-check**: coder output claiming `src/a.ts` with `filesTouched=["src/a.ts"]` → valid; claiming `src/ghost.ts` not in `filesTouched` → invalid; narrative-only proof with no path → valid (presence-checked). Per-role section requirements.
- **runner** (`runner.test.ts` additions): MockLLM returns a non-conformant final then (after the corrective turn) a conformant one → `valid:true, corrected:true`, and the corrective user message was injected; non-conformant twice → `valid:false, corrected:true`; conformant first time → `valid:true, corrected:false`; escalated run → `valid:false` with no corrective attempt.
- **inject** (`inject.test.ts` additions): with `contract:true`, the system prompt contains the wrapper (`## Plan`/`## Completion Checklist`) and the role's `### ` sections; with `contract` absent, it does not.
- Full suite + all typechecks (incl. `apps/server` via its tsconfig) green.

## 12. Units / files

New: `packages/core/src/worker/contract.ts` (+ test). 
New: `packages/shared/src/output-contract.ts` (ROLE_OUTPUT_SECTIONS/ROLE_FILE_SECTION) + `index.ts` export.
Edit: `packages/thinking/src/constants.ts` (OUTPUT_CONTRACT prose) + `inject.ts` (inject contract); `packages/core/src/worker/runner.ts` (capture first turn, validate + corrective retry, result fields, trace event); `packages/core/src/index.ts` (export validator + types); `apps/server/src/primitives.ts` (footer). 
Note: `buildPrimitives`/`WorkerRunner` construction sets `contract:true` for real workers; the runner passes `contract:true` into `buildWorkerSystemPrompt`.

## 13. Implementation sequence

1. `@stella/shared`: `ROLE_OUTPUT_SECTIONS` + `ROLE_FILE_SECTION` (+ export). 
2. `packages/core/src/worker/contract.ts`: `validateWorkerOutput` (pure, fully unit-tested) — **delivers the gate logic standalone.**
3. `packages/thinking`: `OUTPUT_CONTRACT` constant + inject it (with the role's sections) when `contract:true`.
4. `packages/core/src/worker/runner.ts`: capture first announcement, inject `contract:true`, validate + one corrective retry, new result fields + `contract` trace event.
5. `apps/server/src/primitives.ts`: footer shows `⛔ INVALID(contract)`. 
6. Full verification: suite + typechecks + a real MCP `run_worker` smoke (MOCK mode) showing a non-conformant worker gets retried and flagged.

## 14. Open questions

None — resolved in brainstorming (invalid-handling, proof rigor, format shape, first-turn announcement, coverage).
