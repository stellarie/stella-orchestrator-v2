# Worker Persistence & Visibility — Design

- **Status:** approved (design), pending implementation plan
- **Date:** 2026-07-08
- **Repo:** stella-orchestrator-v2
- **Scope:** one combined spec covering worker output capture, per-agent logs, thinking traces, and a global + in-project memory system.

## 1. Problem (evidence-backed)

1. **Workers sometimes return no output.** `WorkerRunner.run` returns the model's text only from the terminating turn that makes no tool calls (`packages/core/src/worker/runner.ts:46-47`). DeepSeek workers that finish their work *with* tool calls often emit a final turn with empty `content` → `output: ""`. Confirmed in `.logs/orchestrate.log`: the test-writer fired ~24 `fs`/`shell` calls, then returned nothing. Additionally, `runWorker` (`apps/server/src/primitives.ts:88-89`) discards `iterations`/`escalated`/`toolCalls`, so the MCP result carries only that (possibly empty) string — the orchestrator is blind.
2. **Logs are coarse.** `.env` sets `ORCH_LOG_FILE`, so events already stream to `.logs/orchestrate.log` (+ stderr) via `apps/server/src/log.ts`. But lines are event-only (`[mcp] tool: test-writer:fs`) — no worker output, reasoning, tool args/results, per-agent separation, or timings.
3. **Thinking is captured then discarded.** `DeepSeekClient.chat` requests `thinking:{enabled}` and maps `reasoning_content` → `LLMResponse.reasoning` (`packages/core/src/llm/deepseek.ts:103`), but `WorkerRunner` never reads `res.reasoning`.
4. **No memory.** The blackboard (`.blackboard/`) holds per-run artifacts, not durable memory. Nothing global; nothing persists across runs.

## 2. Goals / Non-goals

**Goals:** never-silent worker output; per-agent trace (incl. thinking) on disk; run metadata surfaced to the orchestrator; hybrid propose→promote memory with two scopes (global + in-project); memory index injected into workers + on-demand read/propose tools; orchestrator-side curation tools.

**Non-goals:** a memory UI/dashboard; embeddings/semantic search (index is title+hook lines); changing the pipeline stages; multi-tenant memory; retention/GC policy beyond manual `forget` (deferred).

## 3. Decisions (locked)

| Decision | Choice |
|---|---|
| Memory writes | **Hybrid**: workers `propose` candidates; orchestrator `promote`s durable entries |
| Memory reads | **Both**: compact index injected into system prompt + `memory read/list` tools |
| Memory format | Markdown + **required, schema-validated frontmatter** on every entry (mirrors `~/.claude` memory: one fact/file + `MEMORY.md` index). Frontmatter is mandatory — no entry ever lands without it — so the global store (living in the Obsidian vault) is fully graph/Dataview-visualizable |
| Memory tool roles | **All six** roles get `read/list/propose` (never durable write) |
| Global memory dir | **`~/notes/wiki/stella-memory/`** (sibling to `how-claude-thinks`, NOT inside it, so it's not swept into thinking compilation). Override `STELLA_MEMORY_DIR` |
| In-project memory dir | `<targetRepo>/.stella/memory/`; orchestrator **auto-adds `.stella/` to the target repo `.gitignore`** |
| `run_worker` return | Worker output + compact metadata footer (never blank) |
| Trace | One JSONL per run under `.logs/agents/<runId>.jsonl` + `<runId>.thinking.md` sidecar; best-effort |

## 4. Architecture (units)

New:
- `packages/core/src/memory/store.ts` — `MemoryStore` (one scope dir; file + `resolveInJail`, mirroring `Blackboard`) and a `Memory` facade over global+project.
- `packages/core/src/tools/memory-tool.ts` — worker-facing `memory` tool (read/list/propose).
- `packages/core/src/worker/trace.ts` — `WorkerTracer` (JSONL events + thinking sidecar, best-effort).

Edited:
- `packages/core/src/worker/runner.ts` — empty-output fallback; capture `res.reasoning`; emit trace events; return richer result.
- `packages/core/src/llm/{deepseek,types}.ts` — map `usage` → `LLMResponse.usage`.
- `packages/thinking/src/inject.ts` — inject optional `memoryIndex`.
- `apps/server/src/primitives.ts` — build `Memory` + tracer; add `memory` to `ToolContext`, registry, and every roster role's tools; compile+inject memory index; return richer result.
- `apps/server/src/mcp.ts` — `run_worker` footer; new curation tools.
- `apps/server/src/env.ts`, `.env.example` — `STELLA_MEMORY_DIR`, trace dir.
- `packages/core/src/tools/types.ts` — `ToolContext` gains `memory?`, `role?`, `runId?` (so the `memory` tool can stamp `proposed_by`/`run` on candidates).
- `packages/shared/src/*` — `WorkerRunResult` fields; memory entry/candidate schemas.

## 5. Data model

**Durable entry** — `<scope>/entries/<name>.md`. **Frontmatter is REQUIRED and schema-validated** (`MemoryEntryFrontmatterSchema` in `shared`); `promote`/`memory_write` reject or normalize any entry missing it, so the store can never contain a frontmatter-less file. This is what makes the global store (in the Obsidian vault) visualizable — graph edges from `[[links]]`, filtering/tables from `tags`/`type`/`confidence` via Dataview.
```
---
name: <kebab-slug>
description: <one-line hook, used in the index>
scope: global | project
type: project | reference | convention | pitfall
confidence: high | medium | low
tags: [<obsidian-tag>, ...]     # for graph filtering / Dataview; [] allowed
source_run: <runId | "orchestrator">
created: <ISO-8601>
updated: <ISO-8601>
---
<the fact; SHOULD use [[other-name]] links to related entries so the graph connects>
```
Candidates carry their own (lighter) required frontmatter too; on `promote` the orchestrator supplies/normalizes the full entry frontmatter above.

**Candidate** — `<scope>/_candidates/<runId>-<n>.md`: frontmatter `title, scope, proposed_by (role), run, created` + body. Candidate id = filename stem.

**Index** — `<scope>/MEMORY.md`: `- [Title](entries/<name>.md) — <hook>` per entry (compiled from entries).

**Trace JSONL** — `.logs/agents/<runId>.jsonl`, one event/line:
```
{"t":"run_start","runId","role","ts","instruction":"<first 500 chars>"}
{"t":"iteration","i":<n>,"content":"...","reasoning":"..."}
{"t":"tool_call","i":<n>,"name":"fs","args":{...}}
{"t":"tool_result","i":<n>,"name":"fs","ok":true,"output":"<trunc 2k>","error":null}
{"t":"run_end","runId","iterations","escalated","toolCounts":{...},"filesTouched":[...],"tokens":{...},"outputPreview":"<trunc>"}
```
`<runId>.thinking.md` = human-readable concatenation of per-iteration `reasoning`.

## 6. Interfaces

```ts
// core/memory/store.ts
class MemoryStore {
  constructor(root: string); // scope dir
  readEntry(name: string): Promise<string>;
  listEntries(): Promise<{ name: string; description: string }[]>;
  compileIndex(): Promise<string>;
  proposeCandidate(i: { title: string; body: string; proposedBy: string; run: string }): Promise<string>; // -> id
  listCandidates(): Promise<{ id: string; title: string; proposedBy: string; run: string }[]>;
  promote(id: string, edits?: Partial<{ name: string; description: string; type: string; confidence: string; body: string }>): Promise<void>;
  forget(name: string): Promise<void>;
}
class Memory { // wraps global + project; compileIndex() merges both, labeled by scope
  constructor(globalStore: MemoryStore, projectStore: MemoryStore);
}

// worker `memory` tool params
{ op: "read" | "list" | "propose", scope?: "global" | "project", name?: string, title?: string, body?: string }

// core/worker/runner.ts
interface WorkerRunResult {
  output: string; iterations: number; escalated: boolean; toolCalls: LLMToolCall[];
  toolCounts: Record<string, number>; filesTouched: string[]; tokens?: { prompt: number; completion: number };
  tracePath?: string;
}
```

**MCP curation tools (orchestrator):** `memory_candidates {scope?}`, `memory_promote {scope, id, edits?}`, `memory_write {scope, name, description, type?, body}`, `memory_forget {scope, name}`, `memory_list {scope?}`, `memory_read {scope, name}`.

**`run_worker` footer:** `--- <role> · <N> iters · <M> tools (fs×a shell×b …) · trace: .logs/agents/<runId>.jsonl` appended after the (fallback-guaranteed non-empty) output.

**Run identity:** `runWorker` (primitives) generates the `runId`, constructs the per-run `WorkerTracer(runId)` and passes it into `WorkerRunner.run(...)`, and includes `{ role, runId }` in the `ToolContext`. Thus the `memory` tool's `propose` op stamps `proposed_by`/`run` from ctx, and the tracer and footer share the same `runId`. `filesTouched` is derived from write-style tool calls' path args (`fs`/`blackboard` writes).

## 7. Data flow

1. Pipeline start → orchestrator reads memory (`memory_list`/`memory_read`) for context.
2. `run_worker` → `buildWorkerSystemPrompt` gets the merged memory index injected; the worker reads entries on demand and may `propose` candidates; `WorkerTracer` logs every iteration/tool/reasoning to `.logs/agents/<runId>.jsonl`; the MCP result returns output + footer.
3. After a worker / at pipeline end → orchestrator reviews `memory_candidates`, `memory_promote`s keepers (editing/deduping), discards noise; may `memory_write` its own curated facts.
4. Durable memory persists across runs; global travels across repos. First project write ensures `.stella/` is in the target repo `.gitignore`.

## 8. Error handling

- Tracing + memory writes are **best-effort** — unwritable/locked paths swallowed (same discipline as `log.ts`); never break a worker run.
- Memory tools pathjail to their scope dir via `resolveInJail`; a worker cannot escape `.stella/memory/` or the global dir.
- Unknown role/scope/op/name → structured error string, not a throw.
- Scope dirs auto-created on first write. Missing index/entries → empty index, not an error.
- `promote`/`memory_write` validate entry frontmatter against `MemoryEntryFrontmatterSchema`; invalid/absent frontmatter is normalized (fill defaults: `tags: []`, `created/updated: now`) or rejected with a structured error — the store never persists a frontmatter-less entry. `compileIndex` reads `description` from frontmatter.

## 9. Testing

- `MemoryStore`: propose→list→promote→read→forget round-trip; index compilation; jail-escape rejected (reuse `pathjail` test pattern). **Every promoted entry has valid, complete frontmatter (schema-parses); a promote/write with missing frontmatter is normalized or rejected — never persisted bare.**
- `memory` tool: read/list/propose ops + error cases (mock ctx).
- `WorkerTracer`: emits valid JSONL; best-effort swallow on bad path.
- **`WorkerRunner`: empty-final-content → non-empty fallback** (regression for the exact bug, via a MockLLM ending on empty content after tool calls); reasoning captured into trace; escalation message on `maxIterations`; `toolCounts`/`filesTouched` correct.
- `deepseek.ts`: `usage` mapping (offline fetch mock).
- `inject.ts`: memory index present in system prompt.
- Integration smoke: mock worker end-to-end → trace file exists, footer present, candidate proposed, promote works, index reflects it.

## 10. Config / env

- `STELLA_MEMORY_DIR` — global memory dir (default `~/notes/wiki/stella-memory`).
- In-project memory: `<root>/.stella/memory/` (auto-gitignored).
- Trace dir: `<dirname(ORCH_LOG_FILE) || .logs>/agents/` (add `STELLA_TRACE_DIR` override).
- No new required env; all have defaults. `.env.example` documents them.

## 11. Implementation sequence (for the plan)

1. `shared` types + `MemoryStore`/`Memory` + `WorkerTracer` (foundations, fully unit-tested).
2. `WorkerRunner` changes — empty-output fallback + reasoning capture + trace emit + richer result. **(delivers the bug fix + thinking capture on their own.)**
3. `memory` tool + `inject.ts` index + roster/registry/ctx wiring.
4. MCP surface — `run_worker` footer + curation tools; `env.ts`/`.env.example`; `.gitignore` automation.
5. Integration smoke + docs (README note on logs/traces/memory).

## 12. Open questions

None outstanding — all resolved during brainstorming (scope, curation model, read model, tool roles, global location, project-memory VCS).
