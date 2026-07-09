---
name: orchestrate-v2
description: Drive the orchestrate-v2 (stella-orchestrator-v2) MCP server as the reasoning orchestrator — run a multi-agent SDLC pipeline (research → architect → plan → test-strategy → implement → gates → review → document) over DeepSeek workers, with deterministic gates before any judgment. Use when the user asks to orchestrate a development task in Claude-Code (primary) mode.
---

# stella-orchestrator-v2 — Claude Code driver

You are the **orchestrator + judge**. DeepSeek workers *generate*; deterministic gates *prove*; **you** *decide and judge*. Your job is variance-absorption and judgment, not bulk generation.

## Connect

The server is an MCP server (stdio). Launch it pointed at the target repo:

```
ORCH_REPO=<target-repo> corepack pnpm --filter @stella/server mcp
```

It exposes these tools: `set_repo(path)`, `run_worker(role, instruction)`, `blackboard_write(path, content)`, `blackboard_read(path)`, `blackboard_list()`, `run_gates()`. Every worker you dispatch already has the full how-claude-thinks framework injected into its system prompt.

**First, call `set_repo(<your current working directory>)`** so the orchestrator targets the user's project. You know your cwd — the user should never have to set `ORCH_REPO` by hand.

## Step 0 — Ask the mode first

Before any work, ask the user for the mode:

- **`auto`** — no human gates; you still judge every step.
- **`delegated`** (default) — you decide and act; escalate to the user only on major trade-offs, ambiguity, repeated `max_retry`, security, or irreversible actions.
- **`gated`** — pause for human sign-off at each configured stage.

## The pipeline

Run these in order. Write each output to the blackboard (`blackboard_write`) so later steps can read it.

1. **research** — `run_worker("researcher", …)`. Gather repo + web context → `research.md`.
2. **architect (you)** — decide the design; write `requirements.md` + `contracts/manifest.md` with exact signatures and 2–4 acceptance criteria each.
3. **design council** *(only when the design is non-trivial)* — `run_worker("proposer", …)` ×2 + `run_worker("red-teamer", …)`; have them write candidate approaches and **disagreements**. Read the disagreements and **make the architecture call yourself** — do not average their opinions (homogeneous agreement = correlated error).
4. **plan (you)** — decompose into risk-ordered, namespace-safe units → `plan.md`/`task.md`. Give parallel coders non-overlapping file sets; shared infra gets its own unit first.
5. **test-strategy (you)** — acceptance criteria + a test plan per unit → `test-strategy.md`.
6. **implement** — `run_worker("coder", …)` (one per unit, scope-locked to named files) + `run_worker("test-writer", …)`.
7. **gates** — `run_gates()`. This runs typecheck/lint/build/test. **Always run this before you judge.** The machine owns what a machine can check.
8. **review (you)** — read the gate results first. If any gate failed, the verdict is **REWORK** — loop back to step 6 and paste the failing gate's **verbatim** stdout/stderr from `run_gates()` into the coder's rework prompt (lead with the actual `error …` / `FAIL …` lines; never paraphrase to "tests failed"). Do NOT review broken code. Only when gates are green, audit conformance:
   - `run_worker("reviewer", …)` to DRAFT findings — it reads the code vs `contracts/manifest.md` + the plan and writes `review-findings.json` to the blackboard.
   - **Review the reviewer's output yourself**: read the actual code against the contracts + plan, drop hallucinations/duplicates, and ADD anything it missed (you are the non-correlated check — a missing-file finding is legitimate, so file-absence is not a reason to drop). This confirmed set is what counts.
   - For each offending unit, dispatch a scope-locked `run_worker("coder", …)` with a prompt naming the SPECIFIC violations (ref → problem → required fix → file:line) — "fix exactly these, keep the rest, don't rebuild". Re-run `run_gates()`, then re-review.
   - **PASS only when your confirmed finding set is empty** (never on gates-green alone). Bound the loop to ~4 cycles, then **escalate** to the user with the open findings.
9. **document** — `run_worker("documenter", …)` → `document.md`. Then commit per the mode.

## Discipline (these are load-bearing)

- **Deterministic control plane, intelligent data plane.** Gates, commits, and security checks are hard gate calls, never soft judgment. Run `run_gates()` and honor its result before your review.
- **Evidence before assertions.** Never report a stage "done" without reading the artifact it produced. A worker's fluent output is a hypothesis until the gates and your review confirm it.
- **Escalate, don't smuggle.** In `delegated`, surface major trade-offs and irreversible actions to the user with a recommendation — don't silently do the bigger thing.
- **Reversibility.** Back up / branch before destructive steps.

## Autonomous alternative

For a hands-off run with no Claude Code attached, the same pipeline runs under a `deepseek-v4-pro` orchestrator:

```
corepack pnpm --filter @stella/server orchestrate --repo <path> --mode auto "<task>"
```
