# stella-orchestrator-v2 — Plan 2: Core Engine Implementation Plan

> **For agentic workers:** Executed inline with TDD. Each task ends green (vitest) + typechecks (root `tsc`). Granular conventional commits. LLM-dependent code is tested against a deterministic MOCK — no network.

**Goal:** Build `@stella/core` — the reasoning-free primitives an orchestration driver stands on: an LLM client (+MOCK), path-jailed tools, a blackboard, a deterministic gate runner, a worker tool-call loop that injects the thinking framework, and persistent run state with loop-detection.

**Architecture:** One package `packages/core`, layered `llm/ → tools/ → blackboard/ → gates/ → worker/ → state/`. Everything is constructor-injected (no globals) so each unit is testable in isolation against MOCK. Consumes `@stella/shared` (schemas) and `@stella/thinking` (prompt injection).

**Tech Stack:** TypeScript (strict ESM), vitest, Node built-ins only (no runtime deps beyond workspace packages + zod).

## Global Constraints

- Node ≥ 20, ESM. `corepack pnpm` for all commands (pnpm not on PATH).
- Strict TS; no `any` in public contracts. Root `tsc --noEmit` is the typecheck gate.
- Every LLM-touching unit is tested with `MockLLMClient` — deterministic, offline, no `DEEPSEEK_API_KEY`.
- Tools are **path-jailed** to a `root` (the target repo). Escaping the jail is an error, always.
- Granular commits, conventional style.

## File structure (created by this plan)

```
packages/core/
├─ package.json                @stella/core (deps: @stella/shared, @stella/thinking, zod)
├─ tsconfig.json
└─ src/
   ├─ index.ts                 barrel
   ├─ llm/
   │  ├─ types.ts              ChatMessage, LLMToolSchema, LLMToolCall, LLMResponse, LLMClient
   │  ├─ mock.ts               MockLLMClient (scripted, deterministic)
   │  └─ deepseek.ts           DeepSeekClient (real API; shape only, MOCK-tested path)
   ├─ tools/
   │  ├─ types.ts              Tool, ToolContext
   │  ├─ pathjail.ts           resolveInJail(root, p)
   │  ├─ fs-tool.ts            read/write/edit/list (jailed)
   │  ├─ shell-tool.ts         run (allowlist + timeout, cwd=root)
   │  ├─ git-tool.ts           status/diff/add/commit (via execFile git)
   │  ├─ blackboard-tool.ts    read/write/list wrapping Blackboard
   │  └─ registry.ts           ToolRegistry (register, list schemas, dispatch)
   ├─ blackboard/
   │  └─ store.ts              Blackboard (jailed file store under .blackboard/)
   ├─ gates/
   │  └─ runner.ts             GateRunner (detect + ordered typecheck/lint/build/test)
   ├─ worker/
   │  └─ runner.ts             WorkerRunner (tool-call loop + thinking injection + caps)
   └─ state/
      ├─ store.ts              StateStore (FileStorage: save/load RunState)
      └─ escalation.ts         IterationTracker (per-role caps → escalate)
```

---

### Task 1: `@stella/core` skeleton + LLM types + LLMClient interface

**Files:** `packages/core/package.json`, `tsconfig.json`, `src/llm/types.ts`, `src/llm/types.test.ts`

**Interfaces (produced):**
```ts
export type ChatRole = "system" | "user" | "assistant" | "tool";
export interface ChatMessage { role: ChatRole; content: string; toolCallId?: string; toolCalls?: LLMToolCall[]; }
export interface LLMToolSchema { name: string; description: string; parameters: Record<string, unknown>; }
export interface LLMToolCall { id: string; name: string; arguments: Record<string, unknown>; }
export interface LLMResponse { content: string; toolCalls: LLMToolCall[]; reasoning?: string; }
export interface ChatRequest { system?: string; messages: ChatMessage[]; tools?: LLMToolSchema[]; }
export interface LLMClient { chat(req: ChatRequest): Promise<LLMResponse>; }
```
Test: a hand-built `LLMResponse` object satisfies the type and round-trips (compile-level + a trivial runtime assert).

**Verify:** `corepack pnpm test` (new file green), `corepack pnpm typecheck`. **Commit:** `feat(core): package skeleton + LLM client types`.

---

### Task 2: MockLLMClient (deterministic, scripted)

**Files:** `src/llm/mock.ts`, `src/llm/mock.test.ts`

**Produces:** `class MockLLMClient implements LLMClient` constructed with `script: LLMResponse[]`. Each `chat()` shifts the next scripted response; when exhausted returns `{ content: "", toolCalls: [] }` (terminal). Records every `ChatRequest` in `.calls` for assertions.

**Tests:** returns scripted responses in order; records calls; exhausted → terminal empty response.

**Commit:** `feat(core): deterministic MockLLMClient`.

---

### Task 3: path-jail + fs tool

**Files:** `src/tools/pathjail.ts`, `src/tools/types.ts`, `src/tools/fs-tool.ts`, tests for pathjail + fs-tool.

**Produces:**
```ts
export function resolveInJail(root: string, p: string): string; // throws if escapes
export interface ToolContext { root: string; blackboard?: Blackboard; }
export interface Tool { name: string; description: string; parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>; }
export const fsTool: Tool; // ops: read {path} | write {path,content} | edit {path,old,new} | list {path?}
```
pathjail sketch:
```ts
const abs = path.resolve(root, p);
const rel = path.relative(root, abs);
if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`path escapes jail: ${p}`);
return abs;
```
**Tests:** pathjail allows nested, rejects `../outside` and absolute-outside; fs write→read round-trip in a temp jail; fs read outside jail → `ToolResult.ok=false`.

**Commit:** `feat(core): path-jail + fs tool`.

---

### Task 4: Blackboard store + blackboard tool

**Files:** `src/blackboard/store.ts`, `src/tools/blackboard-tool.ts`, tests.

**Produces:** `class Blackboard { constructor(root); write(rel, content, byRole); read(rel); list(): string[] }` — all under `<root>/.blackboard/`, path-jailed. `blackboardTool: Tool` wrapping it (ops read/write/list).

**Tests:** write then read; list returns written entries; jail enforced; tool dispatches to store.

**Commit:** `feat(core): blackboard store + tool`.

---

### Task 5: shell tool + git tool

**Files:** `src/tools/shell-tool.ts`, `src/tools/git-tool.ts`, tests.

**Produces:** `shellTool` — runs `{ command: string, timeoutMs? }` via `execFile` through the shell with `cwd = ctx.root`, default timeout 60s, captures stdout+stderr into `ToolResult.output`, non-zero exit → `ok=false`. Optional allowlist of leading tokens (default permissive; configurable). `gitTool` — ops status/diff/add/commit via `execFile("git", [...], {cwd: root})`.

**Tests:** shell runs `node -e "console.log('hi')"` → output contains "hi", ok=true; a failing command → ok=false; git status in a temp repo → ok=true.

**Commit:** `feat(core): shell + git tools`.

---

### Task 6: ToolRegistry

**Files:** `src/tools/registry.ts`, test.

**Produces:** `class ToolRegistry { register(tool); list(): LLMToolSchema[]; has(name); dispatch(call: ToolCall, ctx): Promise<ToolResult> }`. Unknown tool → `ToolResult` with ok=false, error. `list()` maps registered tools → `{name, description, parameters}`.

**Tests:** register + dispatch fs write; list returns schemas; unknown tool → ok=false.

**Commit:** `feat(core): tool registry`.

---

### Task 7: GateRunner

**Files:** `src/gates/runner.ts`, test.

**Produces:** `class GateRunner { constructor(root); detect(): GateKind[]; run(kinds?): Promise<GateResult[]> }`. `detect()` reads `<root>/package.json` scripts and presence of tsconfig to decide available gates. `run()` executes gates in canonical order `[typecheck, lint, build, test]` via the package's own script (`pnpm <script>` or `npm run`), each → `GateResult{kind, passed, output}`.

**Tests:** against a temp fake project whose package.json scripts are `exit 0` / `exit 1` shells — assert detect() finds them and run() reports passed/failed correctly and **in order**.

**Commit:** `feat(core): deterministic gate runner`.

---

### Task 8: WorkerRunner (the tool-call loop)

**Files:** `src/worker/runner.ts`, test.

**Produces:**
```ts
export interface WorkerRunResult { output: string; iterations: number; escalated: boolean; toolCalls: LLMToolCall[]; }
export class WorkerRunner {
  constructor(deps: { llm: LLMClient; registry: ToolRegistry; vaultDir: string; maxIterations?: number });
  run(worker: WorkerDef, instruction: string, ctx: ToolContext): Promise<WorkerRunResult>;
}
```
Loop: build system prompt via `buildWorkerSystemPrompt({role, rolePrompt: worker.initialPrompt, vaultDir, skills: worker.skills})`; messages start `[{role:"user", content: instruction}]`; each turn call `llm.chat({system, messages, tools: registry.list()})`; if `toolCalls` empty → done; else dispatch each via registry, append assistant + tool messages, continue; cap at `maxIterations` → `escalated=true`.

**Tests (MOCK):** script = [tool-call fs.write, then terminal text]; assert the file was written (through registry+fs tool in a temp jail), loop ended, `output` = terminal text, `iterations`=2. Cap test: script always returns a tool call → `escalated=true` at maxIterations.

**Commit:** `feat(core): worker tool-call loop with thinking injection`.

---

### Task 9: StateStore + IterationTracker

**Files:** `src/state/store.ts`, `src/state/escalation.ts`, tests.

**Produces:** `class StateStore { constructor(dataDir); save(state: RunState); load(runId): RunState | null }` — JSON per run under `<dataDir>/<runId>.json`, validated with `RunStateSchema`. `class IterationTracker { incr(role): number; get(role): number; shouldEscalate(role, cap): boolean }`.

**Tests:** save→load round-trips through `RunStateSchema`; load missing → null; tracker increments and escalates at cap.

**Commit:** `feat(core): state store + iteration tracker`.

---

### Task 10: core barrel + engine smoke (integration)

**Files:** `src/index.ts`, `src/engine.smoke.test.ts`

**Produces:** barrel exporting the public surface. Smoke test: a `WorkerRunner` with `MockLLMClient` scripted to write a file to the blackboard then finish, wired through a real `ToolRegistry` (fs + blackboard tools) in a temp jail — asserts the artifact exists and the run reports done. This is the "one worker end-to-end on MOCK" deliverable.

**Commit:** `feat(core): barrel + end-to-end MOCK engine smoke`.

---

## Self-review checklist (run after writing)
- Spec coverage: DeepSeek client(+MOCK) ✓ tools(fs/shell/git/blackboard) ✓ blackboard ✓ gates ✓ worker-runner ✓ state+escalation ✓. (web tool → Plan 3 with the server; noted.)
- No placeholders; every unit tested against MOCK/temp dirs.
- Type consistency: `Tool.execute`, `ToolContext`, `LLMClient.chat`, `WorkerRunResult` identical across tasks.

## Deviation from spec (noted)
- **web tool deferred to Plan 3** (needs the fallback/network design that pairs with the server); Plan 2 ships fs/shell/git/blackboard.

## Next
- **Plan 3 — Server & drivers:** MCP server exposing these primitives; SKILL.md Claude-Code driver; deepseek-v4-pro CLI driver; web tool; sample-target + full integration test; live smoke.
