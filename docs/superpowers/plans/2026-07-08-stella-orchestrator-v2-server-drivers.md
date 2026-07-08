# stella-orchestrator-v2 — Plan 3: Server & Drivers Implementation Plan

> **For agentic workers:** Executed inline with TDD where a deterministic test exists. Network/LLM code is tested with an **injected fetch/client** (no live calls). Parts that need live verification (MCP stdio round-trip, real DeepSeek) are built correctly and flagged — the user runs those with a key.

**Goal:** Complete the system — a real `DeepSeekClient`, the `web` tool, a driver-agnostic **pipeline engine** (the SDLC stages, modes, design-council, gates-before-review, escalation) with an `Orchestrator` seam, a `deepseek-v4-pro` **CLI driver** (autonomous mode), an **MCP server** exposing the primitives (Claude-Code mode), the **SKILL.md** that turns Claude Code into the driver, and a `sample-target` + full MOCK integration test.

**Architecture:** Primitives (Plan 2) stay reasoning-free. The **pipeline engine** (new, in `core`) encodes stage order + gate/review discipline and calls an injected `Orchestrator` for the reasoning steps and `WorkerRunner` for the doing steps. Two orchestrators: `DeepSeekOrchestrator` (autonomous CLI) and — for Claude mode — the human-readable `SKILL.md` that has Claude Code drive the same primitives over MCP.

**Tech Stack:** TypeScript ESM, vitest, `@modelcontextprotocol/sdk` (MCP server), Node built-ins.

## Global Constraints
- Node ≥ 20, ESM, `corepack pnpm`, strict TS, no `any` in public contracts, root `tsc` typecheck.
- No live network in tests — inject `fetch`/clients.
- Granular conventional commits.

## File structure
```
packages/core/src/
├─ llm/deepseek.ts              DeepSeekClient (real LLMClient via fetch)
├─ tools/web-tool.ts            web search/fetch (injected fetch + fallback)
└─ orchestration/
   ├─ orchestrator.ts           Orchestrator interface + StageContext
   ├─ pipeline.ts               runPipeline(): stages, modes, gates-before-review, escalation
   └─ deepseek-orchestrator.ts  Orchestrator backed by DeepSeekClient
apps/server/
├─ package.json                 @stella/server (deps: core, MCP sdk)
├─ tsconfig.json
├─ src/
│  ├─ primitives.ts             buildPrimitives(root): registry+blackboard+gates wiring
│  ├─ mcp.ts                    MCP server exposing primitives as tools (stdio)
│  └─ cli.ts                    autonomous deepseek-v4-pro driver entrypoint
sample-target/                  tiny repo used by the integration test
skills/stella-orchestrator-v2/SKILL.md   Claude-Code driver (primary mode)
```

---

### Task 1: DeepSeekClient (real LLMClient)
**Files:** `packages/core/src/llm/deepseek.ts`, `deepseek.test.ts`
**Produces:** `class DeepSeekClient implements LLMClient` — constructor `{ apiKey, model, baseUrl?, fetchImpl?, thinking?, reasoningEffort? }`. `chat(req)` POSTs the OpenAI-compatible `/chat/completions` payload (system+messages+tools), maps the response `choices[0].message` → `LLMResponse` (content, `tool_calls`→`LLMToolCall[]`, `reasoning_content`→reasoning).
**Test:** inject a fake `fetchImpl` returning a canned completion with a tool call → assert the request body shape (model, messages, tools) and the mapped `LLMResponse`.
**Commit:** `feat(core): DeepSeekClient (OpenAI-compatible, injectable fetch)`.

### Task 2: web tool
**Files:** `packages/core/src/tools/web-tool.ts`, `web-tool.test.ts`
**Produces:** `webTool: Tool` ops `fetch {url}` and `search {query}`; constructed via `makeWebTool({ fetchImpl?, searchImpl? })` so tests inject. Fallback: if no search impl, `search` returns a "search unavailable" note (per TS lesson — model-knowledge fallback).
**Test:** injected fetch returns HTML → ok + body; missing searchImpl → graceful note.
**Commit:** `feat(core): web tool with injectable fetch/search + fallback`.

### Task 3: Orchestrator seam + pipeline engine
**Files:** `packages/core/src/orchestration/orchestrator.ts`, `pipeline.ts`, `pipeline.test.ts`
**Produces:**
```ts
export interface StageContext { root: string; blackboard: Blackboard; instruction: string; mode: Mode; }
export interface Orchestrator {
  reason(stage: "architect"|"plan"|"test-strategy"|"review", ctx: StageContext, priorOutputs: Record<string,string>): Promise<string>;
  judge(ctx: StageContext, gateResults: GateResult[], priorOutputs: Record<string,string>): Promise<{ verdict: "PASS"|"REWORK"; notes: string }>;
}
export interface PipelineDeps { orchestrator: Orchestrator; workers: WorkerRunner; gates: GateRunner; registry: ToolRegistry;
  roster: Record<string, WorkerDef>; vaultDir: string; maxReviewCycles?: number; }
export async function runPipeline(deps, ctx): Promise<{ stages: string[]; verdict: string; escalated: boolean }>;
```
Pipeline order: research(worker) → **architect(reason)** → **plan(reason)** → **test-strategy(reason)** → implement(coder worker)+test-writer → **gates.run()** → **judge()** (only after gates) → REWORK loops back to implement (bounded `maxReviewCycles` → escalate) → document(worker). Each stage's output is written to the blackboard.
**Test (MOCK):** a `MockOrchestrator` (canned reason/judge) + `MockLLMClient` workers + injected `GateRunner.runScript` → assert stage order, that **gates run before judge**, REWORK loops then escalates, and blackboard artifacts exist.
**Commit:** `feat(core): orchestrator seam + pipeline engine (gates before judge)`.

### Task 4: DeepSeekOrchestrator
**Files:** `packages/core/src/orchestration/deepseek-orchestrator.ts`, test
**Produces:** `class DeepSeekOrchestrator implements Orchestrator` — uses a `DeepSeekClient` (injected, so tests pass a `MockLLMClient`) to produce stage reasoning + judge verdicts (parse `PASS`/`REWORK` from the reply, tolerant of fences).
**Test:** MockLLMClient scripted "PASS"/"REWORK" → judge maps correctly; reason returns the model content.
**Commit:** `feat(core): DeepSeek-backed orchestrator`.

### Task 5: core barrel update + orchestration exports
**Files:** edit `packages/core/src/index.ts`
Export DeepSeekClient, webTool/makeWebTool, Orchestrator types, runPipeline, DeepSeekOrchestrator. Typecheck.
**Commit:** `feat(core): export deepseek client, web tool, orchestration`.

### Task 6: apps/server primitives + MCP server
**Files:** `apps/server/package.json`, `tsconfig.json`, `src/primitives.ts`, `src/mcp.ts`, `primitives.test.ts`
**Produces:** `buildPrimitives(root, vaultDir)` → wires ToolRegistry(fs/shell/git/web/blackboard) + Blackboard + GateRunner + WorkerRunner. `mcp.ts` registers MCP tools (`run_worker`, `blackboard_read/write/list`, `run_gates`) that call the primitives. **Verify the MCP SDK API by reading the installed package before writing** (don't guess the API).
**Test:** `primitives.test.ts` exercises `buildPrimitives` handlers directly (not over stdio) on a temp root with MOCK llm. MCP stdio round-trip is **flagged for live verification**.
**Commit:** `feat(server): primitives wiring + MCP server (stdio)`.

### Task 7: deepseek-v4-pro CLI driver (autonomous mode)
**Files:** `apps/server/src/cli.ts`
**Produces:** a CLI entrypoint: parse `--repo <path> --mode <auto|delegated|gated> "<task>"`, build primitives, construct `DeepSeekOrchestrator` from env `DEEPSEEK_API_KEY`/`DEEPSEEK_MODEL` (or MOCK when absent), run `runPipeline`, print the result. `--mode`/roster from config.
**Test:** invoke the CLI's exported `main({...})` with a MOCK client + temp repo → completes on MOCK. (Full live run flagged.)
**Commit:** `feat(server): autonomous deepseek CLI driver`.

### Task 8: SKILL.md (Claude-Code driver) + sample-target + integration
**Files:** `skills/stella-orchestrator-v2/SKILL.md`, `sample-target/*`, `apps/server/src/integration.test.ts`
**Produces:** SKILL.md documenting how Claude Code drives the MCP primitives through the pipeline (modes asked first, design-council on hard calls, gates before judge, escalation). `sample-target/` = tiny repo (package.json + a stub). Integration test: full `runPipeline` with MOCK orchestrator + MOCK workers against `sample-target` → asserts a populated `.blackboard/` and a PASS verdict.
**Commit:** `feat(server): Claude-Code SKILL + sample-target + MOCK integration`.

---

## Testable now vs live-only
- **Testable (MOCK/injected):** DeepSeekClient mapping, web tool, pipeline engine, DeepSeek orchestrator, primitives handlers, CLI `main`, full integration. 
- **Live-only (flagged, needs key/client):** MCP stdio round-trip with a real MCP client; a real DeepSeek pipeline run. The code is built; these are runtime smokes for the user.
