# Worker Persistence & Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make DeepSeek workers never-silent and fully observable (output fallback, run metadata, per-agent JSONL traces incl. reasoning), and give them a hybrid propose→promote memory across global + in-project scopes.

**Architecture:** Reuse the existing file-store + `resolveInJail` pattern (like `Blackboard`) for a `MemoryStore`/`Memory` facade; add a best-effort `WorkerTracer` (like `createLogger`); thread reasoning/metadata through `WorkerRunner`; inject a compiled memory index into the worker system prompt and expose read/list/propose via a `memory` tool; add orchestrator-side curation MCP tools.

**Tech Stack:** TypeScript (strict, ESM), pnpm workspace (`packages/core`, `packages/shared`, `packages/thinking`, `apps/server`), zod, vitest, `yaml`.

## Global Constraints

- **ESM everywhere:** relative imports MUST end in `.js` (e.g. `import { x } from "./store.js"`). Node ≥ 20.6.
- **TS strict** is on; `noUnusedLocals`/`noUnusedParameters` — no unused symbols.
- **Schemas via zod**, colocated in `packages/shared/src/*.ts` and re-exported from `packages/shared/src/index.ts`.
- **Tests colocated** as `<file>.test.ts`; vitest; use `mkdtempSync(join(tmpdir(), "<p>-"))` + `rmSync(..,{recursive,force})` for fs tests (see `packages/core/src/blackboard/store.test.ts`).
- **Run a test:** from repo root, `pnpm vitest run <relative/path/to/file.test.ts>`.
- **Best-effort side-effects:** tracing and memory writes must NEVER throw into a worker run — swallow fs errors (mirror `apps/server/src/log.ts`).
- **stdout is reserved** for MCP JSON-RPC; logs/diagnostics go to stderr only.
- **Commit** after each task with a conventional-commit message.
- Cross-package imports use the package name: `@stella/shared`, `@stella/core`, `@stella/thinking`.

---

## File Structure

- `packages/shared/src/memory.ts` *(new)* — zod schemas: `MemoryScope`, entry + candidate frontmatter, memory `type`/`confidence`.
- `packages/core/src/memory/store.ts` *(new)* — `MemoryStore` (one scope dir) + `Memory` facade (global+project) + frontmatter parse/stringify.
- `packages/core/src/tools/memory-tool.ts` *(new)* — worker-facing `memory` tool (read/list/propose).
- `packages/core/src/worker/trace.ts` *(new)* — `WorkerTracer` (JSONL + thinking sidecar, best-effort).
- `packages/core/src/tools/types.ts` *(modify)* — `ToolContext` gains `memory?`, `role?`, `runId?`.
- `packages/core/src/llm/types.ts` *(modify)* — `LLMResponse.usage?`.
- `packages/core/src/llm/deepseek.ts` *(modify)* — map `usage`.
- `packages/core/src/worker/runner.ts` *(modify)* — memory-index injection, reasoning capture, empty-output fallback, trace emission, richer `WorkerRunResult`.
- `packages/core/src/index.ts` *(modify)* — export `MemoryStore`, `Memory`, `memoryTool`, `WorkerTracer`.
- `packages/thinking/src/inject.ts` *(modify)* — inject `memoryIndex`.
- `apps/server/src/primitives.ts` *(modify)* — build `Memory` + tracer + runId, wire ctx/roster/index, gitignore automation, footer.
- `apps/server/src/mcp.ts` *(modify)* — expose curation MCP tools.
- `apps/server/.env.example` *(modify)* — document `STELLA_MEMORY_DIR`, `STELLA_TRACE_DIR`.

---

## Task 1: shared memory schemas

**Files:**
- Create: `packages/shared/src/memory.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/memory.test.ts`

**Interfaces:**
- Produces: `MemoryScopeSchema`/`MemoryScope` (`"global"|"project"`), `MemoryEntryFrontmatterSchema`/`MemoryEntryFrontmatter` (`name, description, scope, type, confidence, tags, source_run, created, updated`), `MemoryCandidateFrontmatterSchema`/`MemoryCandidateFrontmatter` (`title, scope, proposed_by, run, created`).

- [ ] **Step 1: Write the failing test**

```ts
// packages/shared/src/memory.test.ts
import { describe, it, expect } from "vitest";
import { MemoryEntryFrontmatterSchema, MemoryScopeSchema } from "./memory.js";

describe("memory schemas", () => {
  it("parses a full entry frontmatter and applies defaults", () => {
    const fm = MemoryEntryFrontmatterSchema.parse({
      name: "podman-machine",
      description: "podman needs -c podman-machine-default on this box",
      scope: "project",
      source_run: "coder-abc",
      created: "2026-07-08T00:00:00Z",
      updated: "2026-07-08T00:00:00Z",
    });
    expect(fm.type).toBe("project");        // default
    expect(fm.confidence).toBe("medium");   // default
    expect(fm.tags).toEqual([]);            // default
  });

  it("rejects an entry missing required fields", () => {
    expect(() => MemoryEntryFrontmatterSchema.parse({ name: "x" })).toThrow();
  });

  it("constrains scope", () => {
    expect(() => MemoryScopeSchema.parse("planet")).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/shared/src/memory.test.ts`
Expected: FAIL — cannot find module `./memory.js`.

- [ ] **Step 3: Write the schemas**

```ts
// packages/shared/src/memory.ts
import { z } from "zod";

export const MemoryScopeSchema = z.enum(["global", "project"]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemoryTypeSchema = z.enum(["project", "reference", "convention", "pitfall"]);
export type MemoryType = z.infer<typeof MemoryTypeSchema>;

export const MemoryConfidenceSchema = z.enum(["high", "medium", "low"]);
export type MemoryConfidence = z.infer<typeof MemoryConfidenceSchema>;

export const MemoryEntryFrontmatterSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  scope: MemoryScopeSchema,
  type: MemoryTypeSchema.default("project"),
  confidence: MemoryConfidenceSchema.default("medium"),
  tags: z.array(z.string()).default([]),
  source_run: z.string().min(1),
  created: z.string().min(1),
  updated: z.string().min(1),
});
export type MemoryEntryFrontmatter = z.infer<typeof MemoryEntryFrontmatterSchema>;

export const MemoryCandidateFrontmatterSchema = z.object({
  title: z.string().min(1),
  scope: MemoryScopeSchema,
  proposed_by: z.string().min(1),
  run: z.string().min(1),
  created: z.string().min(1),
});
export type MemoryCandidateFrontmatter = z.infer<typeof MemoryCandidateFrontmatterSchema>;
```

Then add to `packages/shared/src/index.ts` (append):

```ts
export * from "./memory.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/shared/src/memory.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/memory.ts packages/shared/src/memory.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): memory frontmatter + scope schemas"
```

---

## Task 2: LLM token-usage capture

**Files:**
- Modify: `packages/core/src/llm/types.ts`, `packages/core/src/llm/deepseek.ts`
- Test: `packages/core/src/llm/deepseek.test.ts` (add a case)

**Interfaces:**
- Produces: `LLMResponse.usage?: { prompt: number; completion: number }`.

- [ ] **Step 1: Write the failing test** (append inside the existing `describe` in `deepseek.test.ts`)

```ts
it("maps token usage from the completion", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "hi", reasoning_content: "thought" } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as unknown as typeof fetch;
  const client = new DeepSeekClient({ apiKey: "k", fetchImpl });
  const res = await client.chat({ messages: [{ role: "user", content: "x" }] });
  expect(res.reasoning).toBe("thought");
  expect(res.usage).toEqual({ prompt: 11, completion: 7 });
});
```

(If `DeepSeekClient` isn't imported at the top of the file, add `import { DeepSeekClient } from "./deepseek.js";`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/core/src/llm/deepseek.test.ts`
Expected: FAIL — `res.usage` is `undefined`.

- [ ] **Step 3: Implement**

In `packages/core/src/llm/types.ts`, extend `LLMResponse`:

```ts
export interface LLMResponse {
  content: string;
  toolCalls: LLMToolCall[];
  reasoning?: string;
  usage?: { prompt: number; completion: number };
}
```

In `packages/core/src/llm/deepseek.ts`, extend the completion type and mapping:

```ts
interface DeepSeekCompletion {
  choices: Array<{ message?: ApiMessage }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}
```

and in `chat()`, replace the `return { ... }` with:

```ts
const usage = data.usage
  ? { prompt: data.usage.prompt_tokens ?? 0, completion: data.usage.completion_tokens ?? 0 }
  : undefined;
return {
  content: msg?.content ?? "",
  reasoning: msg?.reasoning_content,
  toolCalls: (msg?.tool_calls ?? []).map(mapToolCall),
  usage,
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/core/src/llm/deepseek.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/llm/types.ts packages/core/src/llm/deepseek.ts packages/core/src/llm/deepseek.test.ts
git commit -m "feat(core): capture DeepSeek token usage"
```

---

## Task 3: MemoryStore + Memory facade

**Files:**
- Create: `packages/core/src/memory/store.ts`
- Modify: `packages/core/src/index.ts`, `packages/core/package.json` (add `yaml`)
- Test: `packages/core/src/memory/store.test.ts`

**Interfaces:**
- Consumes: `MemoryEntryFrontmatterSchema`, `MemoryScope` (Task 1); `resolveInJail` (existing).
- Produces:
  - `class MemoryStore { constructor(root: string, scope: MemoryScope); readEntry(name): Promise<string>; listEntries(): Promise<{name,description}[]>; compileIndex(): Promise<string>; proposeCandidate({title,body,proposedBy,run}): Promise<string>; listCandidates(): Promise<{id,title,proposedBy,run}[]>; promote(id, entry:{name,description,type?,confidence?,body?}): Promise<void>; writeEntry(fm: MemoryEntryFrontmatter, body): Promise<void>; forget(name): Promise<void>; }`
  - `class Memory { constructor(global: MemoryStore, project: MemoryStore); store(scope): MemoryStore; compileIndex(): Promise<string>; }`
  - `parseFrontmatter(md): { data: Record<string,unknown>; body: string }`

- [ ] **Step 1: Add the `yaml` dependency**

Run: `pnpm --filter @stella/core add yaml`
Expected: `yaml` appears in `packages/core/package.json` dependencies.

- [ ] **Step 2: Write the failing test**

```ts
// packages/core/src/memory/store.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore, Memory, parseFrontmatter } from "./store.js";
import { MemoryEntryFrontmatterSchema } from "@stella/shared";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "mem-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe("MemoryStore", () => {
  it("propose -> list -> promote -> read round-trips, and promoted entry has valid frontmatter", async () => {
    const s = new MemoryStore(root, "project");
    const id = await s.proposeCandidate({ title: "Podman flag", body: "needs -c podman-machine-default", proposedBy: "coder", run: "r1" });
    const cands = await s.listCandidates();
    expect(cands.map((c) => c.id)).toContain(id);

    await s.promote(id, { name: "podman-flag", description: "podman needs -c podman-machine-default" });
    const md = await s.readEntry("podman-flag");
    const { data, body } = parseFrontmatter(md);
    expect(() => MemoryEntryFrontmatterSchema.parse(data)).not.toThrow();
    expect(body).toContain("podman-machine-default");
    expect((await s.listCandidates()).map((c) => c.id)).not.toContain(id); // consumed
  });

  it("compileIndex lists promoted entries with their description", async () => {
    const s = new MemoryStore(root, "global");
    const now = "2026-07-08T00:00:00Z";
    await s.writeEntry(MemoryEntryFrontmatterSchema.parse({
      name: "a-fact", description: "hook A", scope: "global", source_run: "orchestrator", created: now, updated: now,
    }), "body A");
    const idx = await s.compileIndex();
    expect(idx).toContain("a-fact");
    expect(idx).toContain("hook A");
  });

  it("writeEntry rejects invalid frontmatter (never persists bare)", async () => {
    const s = new MemoryStore(root, "project");
    // @ts-expect-error — deliberately missing required fields
    await expect(s.writeEntry({ name: "x" }, "b")).rejects.toThrow();
  });

  it("jails entry paths to the scope dir", async () => {
    const s = new MemoryStore(root, "project");
    await expect(s.readEntry("../../etc/passwd")).rejects.toThrow(/escapes jail/);
  });

  it("Memory facade merges both scopes' indexes", async () => {
    const g = new MemoryStore(join(root, "g"), "global");
    const p = new MemoryStore(join(root, "p"), "project");
    const now = "2026-07-08T00:00:00Z";
    await g.writeEntry(MemoryEntryFrontmatterSchema.parse({ name: "g1", description: "global hook", scope: "global", source_run: "o", created: now, updated: now }), "x");
    await p.writeEntry(MemoryEntryFrontmatterSchema.parse({ name: "p1", description: "project hook", scope: "project", source_run: "o", created: now, updated: now }), "y");
    const idx = await new Memory(g, p).compileIndex();
    expect(idx).toContain("Global memory");
    expect(idx).toContain("g1");
    expect(idx).toContain("Project memory");
    expect(idx).toContain("p1");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run packages/core/src/memory/store.test.ts`
Expected: FAIL — cannot find `./store.js`.

- [ ] **Step 4: Implement `MemoryStore` + `Memory`**

```ts
// packages/core/src/memory/store.ts
import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { MemoryEntryFrontmatterSchema, type MemoryEntryFrontmatter, type MemoryScope } from "@stella/shared";
import { resolveInJail } from "../tools/pathjail.js";

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function parseFrontmatter(md: string): { data: Record<string, unknown>; body: string } {
  const m = FM_RE.exec(md);
  if (!m) return { data: {}, body: md };
  const data = (parseYaml(m[1]) ?? {}) as Record<string, unknown>;
  return { data, body: m[2] };
}

function stringifyEntry(fm: MemoryEntryFrontmatter, body: string): string {
  return `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n${body.trim()}\n`;
}

export interface CandidateInput { title: string; body: string; proposedBy: string; run: string; }
export interface CandidateMeta { id: string; title: string; proposedBy: string; run: string; }
export interface EntrySummary { name: string; description: string; }
export interface PromoteEntry { name: string; description: string; type?: string; confidence?: string; tags?: string[]; body?: string; }

export class MemoryStore {
  constructor(private readonly root: string, private readonly scope: MemoryScope) {}

  private p(...parts: string[]): string { return resolveInJail(this.root, join(...parts)); }

  async readEntry(name: string): Promise<string> {
    return readFile(this.p("entries", `${name}.md`), "utf8");
  }

  async listEntries(): Promise<EntrySummary[]> {
    let files: string[];
    try { files = (await readdir(this.p("entries"))).filter((f) => f.endsWith(".md")); }
    catch { return []; }
    const out: EntrySummary[] = [];
    for (const f of files) {
      const { data } = parseFrontmatter(await readFile(this.p("entries", f), "utf8"));
      out.push({ name: f.replace(/\.md$/, ""), description: typeof data.description === "string" ? data.description : "" });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async compileIndex(): Promise<string> {
    const entries = await this.listEntries();
    return entries.map((e) => `- [[${e.name}]] — ${e.description}`).join("\n");
  }

  async proposeCandidate(input: CandidateInput): Promise<string> {
    const id = `${input.run}-${Date.now().toString(36)}`;
    const fm = { title: input.title, scope: this.scope, proposed_by: input.proposedBy, run: input.run, created: new Date().toISOString() };
    const abs = this.p("_candidates", `${id}.md`);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n${input.body.trim()}\n`, "utf8");
    return id;
  }

  async listCandidates(): Promise<CandidateMeta[]> {
    let files: string[];
    try { files = (await readdir(this.p("_candidates"))).filter((f) => f.endsWith(".md")); }
    catch { return []; }
    const out: CandidateMeta[] = [];
    for (const f of files) {
      const { data } = parseFrontmatter(await readFile(this.p("_candidates", f), "utf8"));
      out.push({ id: f.replace(/\.md$/, ""), title: String(data.title ?? ""), proposedBy: String(data.proposed_by ?? ""), run: String(data.run ?? "") });
    }
    return out;
  }

  async promote(id: string, entry: PromoteEntry): Promise<void> {
    const { data, body } = parseFrontmatter(await readFile(this.p("_candidates", `${id}.md`), "utf8"));
    const now = new Date().toISOString();
    const fm = MemoryEntryFrontmatterSchema.parse({
      name: entry.name,
      description: entry.description,
      scope: this.scope,
      type: entry.type,
      confidence: entry.confidence,
      tags: entry.tags,
      source_run: String(data.run ?? "orchestrator"),
      created: now,
      updated: now,
    });
    await this.writeEntry(fm, entry.body ?? body);
    await rm(this.p("_candidates", `${id}.md`), { force: true });
  }

  async writeEntry(fm: MemoryEntryFrontmatter, body: string): Promise<void> {
    const valid = MemoryEntryFrontmatterSchema.parse(fm); // throws if invalid/missing
    const abs = this.p("entries", `${valid.name}.md`);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, stringifyEntry(valid, body), "utf8");
    await this.rebuildIndex();
  }

  async forget(name: string): Promise<void> {
    await rm(this.p("entries", `${name}.md`), { force: true });
    await this.rebuildIndex();
  }

  private async rebuildIndex(): Promise<void> {
    const idx = await this.compileIndex();
    await writeFile(this.p("MEMORY.md"), `# Memory Index (${this.scope})\n\n${idx}\n`, "utf8");
  }
}

export class Memory {
  constructor(readonly global: MemoryStore, readonly project: MemoryStore) {}
  store(scope: MemoryScope): MemoryStore { return scope === "global" ? this.global : this.project; }
  async compileIndex(): Promise<string> {
    const g = await this.global.compileIndex();
    const p = await this.project.compileIndex();
    const parts: string[] = [];
    if (g) parts.push(`### Global memory\n${g}`);
    if (p) parts.push(`### Project memory\n${p}`);
    return parts.join("\n\n");
  }
}
```

Add to `packages/core/src/index.ts`:

```ts
// Memory
export { MemoryStore, Memory, parseFrontmatter } from "./memory/store.js";
export type { CandidateMeta, EntrySummary, PromoteEntry } from "./memory/store.js";
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run packages/core/src/memory/store.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/memory/store.ts packages/core/src/memory/store.test.ts packages/core/src/index.ts packages/core/package.json pnpm-lock.yaml
git commit -m "feat(core): MemoryStore + Memory facade (hybrid propose/promote, validated frontmatter)"
```

---

## Task 4: `memory` worker tool + ToolContext fields

**Files:**
- Create: `packages/core/src/tools/memory-tool.ts`
- Modify: `packages/core/src/tools/types.ts`, `packages/core/src/index.ts`
- Test: `packages/core/src/tools/memory-tool.test.ts`

**Interfaces:**
- Consumes: `Memory` (Task 3), `Tool`/`ToolContext`/`ToolResult` (existing).
- Produces: `memoryTool: Tool` (ops `read`/`list`/`propose`); `ToolContext` gains `memory?: Memory`, `role?: string`, `runId?: string`.

- [ ] **Step 1: Extend `ToolContext`**

```ts
// packages/core/src/tools/types.ts
import type { ToolResult } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";
import type { Memory } from "../memory/store.js";

export interface ToolContext {
  root: string;
  blackboard?: Blackboard;
  memory?: Memory;
  role?: string;
  runId?: string;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}
```

- [ ] **Step 2: Write the failing test**

```ts
// packages/core/src/tools/memory-tool.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryTool } from "./memory-tool.js";
import { Memory, MemoryStore } from "../memory/store.js";
import type { ToolContext } from "./types.js";

let root: string;
let ctx: ToolContext;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memtool-"));
  const memory = new Memory(new MemoryStore(join(root, "g"), "global"), new MemoryStore(join(root, "p"), "project"));
  ctx = { root, memory, role: "researcher", runId: "run-1" };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("memoryTool", () => {
  it("propose writes a candidate stamped with role+runId", async () => {
    const res = await memoryTool.execute({ op: "propose", scope: "project", title: "T", body: "B" }, ctx);
    expect(res.ok).toBe(true);
    const cands = await ctx.memory!.project.listCandidates();
    expect(cands[0]).toMatchObject({ title: "T", proposedBy: "researcher", run: "run-1" });
  });

  it("list returns the merged index", async () => {
    const res = await memoryTool.execute({ op: "list" }, ctx);
    expect(res.ok).toBe(true); // empty index is still ok
  });

  it("errors without memory in context", async () => {
    const res = await memoryTool.execute({ op: "list" }, { root });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no memory/);
  });

  it("rejects an unknown op", async () => {
    const res = await memoryTool.execute({ op: "delete" }, ctx);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unknown memory op/);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run packages/core/src/tools/memory-tool.test.ts`
Expected: FAIL — cannot find `./memory-tool.js`.

- [ ] **Step 4: Implement the tool**

```ts
// packages/core/src/tools/memory-tool.ts
import type { ToolResult, MemoryScope } from "@stella/shared";
import type { Tool, ToolContext } from "./types.js";

function scopeOf(args: Record<string, unknown>): MemoryScope {
  return args.scope === "global" ? "global" : "project";
}

async function execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const mem = ctx.memory;
  if (!mem) return { ok: false, output: "", error: "no memory in context" };
  const op = String(args.op ?? "");
  try {
    switch (op) {
      case "list":
        if (args.scope === "global" || args.scope === "project") {
          return { ok: true, output: await mem.store(scopeOf(args)).compileIndex() };
        }
        return { ok: true, output: await mem.compileIndex() };
      case "read":
        return { ok: true, output: await mem.store(scopeOf(args)).readEntry(String(args.name)) };
      case "propose": {
        const id = await mem.store(scopeOf(args)).proposeCandidate({
          title: String(args.title ?? ""),
          body: String(args.body ?? ""),
          proposedBy: ctx.role ?? "unknown",
          run: ctx.runId ?? "unknown",
        });
        return { ok: true, output: `proposed candidate ${id} (${scopeOf(args)})` };
      }
      default:
        return { ok: false, output: "", error: `unknown memory op: ${op}` };
    }
  } catch (e) {
    return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
  }
}

export const memoryTool: Tool = {
  name: "memory",
  description:
    "Read/list durable memory and propose new memory candidates. scope: global|project (default project). Ops: read {scope,name}; list {scope?} (omit scope for both); propose {scope,title,body}. You cannot write durable memory directly — proposals are reviewed and promoted by the orchestrator.",
  parameters: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["read", "list", "propose"] },
      scope: { type: "string", enum: ["global", "project"] },
      name: { type: "string" },
      title: { type: "string" },
      body: { type: "string" },
    },
    required: ["op"],
  },
  execute,
};
```

Add to `packages/core/src/index.ts`:

```ts
export { memoryTool } from "./tools/memory-tool.js";
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run packages/core/src/tools/memory-tool.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/tools/memory-tool.ts packages/core/src/tools/memory-tool.test.ts packages/core/src/tools/types.ts packages/core/src/index.ts
git commit -m "feat(core): memory worker tool (read/list/propose) + ToolContext role/runId/memory"
```

---

## Task 5: WorkerTracer

**Files:**
- Create: `packages/core/src/worker/trace.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/worker/trace.test.ts`

**Interfaces:**
- Produces: `class WorkerTracer { constructor(file: string); emit(ev: {t: string; [k: string]: unknown}): void; appendThinking(text: string): void; get path(): string; }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/core/src/worker/trace.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkerTracer } from "./trace.js";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "trace-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("WorkerTracer", () => {
  it("appends valid JSONL lines and creates missing dirs", () => {
    const file = join(root, "agents", "run-1.jsonl");
    const t = new WorkerTracer(file);
    t.emit({ t: "run_start", role: "coder" });
    t.emit({ t: "iteration", i: 1, content: "hi" });
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0])).toMatchObject({ t: "run_start", role: "coder" });
    expect(t.path).toBe(file);
  });

  it("writes a thinking sidecar next to the jsonl", () => {
    const file = join(root, "agents", "run-2.jsonl");
    const t = new WorkerTracer(file);
    t.appendThinking("## Iteration 1\n\nthought");
    expect(existsSync(join(root, "agents", "run-2.thinking.md"))).toBe(true);
  });

  it("swallows errors on an unwritable path (best-effort)", () => {
    // a path whose parent is a file, not a dir — mkdir will fail
    const t = new WorkerTracer(join(root, "nope"));
    // point at a clearly bad location; must not throw
    expect(() => new WorkerTracer("\0bad\0/x.jsonl").emit({ t: "x" })).not.toThrow();
    expect(() => t.emit({ t: "ok" })).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/core/src/worker/trace.test.ts`
Expected: FAIL — cannot find `./trace.js`.

- [ ] **Step 3: Implement**

```ts
// packages/core/src/worker/trace.ts
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface TraceEvent {
  t: string;
  [k: string]: unknown;
}

/** Per-run JSONL trace + human-readable thinking sidecar. Best-effort: never throws into a run. */
export class WorkerTracer {
  private ready = false;
  private readonly thinkingFile: string;

  constructor(private readonly file: string) {
    this.thinkingFile = file.replace(/\.jsonl$/, "") + ".thinking.md";
  }

  private ensureDir(): void {
    if (this.ready) return;
    mkdirSync(dirname(this.file), { recursive: true });
    this.ready = true;
  }

  emit(ev: TraceEvent): void {
    try {
      this.ensureDir();
      appendFileSync(this.file, JSON.stringify(ev) + "\n");
    } catch {
      // best-effort: a broken trace sink must never take down a worker run
    }
  }

  appendThinking(text: string): void {
    try {
      this.ensureDir();
      appendFileSync(this.thinkingFile, text.endsWith("\n") ? text : text + "\n");
    } catch {
      // best-effort
    }
  }

  get path(): string {
    return this.file;
  }
}
```

Add to `packages/core/src/index.ts`:

```ts
export { WorkerTracer } from "./worker/trace.js";
export type { TraceEvent } from "./worker/trace.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/core/src/worker/trace.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/worker/trace.ts packages/core/src/worker/trace.test.ts packages/core/src/index.ts
git commit -m "feat(core): WorkerTracer (best-effort JSONL + thinking sidecar)"
```

---

## Task 6: WorkerRunner — fallback, reasoning, trace, richer result

**Files:**
- Modify: `packages/core/src/worker/runner.ts`
- Test: `packages/core/src/worker/runner.test.ts` (add cases; keep existing)

**Interfaces:**
- Consumes: `WorkerTracer` (Task 5), `Memory.compileIndex` (Task 3), `buildWorkerSystemPrompt` with `memoryIndex` (Task 7 — but this task passes it; Task 7 makes it render). `res.usage` (Task 2).
- Produces: `WorkerRunResult` gains `toolCounts: Record<string, number>`, `filesTouched: string[]`, `tokens?: {prompt,completion}`, `tracePath?: string`. `run(worker, instruction, ctx, opts?: { tracer?: WorkerTracer })`.

- [ ] **Step 1: Write the failing tests** (add to `runner.test.ts`; if the file has no helpers, include these)

```ts
import { describe, it, expect } from "vitest";
import { WorkerRunner } from "./runner.js";
import { ToolRegistry } from "../tools/registry.js";
import { MockLLMClient } from "../llm/mock.js";
import type { WorkerDef } from "@stella/shared";
import type { Tool } from "../tools/types.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VAULT = mkdtempSync(join(tmpdir(), "vault-"));
// minimal vault so compileThinking has at least one page
import { writeFileSync } from "node:fs";
writeFileSync(join(VAULT, "Home.md"), "# Home\n\nthink carefully.");

const stubFs: Tool = {
  name: "fs",
  description: "stub",
  parameters: { type: "object", properties: {} },
  execute: async () => ({ ok: true, output: "wrote" }),
};

function runner(script: Parameters<MockLLMClient["chat"]> extends never ? never : ConstructorParameters<typeof MockLLMClient>[0]) {
  const registry = new ToolRegistry().register(stubFs);
  return new WorkerRunner({ llm: new MockLLMClient(script), registry, vaultDir: VAULT });
}
const def: WorkerDef = {
  role: "test-writer",
  initialPrompt: "write tests",
  skills: [],
  tools: ["fs"],
  model: { name: "m", thinking: true, reasoningEffort: "max", maxOutputTokens: 1000 },
};

describe("WorkerRunner output fallback", () => {
  it("synthesizes a summary when the final turn is empty after tool calls (the bug)", async () => {
    const r = runner([
      { content: "", toolCalls: [{ id: "1", name: "fs", arguments: { op: "write", path: "a.ts" } }] },
      { content: "", toolCalls: [] }, // empty terminal turn
    ]);
    const res = await r.run(def, "go", { root: "." });
    expect(res.output).not.toBe("");
    expect(res.output).toMatch(/fs×1/);
    expect(res.output).toMatch(/a\.ts/);
    expect(res.toolCounts).toEqual({ fs: 1 });
    expect(res.filesTouched).toContain("a.ts");
  });

  it("falls back to the last non-empty content", async () => {
    const r = runner([
      { content: "did the work", toolCalls: [{ id: "1", name: "fs", arguments: {} }] },
      { content: "", toolCalls: [] },
    ]);
    const res = await r.run(def, "go", { root: "." });
    expect(res.output).toBe("did the work");
  });

  it("returns an explicit escalation message instead of empty on maxIterations", async () => {
    const r = new WorkerRunner({
      llm: new MockLLMClient([]), // always returns a terminal empty -> but we force loop via a never-ending script:
      registry: new ToolRegistry().register(stubFs),
      vaultDir: VAULT,
      maxIterations: 1,
    });
    // one iteration that keeps calling tools, then cap hits
    const r2 = new WorkerRunner({
      llm: new MockLLMClient([{ content: "", toolCalls: [{ id: "1", name: "fs", arguments: {} }] }]),
      registry: new ToolRegistry().register(stubFs),
      vaultDir: VAULT,
      maxIterations: 1,
    });
    const res = await r2.run(def, "go", { root: "." });
    expect(res.escalated).toBe(true);
    expect(res.output).toMatch(/escalated/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/core/src/worker/runner.test.ts`
Expected: FAIL — `res.output` is `""` / `res.toolCounts` undefined.

- [ ] **Step 3: Rewrite `runner.ts`**

```ts
// packages/core/src/worker/runner.ts
import type { WorkerDef } from "@stella/shared";
import { buildWorkerSystemPrompt } from "@stella/thinking";
import type { ChatMessage, LLMClient, LLMToolCall } from "../llm/types.js";
import type { ToolContext } from "../tools/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { WorkerTracer } from "./trace.js";

export interface WorkerRunResult {
  output: string;
  iterations: number;
  escalated: boolean;
  toolCalls: LLMToolCall[];
  toolCounts: Record<string, number>;
  filesTouched: string[];
  tokens?: { prompt: number; completion: number };
  tracePath?: string;
}

export interface WorkerRunnerDeps {
  llm: LLMClient;
  registry: ToolRegistry;
  vaultDir: string;
  maxIterations?: number;
  log?: (event: string, detail?: string) => void;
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

export class WorkerRunner {
  constructor(private readonly deps: WorkerRunnerDeps) {}

  async run(
    worker: WorkerDef,
    instruction: string,
    ctx: ToolContext,
    opts: WorkerRunOptions = {},
  ): Promise<WorkerRunResult> {
    const tracer = opts.tracer;
    const memoryIndex = ctx.memory ? await ctx.memory.compileIndex() : undefined;
    const system = buildWorkerSystemPrompt({
      role: worker.role,
      rolePrompt: worker.initialPrompt,
      vaultDir: this.deps.vaultDir,
      skills: worker.skills,
      memoryIndex,
    });
    const tools = this.deps.registry.list().filter((t) => worker.tools.includes(t.name));
    const messages: ChatMessage[] = [{ role: "user", content: instruction }];
    const maxIterations = this.deps.maxIterations ?? 25;
    const allToolCalls: LLMToolCall[] = [];
    const toolCounts: Record<string, number> = {};
    const filesTouched: string[] = [];
    const log = this.deps.log ?? (() => {});
    let lastNonEmpty = "";
    let lastTokens: { prompt: number; completion: number } | undefined;

    tracer?.emit({ t: "run_start", role: worker.role, instruction: instruction.slice(0, 500) });

    for (let i = 1; i <= maxIterations; i++) {
      const res = await this.deps.llm.chat({ system, messages, tools });
      lastTokens = res.usage ?? lastTokens;
      if (res.reasoning) tracer?.appendThinking(`## Iteration ${i}\n\n${res.reasoning}\n`);
      tracer?.emit({ t: "iteration", i, content: res.content, reasoning: res.reasoning ?? "" });
      if (res.content.trim()) lastNonEmpty = res.content;

      if (res.toolCalls.length === 0) {
        const output = res.content.trim()
          ? res.content
          : lastNonEmpty.trim()
            ? lastNonEmpty
            : summarize(worker.role, i, toolCounts, filesTouched);
        tracer?.emit({ t: "run_end", iterations: i, escalated: false, toolCounts, filesTouched, tokens: lastTokens, outputPreview: output.slice(0, 500) });
        return { output, iterations: i, escalated: false, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path };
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
        messages.push({
          role: "tool",
          content: result.ok ? result.output : `ERROR: ${result.error ?? "tool failed"}`,
          toolCallId: call.id,
        });
      }
    }

    const escMsg = `[escalated: hit ${maxIterations} iterations without a final answer] last content: ${lastNonEmpty.slice(0, 500) || "(none)"}`;
    tracer?.emit({ t: "run_end", iterations: maxIterations, escalated: true, toolCounts, filesTouched, tokens: lastTokens, outputPreview: escMsg.slice(0, 500) });
    return { output: escMsg, iterations: maxIterations, escalated: true, toolCalls: allToolCalls, toolCounts, filesTouched, tokens: lastTokens, tracePath: tracer?.path };
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run packages/core/src/worker/runner.test.ts`
Expected: PASS (existing + 3 new).

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/worker/runner.ts packages/core/src/worker/runner.test.ts
git commit -m "feat(core): worker output fallback, reasoning capture, trace, run metadata"
```

---

## Task 7: Inject memory index into worker prompt

**Files:**
- Modify: `packages/thinking/src/inject.ts`
- Test: `packages/thinking/src/inject.test.ts` (add a case; if none, create it)

**Interfaces:**
- Produces: `BuildPromptOptions.memoryIndex?: string`; when present, a `## Memory` section is rendered after the framework.

- [ ] **Step 1: Write the failing test**

```ts
// packages/thinking/src/inject.test.ts  (add case; create file if missing)
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildWorkerSystemPrompt } from "./inject.js";

const vault = mkdtempSync(join(tmpdir(), "vault-"));
writeFileSync(join(vault, "Home.md"), "# Home\n\nthink.");

describe("buildWorkerSystemPrompt memory injection", () => {
  it("renders a Memory section when memoryIndex is provided", () => {
    const out = buildWorkerSystemPrompt({
      role: "researcher",
      rolePrompt: "do research",
      vaultDir: vault,
      memoryIndex: "### Global memory\n- [[a-fact]] — hook A",
    });
    expect(out).toContain("## Memory");
    expect(out).toContain("a-fact");
    expect(out).toContain("hook A");
  });

  it("omits the Memory section when no index is given", () => {
    const out = buildWorkerSystemPrompt({ role: "researcher", rolePrompt: "do research", vaultDir: vault });
    expect(out).not.toContain("## Memory");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/thinking/src/inject.test.ts`
Expected: FAIL — `## Memory` not present (option not supported).

- [ ] **Step 3: Implement**

```ts
// packages/thinking/src/inject.ts
import type { Role } from "@stella/shared";
import { compileThinking } from "./compile.js";
import { PREAMBLE, ROLE_EMPHASIS } from "./constants.js";

export interface BuildPromptOptions {
  role: Role;
  rolePrompt: string;
  vaultDir: string;
  skills?: string[];
  memoryIndex?: string;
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
  return [
    PREAMBLE,
    emphasis,
    "---",
    framework,
    "---",
    memory,
    `## Your role\n${opts.rolePrompt}${skills}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/thinking/src/inject.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/thinking/src/inject.ts packages/thinking/src/inject.test.ts
git commit -m "feat(thinking): inject memory index into worker system prompt"
```

---

## Task 8: Wire memory + tracing into primitives

**Files:**
- Modify: `packages/core/src/index.ts` (ensure `Memory`, `MemoryStore`, `memoryTool`, `WorkerTracer` exported — done in Tasks 3–5), `apps/server/src/primitives.ts`
- Test: `apps/server/src/primitives.test.ts` (add cases)

**Interfaces:**
- Consumes: `Memory`, `MemoryStore`, `memoryTool`, `WorkerTracer`, updated `WorkerRunner.run(..., { tracer })`.
- Produces: `Primitives.memory: Memory`; `runWorker` returns non-empty output + footer; ctx now carries `{ memory, role, runId }`; `.stella/` auto-added to target `.gitignore`. `BuildPrimitivesOptions` gains `memoryGlobalDir?: string`, `traceDir?: string`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/server/src/primitives.test.ts  (add; keep existing)
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLLMClient } from "@stella/core";
import { buildPrimitives } from "./primitives.js";

let root: string;
let vault: string;
let gmem: string;
let traces: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "prim-"));
  vault = mkdtempSync(join(tmpdir(), "vault-"));
  gmem = mkdtempSync(join(tmpdir(), "gmem-"));
  traces = mkdtempSync(join(tmpdir(), "traces-"));
  require("node:fs").writeFileSync(join(vault, "Home.md"), "# Home\n\nthink.");
});
afterEach(() => [root, vault, gmem, traces].forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("primitives runWorker observability", () => {
  it("returns non-empty output with a trace footer even when the worker ends empty", async () => {
    const llm = new MockLLMClient([
      { content: "", toolCalls: [{ id: "1", name: "blackboard", arguments: { op: "write", path: "x.md", content: "y" } }] },
      { content: "", toolCalls: [] },
    ]);
    const prim = buildPrimitives(root, { vaultDir: vault, llm, memoryGlobalDir: gmem, traceDir: traces });
    const out = await prim.runWorker("documenter", "doc it");
    expect(out).toMatch(/trace:/);
    expect(out).toMatch(/blackboard×1/);
    expect(existsSync(join(traces, "agents"))).toBe(true);
  });

  it("adds .stella/ to the target repo .gitignore on run", async () => {
    const prim = buildPrimitives(root, { vaultDir: vault, llm: new MockLLMClient([{ content: "done", toolCalls: [] }]), memoryGlobalDir: gmem, traceDir: traces });
    await prim.runWorker("documenter", "x");
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toMatch(/\.stella\//);
  });

  it("exposes a Memory instance", () => {
    const prim = buildPrimitives(root, { vaultDir: vault, llm: new MockLLMClient([]), memoryGlobalDir: gmem, traceDir: traces });
    expect(prim.memory).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run apps/server/src/primitives.test.ts`
Expected: FAIL — `memoryGlobalDir`/`traceDir` unknown, `prim.memory` undefined, no footer.

- [ ] **Step 3: Implement primitives changes**

Replace the imports block and `Primitives`/`BuildPrimitivesOptions`/`buildPrimitives` in `apps/server/src/primitives.ts`:

```ts
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { readFile, writeFile, appendFile } from "node:fs/promises";
import type { LLMClient } from "@stella/core";
import {
  Blackboard, GateRunner, ToolRegistry, WorkerRunner, MockLLMClient, DeepSeekClient,
  Memory, MemoryStore, WorkerTracer,
  fsTool, shellTool, gitTool, blackboardTool, webTool, memoryTool,
} from "@stella/core";
import type { WorkerDef } from "@stella/shared";

export interface Primitives {
  root: string;
  blackboard: Blackboard;
  memory: Memory;
  gates: GateRunner;
  registry: ToolRegistry;
  workers: WorkerRunner;
  roster: Record<string, WorkerDef>;
  runWorker(role: string, instruction: string): Promise<string>;
}

export interface BuildPrimitivesOptions {
  vaultDir: string;
  llm?: LLMClient;
  gateRunScript?: (script: string, cwd: string) => Promise<{ ok: boolean; output: string }>;
  log?: (event: string, detail?: string) => void;
  /** Global memory dir (default ~/notes/wiki/stella-memory). */
  memoryGlobalDir?: string;
  /** Directory to hold per-agent traces under an `agents/` subdir. */
  traceDir?: string;
}
```

Keep `makeDefaultLLM` as-is. In `defaultRoster()`, add `"memory"` to every role's tool list (all six):

```ts
return {
  researcher: mk("researcher", "Research the task; gather repo and web context.", ["fs", "web", "blackboard", "memory"]),
  proposer: mk("proposer", "Propose a design approach for the design council.", ["blackboard", "memory"]),
  "red-teamer": mk("red-teamer", "Attack the proposed design; surface disagreements.", ["blackboard", "memory"]),
  coder: mk("coder", "Implement only the files named in your instruction. Write source only — do not run package installers or modify package.json; dependency setup and gates are handled for you.", ["fs", "shell", "blackboard", "memory"]),
  "test-writer": mk("test-writer", "Write tests per the test strategy.", ["fs", "shell", "blackboard", "memory"]),
  documenter: mk("documenter", "Document the delivered work.", ["fs", "blackboard", "memory"]),
};
```

Add a helper (module scope) and rewrite `buildPrimitives`:

```ts
async function ensureStellaGitignored(root: string): Promise<void> {
  const gi = join(root, ".gitignore");
  try {
    let cur = "";
    try { cur = await readFile(gi, "utf8"); } catch { /* no .gitignore yet */ }
    if (/^\.stella\/?$/m.test(cur)) return;
    await appendFile(gi, (cur && !cur.endsWith("\n") ? "\n" : "") + ".stella/\n");
  } catch {
    // best-effort — never break a run over a gitignore edit
  }
}

export function buildPrimitives(root: string, opts: BuildPrimitivesOptions): Primitives {
  const llm = opts.llm ?? makeDefaultLLM();
  const blackboard = new Blackboard(root);
  const globalDir = opts.memoryGlobalDir ?? process.env.STELLA_MEMORY_DIR ?? join(homedir(), "notes", "wiki", "stella-memory");
  const memory = new Memory(new MemoryStore(globalDir, "global"), new MemoryStore(join(root, ".stella", "memory"), "project"));
  const traceBase = opts.traceDir ?? process.env.STELLA_TRACE_DIR ?? (process.env.ORCH_LOG_FILE ? dirname(process.env.ORCH_LOG_FILE) : join(root, ".logs"));
  const registry = new ToolRegistry()
    .register(fsTool).register(shellTool).register(gitTool).register(blackboardTool).register(webTool).register(memoryTool);
  const workers = new WorkerRunner({ llm, registry, vaultDir: opts.vaultDir, log: opts.log });
  const gates = new GateRunner(root, opts.gateRunScript ? { runScript: opts.gateRunScript } : {});
  const roster = defaultRoster();

  const runWorker = async (role: string, instruction: string): Promise<string> => {
    const def = roster[role];
    if (!def) return `unknown role: ${role}`;
    const runId = `${role}-${Date.now().toString(36)}`;
    const tracer = new WorkerTracer(join(traceBase, "agents", `${runId}.jsonl`));
    await ensureStellaGitignored(root);
    const res = await workers.run(def, instruction, { root, blackboard, memory, role, runId }, { tracer });
    const toolStr = Object.entries(res.toolCounts).map(([k, v]) => `${k}×${v}`).join(" ") || "none";
    const footer = `\n\n--- ${role} · ${res.iterations} iters · ${res.toolCalls.length} tools (${toolStr})${res.escalated ? " · ESCALATED" : ""} · trace: ${res.tracePath ?? "n/a"}`;
    return res.output + footer;
  };

  return { root, blackboard, memory, gates, registry, workers, roster, runWorker };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run apps/server/src/primitives.test.ts`
Expected: PASS.

- [ ] **Step 5: Full package typecheck + tests**

Run: `pnpm -r typecheck && pnpm vitest run`
Expected: typecheck clean; all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/index.ts apps/server/src/primitives.ts apps/server/src/primitives.test.ts
git commit -m "feat(server): wire memory + per-agent tracing into primitives; run footer + .stella gitignore"
```

---

## Task 9: Orchestrator curation MCP tools + env docs

**Files:**
- Modify: `apps/server/src/mcp.ts`, `apps/server/.env.example`
- Test: `apps/server/src/mcp.test.ts` (add a focused test that exercises the primitives-backed curation path; if MCP registration is hard to unit-test, test via `state.primitives().memory`)

**Interfaces:**
- Consumes: `Primitives.memory` (Task 8).
- Produces: MCP tools `memory_list`, `memory_read`, `memory_candidates`, `memory_promote`, `memory_write`, `memory_forget`.

- [ ] **Step 1: Write the failing test** (drive the curation surface through state/primitives, which the MCP tools call)

```ts
// apps/server/src/mcp.test.ts  (add; keep existing)
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLLMClient } from "@stella/core";
import { createOrchestratorState } from "./state.js";

let root: string; let vault: string; let gmem: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mcp-"));
  vault = mkdtempSync(join(tmpdir(), "vault-"));
  gmem = mkdtempSync(join(tmpdir(), "gmem-"));
  writeFileSync(join(vault, "Home.md"), "# Home\n\nthink.");
});
afterEach(() => [root, vault, gmem].forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("memory curation via primitives", () => {
  it("write -> list -> read -> forget on global scope", async () => {
    process.env.STELLA_MEMORY_DIR = gmem;
    const state = createOrchestratorState(root, vault, { llm: new MockLLMClient([]) });
    const mem = state.primitives().memory;
    await mem.global.writeEntry(
      { name: "n1", description: "d1", scope: "global", type: "reference", confidence: "high", tags: [], source_run: "orchestrator", created: "t", updated: "t" },
      "the fact",
    );
    expect(await mem.global.compileIndex()).toContain("n1");
    expect(await mem.global.readEntry("n1")).toContain("the fact");
    await mem.global.forget("n1");
    expect(await mem.global.compileIndex()).not.toContain("n1");
    delete process.env.STELLA_MEMORY_DIR;
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run apps/server/src/mcp.test.ts`
Expected: FAIL initially only if `state`/`primitives.memory` not threaded — if Task 8 is complete this test should already PASS for the primitives path. If it PASSES, proceed to add the MCP tools (Step 3) which is the deliverable; the test guards the backing behavior.

- [ ] **Step 3: Register curation tools in `mcp.ts`** (add inside `createMcpServer`, before `return server;`)

```ts
const mem = () => state.primitives().memory;
const scopeArg = z.enum(["global", "project"]);

server.registerTool(
  "memory_list",
  { description: "List durable memory (both scopes, or one).", inputSchema: { scope: scopeArg.optional() } },
  async ({ scope }) => {
    log("memory_list", scope);
    const text = scope ? await mem().store(scope).compileIndex() : await mem().compileIndex();
    return { content: [{ type: "text" as const, text: text || "(empty)" }] };
  },
);

server.registerTool(
  "memory_read",
  { description: "Read a durable memory entry.", inputSchema: { scope: scopeArg, name: z.string() } },
  async ({ scope, name }) => {
    log("memory_read", `${scope}:${name}`);
    return { content: [{ type: "text" as const, text: await mem().store(scope).readEntry(name) }] };
  },
);

server.registerTool(
  "memory_candidates",
  { description: "List proposed (not yet promoted) memory candidates.", inputSchema: { scope: scopeArg } },
  async ({ scope }) => {
    log("memory_candidates", scope);
    const cs = await mem().store(scope).listCandidates();
    return { content: [{ type: "text" as const, text: cs.map((c) => `${c.id} · ${c.title} · by ${c.proposedBy} (${c.run})`).join("\n") || "(none)" }] };
  },
);

server.registerTool(
  "memory_promote",
  {
    description: "Promote a candidate into durable memory (curated). Provide the final name/description; type/confidence/tags/body optional (body defaults to the candidate's).",
    inputSchema: { scope: scopeArg, id: z.string(), name: z.string(), description: z.string(), type: z.string().optional(), confidence: z.string().optional(), body: z.string().optional() },
  },
  async ({ scope, id, name, description, type, confidence, body }) => {
    log("memory_promote", `${scope}:${id}->${name}`);
    await mem().store(scope).promote(id, { name, description, type, confidence, body });
    return { content: [{ type: "text" as const, text: `promoted ${id} -> ${name} (${scope})` }] };
  },
);

server.registerTool(
  "memory_write",
  {
    description: "Write a durable memory entry directly (curated). Frontmatter is validated.",
    inputSchema: { scope: scopeArg, name: z.string(), description: z.string(), body: z.string(), type: z.string().optional(), confidence: z.string().optional() },
  },
  async ({ scope, name, description, body, type, confidence }) => {
    log("memory_write", `${scope}:${name}`);
    const now = new Date().toISOString();
    await mem().store(scope).writeEntry(
      // validated inside writeEntry via the schema
      { name, description, scope, type: (type ?? "project") as never, confidence: (confidence ?? "medium") as never, tags: [], source_run: "orchestrator", created: now, updated: now },
      body,
    );
    return { content: [{ type: "text" as const, text: `wrote ${scope}:${name}` }] };
  },
);

server.registerTool(
  "memory_forget",
  { description: "Delete a durable memory entry.", inputSchema: { scope: scopeArg, name: z.string() } },
  async ({ scope, name }) => {
    log("memory_forget", `${scope}:${name}`);
    await mem().store(scope).forget(name);
    return { content: [{ type: "text" as const, text: `forgot ${scope}:${name}` }] };
  },
);
```

Note: `writeEntry` re-validates through `MemoryEntryFrontmatterSchema`, so the `as never` casts only satisfy TS for the optional string→enum inputs; invalid values are rejected at runtime with a structured zod error surfaced by the MCP layer.

- [ ] **Step 4: Document env vars** — append to `apps/server/.env.example`:

```
STELLA_MEMORY_DIR=          # global memory dir (default ~/notes/wiki/stella-memory)
STELLA_TRACE_DIR=           # dir for per-agent traces under agents/ (default: dir of ORCH_LOG_FILE, else <repo>/.logs)
```

- [ ] **Step 5: Run test + full suite + typecheck**

Run: `pnpm vitest run apps/server/src/mcp.test.ts && pnpm -r typecheck && pnpm vitest run`
Expected: PASS; typecheck clean; all tests green.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/mcp.ts apps/server/src/mcp.test.ts apps/server/.env.example
git commit -m "feat(server): orchestrator memory curation MCP tools + env docs"
```

---

## Self-Review (completed by plan author)

**Spec coverage:**
- §1/#1 empty output → Task 6 (fallback) + Task 8 (footer). ✓
- §1/#2 logs → Task 5 (JSONL trace) + Task 8 (trace wired, footer). ✓
- §1/#3 thinking → Task 6 (`res.reasoning` → tracer + sidecar). ✓
- §1/#4 memory → Tasks 1,3,4 (schemas/store/tool), Task 7 (inject), Task 8 (wire), Task 9 (curation). ✓
- Global at vault dir / frontmatter required → Task 3 (validated), Task 8 (default `~/notes/wiki/stella-memory`). ✓
- In-project auto-gitignore → Task 8 (`ensureStellaGitignored`). ✓
- All six roles get tool → Task 8 roster. ✓
- Token usage → Task 2. ✓
- Testing (§9) → each task ships tests incl. the empty-output regression (Task 6). ✓

**Placeholder scan:** none — every step has concrete code/commands.

**Type consistency:** `MemoryStore`/`Memory`/`memoryTool`/`WorkerTracer`/`WorkerRunResult` fields (`toolCounts`, `filesTouched`, `tokens`, `tracePath`)/`ToolContext` (`memory`,`role`,`runId`)/`buildWorkerSystemPrompt` `memoryIndex`/`Primitives.memory` are used identically across Tasks 1–9. `run(worker, instruction, ctx, { tracer })` signature matches between Task 6 (def) and Task 8 (call). ✓

**Note on Task 9 Step 2:** if the primitives path already satisfies the test after Task 8, that's expected — the MCP tools in Step 3 are the deliverable, guarded by the backing-behavior test.
