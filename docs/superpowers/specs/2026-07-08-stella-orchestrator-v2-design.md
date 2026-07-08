# stella-orchestrator-v2 — Design Spec

- **Date:** 2026-07-08
- **Status:** Draft for approval
- **Author:** Chloe (Claude) + Alecs
- **Location:** `C:\Users\Stella\stella-orchestrator-v2`
- **Supersedes (as lessons, not code):** `stella-orchestrator` (TS/UI), `orchestration-v0.3` (Claude-via-SKILL), `orchestration` (legacy Python). Greenfield — no fork.

> [!abstract] TL;DR
> A **server-only** (no UI) multi-agent software-development orchestrator in Node/TypeScript. The server is a set of **primitives** (DeepSeek worker runner, sandboxed tools, deterministic gate runner, blackboard, state) exposed over **MCP**. A swappable **driver** supplies the reasoning: in **primary mode** Claude Code (via a `SKILL.md`) is the architect/planner/test-strategist/reviewer + judge; in **autonomous mode** a `deepseek-v4-pro` CLI loop plays that same role. **Every DeepSeek worker** gets the full *how-claude-thinks* framework injected into its system prompt. Claude *decides & judges*; DeepSeek *generates*; deterministic gates *prove*.

---

## 1. Goals & non-goals

### Goals
1. Rebuild the orchestrator greenfield in **Node/TypeScript**, **server-only** (no UI).
2. **Primitives ⁄ driver split**: the server holds no reasoning; a driver on top orchestrates.
3. **Two drivers over identical primitives**: Claude Code (primary) and `deepseek-v4-pro` (autonomous). Swapping is a driver choice, not a rewrite.
4. Claude handles the **reasoning roles** (architect, planner, test-strategy, reviewer + judging); DeepSeek workers handle the **doing roles** (research, propose/red-team, code, test-write, document).
5. **Inject the full how-claude-thinks framework** into every DeepSeek worker's context.
6. **Deterministic control plane, intelligent data plane**: machine-checkable invariants (typecheck/lint/build/test, commit, security) are hard code gates, run *before* any subjective judgment.
7. Preserve the **`auto` / `delegated` / `gated`** mode model, asked before work starts.
8. Deterministic **MOCK** backend so the whole engine runs and is tested offline.

### Non-goals (v1)
- **No UI** of any kind (the defining constraint).
- **No research-assistant domain** — software-dev first. (Research pack is a later, additive pack.)
- **No Prisma/BullMQ/Postgres/Redis** in v1 — FileStorage + in-process only. (Prod adapters later.)
- **No HTTP MCP / remote multi-client** in v1 — stdio MCP for Claude Code + in-process core for the CLI driver. (HTTP transport later.)
- **No domain grimoire packs** in v1 — the how-claude-thinks injection is the universal base; packs are an additive layer later.
- **No Anthropic API dependency** — the Claude reasoning is supplied by Claude Code (subscription), not the API. (Confirms the long-standing "no Anthropic in the engine" stance; Claude enters as a *driver*, not a server dep.)

### Acceptance test (v1 is "done" when…)
Running a small real dev task ("add function X + tests to sample repo") in **delegated** mode, driven by Claude Code:
1. produces a populated `.blackboard/` (requirements, plan, contracts, reviews);
2. dispatches ≥1 parallel coder batch with namespace scope-locks respected;
3. runs deterministic gates (typecheck/lint/build/test) **before** the review step, visibly in the logs;
4. lands a passing change in the sample repo with the review's PASS verdict recorded;
5. the identical pipeline runs end-to-end on the **MOCK** backend in CI with no network and no DeepSeek key.

---

## 2. Architecture

```
DRIVER (reasoning + judging; orchestrates the pipeline)
  ├─ PRIMARY: Claude Code  ──(SKILL.md)──▶ calls primitives as MCP tools
  └─ AUTONOMOUS: deepseek-v4-pro ──▶ in-process CLI loop, same primitive calls
                      │
                      ▼  (identical primitive surface)
SERVER / CORE (headless, no reasoning)
  • WorkerRunner   — DeepSeek tool-call loop; system = rolePrompt + skills + tools + THINKING
  • ToolRegistry   — fs · shell · git · web · blackboard  (path-jailed to target repo)
  • GateRunner     — typecheck · lint · build · test        (deterministic)
  • Blackboard     — .blackboard/ in the target repo
  • StateStore     — runs · checkpoints · status/iterations  (FileStorage default)
  • DeepSeekClient — direct chat + tool-call; MOCK fallback when no key
                      │
                      ▼
TARGET REPO  (work + .blackboard/ live here)
```

**Key seam:** the *primitive surface* (worker/tool/gate/blackboard/state calls) is defined once in `packages/shared` (Zod) and consumed two ways — as **MCP tools** (Claude Code driver) and as **in-process functions** (deepseek CLI driver). No primitive is reasoning-aware.

---

## 3. Monorepo layout (pnpm workspaces + root tsc)

> **As-built note:** Turbo was dropped during Plan 1 — it can't locate the corepack-managed pnpm binary. `typecheck` runs via a single root `tsc`. See the plan's "As-built deviations" for the full list.

```
stella-orchestrator-v2/
├─ packages/
│  ├─ shared/     Zod schemas (roles, tools, pipeline, blackboard, gate results),
│  │              types, primitive port interfaces  (single source of truth)
│  ├─ thinking/   vendored how-claude-thinks (synced from vault) + compiler + injector
│  └─ core/       DeepSeekClient(+MOCK), WorkerRunner, ToolRegistry, GateRunner,
│                 Blackboard, StateStore, loop-detection/escalation
├─ apps/
│  └─ server/     MCP server (stdio) exposing primitives; deepseek-v4-pro CLI driver;
│                 env/config; run entrypoints
├─ skills/
│  └─ stella-orchestrator-v2/SKILL.md   the Claude Code driver (primary mode)
├─ sample-target/ tiny repo used by integration tests
├─ docs/superpowers/specs/  this spec
├─ .env           DEEPSEEK_API_KEY, GIT identity, model knobs, mode defaults, STORAGE_DRIVER
└─ package.json / tsconfig.base.json / tsconfig.json (root, for typecheck)
```

- **Tooling:** TypeScript (strict; no `any` in public contracts — legacy lesson), `pnpm` via `corepack`, `tsx` for run, `vitest` for tests.
- **Schema-first:** Zod in `shared` generates types, MCP tool schemas, and DeepSeek tool-call schemas from one definition.

---

## 4. Framework injection (the distinctive feature)

- **Source of truth:** the Obsidian vault `~/notes/wiki/how-claude-thinks/` stays canonical.
- **Vendoring:** `pnpm sync:thinking` copies the 14 pages into `packages/thinking/vault/` and compiles them → `packages/thinking/dist/thinking-context.md`. The server reads the **vendored** copy at runtime (portable, reproducible, no `~/notes` runtime dependency). A CI check flags drift between vault and vendored copy.
- **Compilation:** strip YAML frontmatter; flatten `[[wikilinks]]` → plain page names; order = **Heuristics-Index first** (dense, actionable one-liners), then `The-Substrate` … `Non-Dev-Problems`. Prepend a short **worker-addressed preamble**: *"You are a worker agent in a multi-agent system. Below is your reasoning operating manual — adopt these disciplines as your own. Where it says 'I', read 'you'."*
- **Injection:** every worker's system prompt = `preamble + [optional role-emphasis] + full thinking-context + rolePrompt + skills`.
  - **Uniform full** (default, per request): the entire framework in every worker.
  - **Role-emphasis** (default on, cheap to disable): a 3–5 line header pointing the role at its most load-bearing pages (architect→Scoping/Scaling-Up-and-Down; planner→Decomposition; coder→Verification/Debugging; test-writer→Verification/Failure-Modes; red-teamer→Drawing-Conclusions/Failure-Modes; researcher→Information-and-Evidence). Reorders emphasis only; drops nothing.
- **Cost/caching:** ~15–20k tokens/worker (estimate). Within the 1M budget by design. Marked as a cacheable static prefix (DeepSeek prompt-cache if available) so it isn't re-billed every tool-call turn.
- **Autonomous driver:** the `deepseek-v4-pro` orchestrator **also** receives the framework (it is playing the reasoning role).

---

## 5. Workers, tools, skills

**Worker definition** (`shared`): `{ role, initialPrompt, skills[], tools[], model }`, where `model` = `deepseek-v4-pro`, thinking enabled, `reasoning_effort` max, large output budget (per prior projects). Verbose prompts (DeepSeek needs handholding — v0.3 lesson).

**DeepSeek doing-roles:** `researcher`, `proposer`, `red-teamer`, `coder`, `test-writer`, `documenter`. *(architect / planner / test-strategy / reviewer are the DRIVER, not workers.)*

**Tools** (all path-jailed to the target repo + `.blackboard/`):
| Tool | Ops | Guardrails |
|---|---|---|
| `fs` | read · write · edit · list | path-jail; no writes outside repo/blackboard |
| `shell` | run | command allowlist + timeout; irreversible ops need confirmation (mode-dependent) |
| `git` | status · diff · add · commit | identity from config (Stella / you@example.com); no force-push |
| `web` | search · fetch | model-knowledge fallback when search key missing/errs (TS lesson) |
| `blackboard` | read · write | structured; auto-mirrors outputs by run/role id |

**Skills** = named markdown capability packs, optionally tool-bound, attached per role. v1 set: `namespace-scope-lock` (coders touch only files named in their instruction; deps documented to blackboard, not by editing shared manifests — legacy lesson), `test-writing`, `research-method`. Extensible: drop a markdown file + registry entry.

**Parallelism & caps:** `run_workers_parallel([{role, instruction}])` with auto-suffixed blackboard namespaces (`-p1/-p2`) to avoid collisions; shared-infra units scheduled first (Batch 1) before parallel fan-out. Caps: `WORKER_TOOL_ITERATIONS` (per-worker tool calls), `WORKER_MAX_CALLS` (driver invocations of a role → escalation on exceed), `WORKER_CONCURRENCY`.

---

## 6. Pipeline & modes

**Dev pipeline** (driver-executed; Claude steps in **bold**):
1. **Research** — `researcher ×N` gather repo + web context → `.blackboard/research/`.
2. **Architect (Claude)** — design decision → `requirements.md` + `contracts/manifest.md` (exact signatures + 2–4 acceptance criteria — legacy lesson).
3. **Design council** — *only when the design is non-trivial* (altitude calibration): `proposer ×2` + `red-teamer`, bounded 1–2 rounds, write candidates + **disagreements**; escalate the *disagreement* → **Claude adjudicates**. (Homogeneous agreement = correlated error — v0.3 lesson.)
4. **Plan (Claude)** — decompose into risk-ordered, namespace-safe work units → `task.md`/`work-plan`.
5. **Test-strategy (Claude)** — acceptance criteria + test plan per unit.
6. **Implement** — `coder ×N` (scope-locked) + `test-writer` → code + tests.
7. **Deterministic gates** — typecheck → lint → build → test. Fail → structured feedback → send-back to coder (bounded retries → escalation).
8. **Review (Claude, post-gates only)** — judge intent/contract conformance (the subjective remainder). `REWORK` → send-back; `PASS` → continue.
9. **Document** — `documenter`.
10. **Commit** — mode-gated; `git` tool.

**Modes** (asked first — v0.3 lesson):
- `auto` — no human gates; the driver still judges every step.
- `delegated` (**default**) — driver decides; **escalates** on major trade-offs / ambiguity / repeated `max_retry` / security / irreversible actions.
- `gated` — human gate at each configured stage (gate aliases: analysis, design, plan, test-plan, coder, review, commit, docs).

In **primary mode**, gates/escalations surface through Claude Code to the user. In **autonomous mode**, `auto` proceeds; `gated`/escalation writes a pause state to `status.json` for later resume.

---

## 7. Blackboard & state

- **`.blackboard/`** (in target repo): `requirements.md`, `plan.md`, `task.md`, `contracts/manifest.md`, `research/*.md`, `reviews/*.md`, `agent-memory/<role>.md`, `logs/`, `status.json` (iterations, escalation flags).
- **Blackboard = shared memory:** workers read/write via the `blackboard` tool; every completed step's output is mirrored by run + role id so downstream steps read it wiring-independently (TS lesson).
- **StateStore:** runs + checkpoints persisted via **FileStorage** (JSON at `.data/`, survives restart). `STORAGE_DRIVER=file`(default)|`memory`. Checkpoint after each pipeline stage → resumable.
- **Episodic memory:** each worker appends `agent-memory/<role>.md`; injected into that role's later runs (legacy lesson).

---

## 8. Gates & verification (deterministic control plane)

- **GateRunner** auto-detects project scripts (package.json/tsconfig/etc.) and runs typecheck · lint · build · test. Results → blackboard as structured pass/fail + output.
- **Order is load-bearing:** gates run **before** the Claude review. The machine owns what a machine can check; Claude judges only the remainder. (Verification-and-Doneness, in code.)
- **Irreversible/security ops** (`rm -rf`, force-push, network mutations, deletes) are hard-gated: allowed only after confirmation in `delegated`/`gated`; the driver must engineer reversibility (backup/branch) first. (Handling-Uncertainty's reversibility dial, enforced.)
- **Send-back feedback is structured** (which gate, which file, the failing output) so the coder's retry is targeted, not blind.

---

## 9. Testing strategy (building v2 itself)

- **TDD** on the **MOCK** DeepSeek backend (deterministic, offline) — the key enabler for testing an LLM system.
- **Unit:** ToolRegistry path-jailing, GateRunner detection+ordering, Blackboard mirroring, WorkerRunner tool-call loop, loop-detection/escalation, thinking-compiler output.
- **Integration:** one full pipeline run against `sample-target/` on the MOCK backend — asserts blackboard artifacts exist, gate-before-review ordering, send-back on gate failure, escalation on cap exceed.
- **Contract:** MCP tool schemas validated against the `shared` Zod definitions.
- **CI:** the MOCK integration run is the green-bar gate; no network, no keys.

---

## 10. Open decisions (defaults chosen; veto to change)

| # | Decision | Default | Alt |
|---|---|---|---|
| D1 | Project location | `C:\Users\Stella\stella-orchestrator-v2` | elsewhere |
| D2 | Framework source | vendored copy synced from vault | read vault at runtime |
| D3 | Injection | uniform full + role-emphasis header | uniform full only |
| D4 | MCP transport | stdio (local, Claude Code) | HTTP (remote) — later |
| D5 | Domain | software-dev only (v1) | + research pack — later |
| D6 | Storage | FileStorage (file/memory) | Prisma/BullMQ — later |
| D7 | Git of v2 repo | `git init` + commit spec **on your say-so** | leave untracked |

---

## 11. Build sequence (feeds the implementation plan)

1. Monorepo skeleton + `shared` Zod primitive surface + MOCK DeepSeekClient.
2. `packages/thinking` sync+compile+injector (testable in isolation).
3. `core`: ToolRegistry (path-jailed) → Blackboard → GateRunner → WorkerRunner → StateStore → loop-detection.
4. `apps/server`: MCP server exposing primitives (stdio).
5. `skills/…/SKILL.md`: the Claude Code driver (pipeline, modes, council, gates-before-judge, escalation).
6. `apps/server`: deepseek-v4-pro autonomous CLI driver over the same core.
7. `sample-target/` + MOCK integration test → CI green.
8. Live smoke test (real DeepSeek key) on a tiny real task.

*Risk-first note:* steps 2–4 retire the most uncertainty (injection + primitive surface + gate ordering); the drivers (5–6) sit on proven primitives.
