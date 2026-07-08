# stella-orchestrator-v2 — Plan 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the monorepo, the Zod primitive-surface types, and the how-claude-thinks injection pipeline — all deterministic and fully tested, with zero LLM/network dependency.

**Architecture:** pnpm+turbo TS monorepo. `packages/shared` is the single source of truth (Zod schemas → types). `packages/thinking` syncs the 14 vault pages into a vendored copy, compiles them into one injectable block (Heuristics-Index first, frontmatter stripped, wikilinks flattened), and builds a per-worker system prompt. No `core`/server yet — those are Plans 2–3.

**Tech Stack:** TypeScript (strict, ESM), pnpm via corepack, turbo, Zod, vitest, tsx.

## Global Constraints

- **Runtime:** Node ≥ 20. ESM only (`"type": "module"` everywhere).
- **Package manager:** pnpm via `corepack` — pnpm is NOT on PATH; always invoke `corepack pnpm …` (carried lesson).
- **TypeScript:** `strict: true`, `noUncheckedIndexedAccess: true`; **no `any` in public contracts** (carried lesson).
- **Schema-first:** every shared type is a Zod schema in `packages/shared`; TS types are `z.infer`, never hand-written duplicates.
- **Framework source of truth:** vault `~/notes/wiki/how-claude-thinks/` is canonical; the repo uses a **vendored** copy under `packages/thinking/vault/`. Injection order = **Heuristics-Index first**, then the 12 substance pages; `Home.md` is excluded from injection (it is a map, not doctrine).
- **Commits:** granular, conventional-commit style (`chore:`/`feat:`/`test:`/`docs:`), one per task minimum.
- **Identity:** git user `Stella <you@example.com>` (already set locally).

---

## File structure (created by this plan)

```
stella-orchestrator-v2/
├─ package.json                      root: workspaces, scripts, devDeps
├─ pnpm-workspace.yaml               packages/* + apps/*
├─ turbo.json                        build/typecheck pipeline
├─ tsconfig.base.json                strict ESM base
├─ vitest.config.ts                  root test runner across packages
├─ .gitignore                        node_modules, dist, .data, .env, .turbo
├─ .env.example                      documented env surface
├─ packages/
│  ├─ shared/
│  │  ├─ package.json                @stella/shared
│  │  ├─ tsconfig.json
│  │  └─ src/
│  │     ├─ index.ts                 barrel export
│  │     ├─ enums.ts                 Role, Mode, PipelineStage, GateKind
│  │     ├─ worker.ts                WorkerDef, ModelConfig
│  │     ├─ tools.ts                 ToolCall, ToolResult
│  │     ├─ run.ts                   GateResult, BlackboardEntry, RunState, Escalation
│  │     ├─ enums.test.ts
│  │     ├─ worker.test.ts
│  │     └─ run.test.ts
│  └─ thinking/
│     ├─ package.json                @stella/thinking
│     ├─ tsconfig.json
│     ├─ vault/                       vendored pages (populated by sync)
│     └─ src/
│        ├─ index.ts                 barrel export
│        ├─ sync.ts                  copy vault pages → vendored
│        ├─ compile.ts               strip frontmatter, flatten links, order, join
│        ├─ inject.ts                buildWorkerSystemPrompt(...)
│        ├─ constants.ts             PAGE_ORDER, PREAMBLE, ROLE_EMPHASIS
│        ├─ fixtures/                 tiny fake vault for deterministic tests
│        │  ├─ Heuristics-Index.md
│        │  ├─ The-Substrate.md
│        │  └─ Home.md
│        ├─ compile.test.ts
│        └─ inject.test.ts
```

---

### Task 1: Monorepo skeleton

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `vitest.config.ts`, `.gitignore`, `.env.example`

**Interfaces:**
- Consumes: nothing (root task).
- Produces: `corepack pnpm install`, `corepack pnpm typecheck`, `corepack pnpm test` all runnable from repo root.

- [ ] **Step 1: Create `.gitignore`**

```gitignore
node_modules/
dist/
.turbo/
.data/
.env
*.tsbuildinfo
```

- [ ] **Step 2: Create root `package.json`**

```json
{
  "name": "stella-orchestrator-v2",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@9.12.0",
  "engines": { "node": ">=20" },
  "scripts": {
    "build": "turbo run build",
    "typecheck": "turbo run typecheck",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "devDependencies": {
    "@types/node": "^22",
    "turbo": "^2",
    "typescript": "^5.5",
    "tsx": "^4",
    "vitest": "^2"
  }
}
```

- [ ] **Step 3: Create `pnpm-workspace.yaml`**

```yaml
packages:
  - "packages/*"
  - "apps/*"
```

- [ ] **Step 4: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "verbatimModuleSyntax": true,
    "declaration": true,
    "sourceMap": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

- [ ] **Step 5: Create `turbo.json`**

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "typecheck": { "dependsOn": ["^build"] }
  }
}
```

- [ ] **Step 6: Create `vitest.config.ts`**

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts"],
    environment: "node",
  },
});
```

- [ ] **Step 7: Create `.env.example`**

```bash
# DeepSeek worker backend (absent => MOCK deterministic mode)
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-v4-pro

# Git identity used by the git tool when committing in the target repo
GIT_USER_NAME=
GIT_USER_EMAIL=

# Orchestrator defaults
ORCH_MODE=delegated          # auto | delegated | gated
STORAGE_DRIVER=file          # file | memory
```

- [ ] **Step 8: Enable pnpm and install**

Run:
```bash
corepack enable
corepack pnpm install
```
Expected: lockfile created, no packages to build yet, exit 0.

- [ ] **Step 9: Verify typecheck runs (vacuously) and commit**

Run: `corepack pnpm typecheck`
Expected: turbo finds no package `typecheck` tasks yet → exit 0.

```bash
git add -A
git commit -m "chore: scaffold pnpm+turbo monorepo skeleton"
```

---

### Task 2: `shared` — enums + worker schema

**Files:**
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/src/index.ts`, `packages/shared/src/enums.ts`, `packages/shared/src/worker.ts`
- Test: `packages/shared/src/enums.test.ts`, `packages/shared/src/worker.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `Role` = enum of `"researcher" | "proposer" | "red-teamer" | "coder" | "test-writer" | "documenter"`
  - `Mode` = `"auto" | "delegated" | "gated"`
  - `PipelineStage`, `GateKind` enums
  - `WorkerDef` type: `{ role: Role; initialPrompt: string; skills: string[]; tools: string[]; model: ModelConfig }`
  - `ModelConfig` type: `{ name: string; thinking: boolean; reasoningEffort: "low"|"medium"|"high"|"max"; maxOutputTokens: number }`

- [ ] **Step 1: Create `packages/shared/package.json`**

```json
{
  "name": "@stella/shared",
  "version": "0.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "scripts": { "typecheck": "tsc --noEmit" },
  "dependencies": { "zod": "^3.23" },
  "devDependencies": { "typescript": "^5.5" }
}
```

- [ ] **Step 2: Create `packages/shared/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true },
  "include": ["src"]
}
```

- [ ] **Step 3: Write the failing test `packages/shared/src/enums.test.ts`**

```typescript
import { describe, it, expect } from "vitest";
import { RoleSchema, ModeSchema } from "./enums.js";

describe("enums", () => {
  it("accepts a valid role", () => {
    expect(RoleSchema.parse("coder")).toBe("coder");
  });
  it("rejects an unknown role", () => {
    expect(() => RoleSchema.parse("architect")).toThrow();
  });
  it("accepts valid modes", () => {
    expect(ModeSchema.parse("delegated")).toBe("delegated");
  });
});
```

Note: `architect` is intentionally rejected — it is a **driver** reasoning role, not a DeepSeek worker role.

- [ ] **Step 4: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/shared/src/enums.test.ts`
Expected: FAIL — `Cannot find module './enums.js'`.

- [ ] **Step 5: Implement `packages/shared/src/enums.ts`**

```typescript
import { z } from "zod";

export const RoleSchema = z.enum([
  "researcher",
  "proposer",
  "red-teamer",
  "coder",
  "test-writer",
  "documenter",
]);
export type Role = z.infer<typeof RoleSchema>;

export const ModeSchema = z.enum(["auto", "delegated", "gated"]);
export type Mode = z.infer<typeof ModeSchema>;

export const PipelineStageSchema = z.enum([
  "research",
  "architect",
  "design-council",
  "plan",
  "test-strategy",
  "implement",
  "gates",
  "review",
  "document",
  "commit",
]);
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const GateKindSchema = z.enum(["typecheck", "lint", "build", "test"]);
export type GateKind = z.infer<typeof GateKindSchema>;
```

- [ ] **Step 6: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/shared/src/enums.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Write the failing test `packages/shared/src/worker.test.ts`**

```typescript
import { describe, it, expect } from "vitest";
import { WorkerDefSchema } from "./worker.js";

const valid = {
  role: "coder",
  initialPrompt: "You implement code.",
  skills: ["namespace-scope-lock"],
  tools: ["fs", "shell"],
  model: { name: "deepseek-v4-pro", thinking: true, reasoningEffort: "max", maxOutputTokens: 216000 },
};

describe("WorkerDef", () => {
  it("parses a valid worker", () => {
    expect(WorkerDefSchema.parse(valid).role).toBe("coder");
  });
  it("rejects a bad reasoningEffort", () => {
    expect(() => WorkerDefSchema.parse({ ...valid, model: { ...valid.model, reasoningEffort: "ultra" } })).toThrow();
  });
});
```

- [ ] **Step 8: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/shared/src/worker.test.ts`
Expected: FAIL — `Cannot find module './worker.js'`.

- [ ] **Step 9: Implement `packages/shared/src/worker.ts`**

```typescript
import { z } from "zod";
import { RoleSchema } from "./enums.js";

export const ModelConfigSchema = z.object({
  name: z.string().min(1),
  thinking: z.boolean(),
  reasoningEffort: z.enum(["low", "medium", "high", "max"]),
  maxOutputTokens: z.number().int().positive(),
});
export type ModelConfig = z.infer<typeof ModelConfigSchema>;

export const WorkerDefSchema = z.object({
  role: RoleSchema,
  initialPrompt: z.string().min(1),
  skills: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  model: ModelConfigSchema,
});
export type WorkerDef = z.infer<typeof WorkerDefSchema>;
```

- [ ] **Step 10: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/shared/src/worker.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 11: Create the barrel `packages/shared/src/index.ts` and commit**

```typescript
export * from "./enums.js";
export * from "./worker.js";
export * from "./tools.js";
export * from "./run.js";
```

Note: `./tools.js` and `./run.js` are created in Task 3; if typechecking between tasks, add them there first or temporarily comment those two lines until Task 3 lands.

```bash
git add packages/shared
git commit -m "feat(shared): role/mode enums and worker schema with tests"
```

---

### Task 3: `shared` — tool, gate, blackboard, run schemas

**Files:**
- Create: `packages/shared/src/tools.ts`, `packages/shared/src/run.ts`
- Test: `packages/shared/src/run.test.ts`

**Interfaces:**
- Consumes: `enums.ts` (`GateKind`, `PipelineStage`).
- Produces:
  - `ToolCall` = `{ tool: string; op: string; args: Record<string, unknown> }`
  - `ToolResult` = `{ ok: boolean; output: string; error?: string }`
  - `GateResult` = `{ kind: GateKind; passed: boolean; output: string }`
  - `BlackboardEntry` = `{ path: string; content: string; byRole: Role | "driver" }`
  - `RunState` = `{ runId: string; stage: PipelineStage; mode: Mode; iterations: Record<string,number>; escalated: boolean }`

- [ ] **Step 1: Write the failing test `packages/shared/src/run.test.ts`**

```typescript
import { describe, it, expect } from "vitest";
import { GateResultSchema, RunStateSchema } from "./run.js";

describe("run schemas", () => {
  it("parses a gate result", () => {
    const g = GateResultSchema.parse({ kind: "test", passed: false, output: "1 failing" });
    expect(g.passed).toBe(false);
  });
  it("defaults iterations to empty and escalated to false", () => {
    const s = RunStateSchema.parse({ runId: "r1", stage: "implement", mode: "delegated" });
    expect(s.escalated).toBe(false);
    expect(s.iterations).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/shared/src/run.test.ts`
Expected: FAIL — `Cannot find module './run.js'`.

- [ ] **Step 3: Implement `packages/shared/src/tools.ts`**

```typescript
import { z } from "zod";

export const ToolCallSchema = z.object({
  tool: z.string().min(1),
  op: z.string().min(1),
  args: z.record(z.string(), z.unknown()).default({}),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ToolResultSchema = z.object({
  ok: z.boolean(),
  output: z.string(),
  error: z.string().optional(),
});
export type ToolResult = z.infer<typeof ToolResultSchema>;
```

- [ ] **Step 4: Implement `packages/shared/src/run.ts`**

```typescript
import { z } from "zod";
import { GateKindSchema, PipelineStageSchema, ModeSchema, RoleSchema } from "./enums.js";

export const GateResultSchema = z.object({
  kind: GateKindSchema,
  passed: z.boolean(),
  output: z.string(),
});
export type GateResult = z.infer<typeof GateResultSchema>;

export const BlackboardEntrySchema = z.object({
  path: z.string().min(1),
  content: z.string(),
  byRole: z.union([RoleSchema, z.literal("driver")]),
});
export type BlackboardEntry = z.infer<typeof BlackboardEntrySchema>;

export const RunStateSchema = z.object({
  runId: z.string().min(1),
  stage: PipelineStageSchema,
  mode: ModeSchema,
  iterations: z.record(z.string(), z.number().int().nonnegative()).default({}),
  escalated: z.boolean().default(false),
});
export type RunState = z.infer<typeof RunStateSchema>;
```

- [ ] **Step 5: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/shared/src/run.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Verify the whole shared package typechecks and commit**

Run: `corepack pnpm --filter @stella/shared typecheck`
Expected: exit 0 (barrel now resolves all four modules).

```bash
git add packages/shared
git commit -m "feat(shared): tool, gate, blackboard, and run-state schemas"
```

---

### Task 4: `thinking` — sync script (vault → vendored)

**Files:**
- Create: `packages/thinking/package.json`, `packages/thinking/tsconfig.json`, `packages/thinking/src/sync.ts`, `packages/thinking/src/constants.ts`
- Create fixtures: `packages/thinking/src/fixtures/Heuristics-Index.md`, `packages/thinking/src/fixtures/The-Substrate.md`, `packages/thinking/src/fixtures/Home.md`
- Test: `packages/thinking/src/sync.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `syncVault(srcDir: string, destDir: string): string[]` — copies every `*.md` from `srcDir` to `destDir`, returns the list of copied basenames. Default source is `~/notes/wiki/how-claude-thinks`.

- [ ] **Step 1: Create `packages/thinking/package.json`**

```json
{
  "name": "@stella/thinking",
  "version": "0.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "sync:thinking": "tsx src/sync.ts"
  },
  "dependencies": { "@stella/shared": "workspace:*" },
  "devDependencies": { "typescript": "^5.5", "tsx": "^4" }
}
```

- [ ] **Step 2: Create `packages/thinking/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true },
  "include": ["src"]
}
```

- [ ] **Step 3: Create fixtures**

`packages/thinking/src/fixtures/Heuristics-Index.md`:
```markdown
---
title: Heuristics Index
---
# Heuristics
- Evidence before assertions.
- Verify [[Verification-and-Doneness]] before claiming done.
```

`packages/thinking/src/fixtures/The-Substrate.md`:
```markdown
---
title: Substrate
---
# The Substrate
Context beats weights. See [[Heuristics-Index]].
```

`packages/thinking/src/fixtures/Home.md`:
```markdown
---
title: Home
---
# Home
Map only — must be EXCLUDED from injection.
```

- [ ] **Step 4: Write the failing test `packages/thinking/src/sync.test.ts`**

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncVault } from "./sync.js";

let dest: string;
const src = join(import.meta.dirname, "fixtures");

beforeEach(() => { dest = mkdtempSync(join(tmpdir(), "thinking-")); });
afterEach(() => { rmSync(dest, { recursive: true, force: true }); });

describe("syncVault", () => {
  it("copies every markdown page and reports them", () => {
    const copied = syncVault(src, dest);
    expect(copied.sort()).toEqual(["Heuristics-Index.md", "Home.md", "The-Substrate.md"]);
    expect(readdirSync(dest).sort()).toEqual(["Heuristics-Index.md", "Home.md", "The-Substrate.md"]);
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/thinking/src/sync.test.ts`
Expected: FAIL — `Cannot find module './sync.js'`.

- [ ] **Step 6: Implement `packages/thinking/src/constants.ts`**

```typescript
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_VAULT_SRC = join(homedir(), "notes", "wiki", "how-claude-thinks");

/** Injection order: Heuristics-Index first, then the 12 substance pages. Home is excluded. */
export const PAGE_ORDER = [
  "Heuristics-Index",
  "The-Substrate",
  "Problem-Intake",
  "Scoping",
  "Scaling-Up-and-Down",
  "Information-and-Evidence",
  "Decomposition-and-Planning",
  "Drawing-Conclusions",
  "Handling-Uncertainty",
  "Debugging-and-Diagnosis",
  "Verification-and-Doneness",
  "Failure-Modes",
  "Non-Dev-Problems",
] as const;

export const EXCLUDE_FROM_INJECTION = new Set(["Home"]);
```

- [ ] **Step 7: Implement `packages/thinking/src/sync.ts`**

```typescript
import { mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_VAULT_SRC } from "./constants.js";

export function syncVault(srcDir: string, destDir: string): string[] {
  mkdirSync(destDir, { recursive: true });
  const pages = readdirSync(srcDir).filter((f) => f.endsWith(".md"));
  for (const page of pages) copyFileSync(join(srcDir, page), join(destDir, page));
  return pages;
}

// CLI entrypoint: `pnpm --filter @stella/thinking sync:thinking`
if (import.meta.url === `file://${process.argv[1]}`) {
  const dest = join(import.meta.dirname, "..", "vault");
  const copied = syncVault(DEFAULT_VAULT_SRC, dest);
  console.log(`Synced ${copied.length} pages → ${dest}`);
}
```

- [ ] **Step 8: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/thinking/src/sync.test.ts`
Expected: PASS (1 test).

- [ ] **Step 9: Commit**

```bash
git add packages/thinking
git commit -m "feat(thinking): vault→vendored sync with fixtures and test"
```

---

### Task 5: `thinking` — compiler

**Files:**
- Create: `packages/thinking/src/compile.ts`
- Test: `packages/thinking/src/compile.test.ts`

**Interfaces:**
- Consumes: `constants.ts` (`PAGE_ORDER`, `EXCLUDE_FROM_INJECTION`).
- Produces: `compileThinking(vaultDir: string): string` — reads vendored pages, strips YAML frontmatter, flattens `[[wikilinks]]` to their page name, orders by `PAGE_ORDER` (unknown pages appended alphabetically), excludes `Home`, joins with `\n\n---\n\n`.

- [ ] **Step 1: Write the failing test `packages/thinking/src/compile.test.ts`**

```typescript
import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { compileThinking } from "./compile.js";

const fixtures = join(import.meta.dirname, "fixtures");

describe("compileThinking", () => {
  const out = () => compileThinking(fixtures);

  it("strips YAML frontmatter", () => {
    expect(out()).not.toContain("title:");
  });
  it("flattens wikilinks to plain text", () => {
    expect(out()).not.toContain("[[");
    expect(out()).toContain("Verification-and-Doneness");
  });
  it("excludes Home.md", () => {
    expect(out()).not.toContain("must be EXCLUDED");
  });
  it("orders Heuristics-Index before The-Substrate", () => {
    const text = out();
    expect(text.indexOf("# Heuristics")).toBeLessThan(text.indexOf("# The Substrate"));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/thinking/src/compile.test.ts`
Expected: FAIL — `Cannot find module './compile.js'`.

- [ ] **Step 3: Implement `packages/thinking/src/compile.ts`**

```typescript
import { readdirSync, readFileSync } from "node:fs";
import { join, basename } from "node:path";
import { PAGE_ORDER, EXCLUDE_FROM_INJECTION } from "./constants.js";

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

function flattenWikilinks(md: string): string {
  // [[Page]] and [[Page#sec|alias]] -> "Page"
  return md.replace(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g, "$1");
}

function orderIndex(name: string): number {
  const i = (PAGE_ORDER as readonly string[]).indexOf(name);
  return i === -1 ? PAGE_ORDER.length : i;
}

export function compileThinking(vaultDir: string): string {
  const names = readdirSync(vaultDir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => basename(f, ".md"))
    .filter((n) => !EXCLUDE_FROM_INJECTION.has(n))
    .sort((a, b) => orderIndex(a) - orderIndex(b) || a.localeCompare(b));

  return names
    .map((n) => flattenWikilinks(stripFrontmatter(readFileSync(join(vaultDir, `${n}.md`), "utf8"))).trim())
    .join("\n\n---\n\n");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/thinking/src/compile.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/thinking/src/compile.ts packages/thinking/src/compile.test.ts
git commit -m "feat(thinking): compile pages (strip frontmatter, flatten links, order)"
```

---

### Task 6: `thinking` — injector + barrel

**Files:**
- Create: `packages/thinking/src/inject.ts`, `packages/thinking/src/index.ts`
- Modify: `packages/thinking/src/constants.ts` (add `PREAMBLE`, `ROLE_EMPHASIS`)
- Test: `packages/thinking/src/inject.test.ts`

**Interfaces:**
- Consumes: `compile.ts` (`compileThinking`), `constants.ts` (`PREAMBLE`, `ROLE_EMPHASIS`), `@stella/shared` (`Role`).
- Produces: `buildWorkerSystemPrompt(opts: { role: Role; rolePrompt: string; vaultDir: string; skills?: string[] }): string` — returns `PREAMBLE + role-emphasis + compiled framework + role prompt + skills`, in that order.

- [ ] **Step 1: Add `PREAMBLE` and `ROLE_EMPHASIS` to `packages/thinking/src/constants.ts`**

```typescript
export const PREAMBLE = `You are a worker agent in a multi-agent system. The text below is your reasoning operating manual — adopt these disciplines as your own. It is written in the first person ("I"); read every "I" as "you".`;

export const ROLE_EMPHASIS: Record<string, string> = {
  researcher: "Emphasis: Information-and-Evidence — source seniority, stop conditions, vary the search before concluding absence.",
  proposer: "Emphasis: Scoping, Scaling-Up-and-Down — propose at the right altitude; minimal-complete.",
  "red-teamer": "Emphasis: Drawing-Conclusions, Failure-Modes — generate rivals, seek disconfirmation, attack coherence-not-correctness.",
  coder: "Emphasis: Verification-and-Doneness, Debugging-and-Diagnosis — evidence before assertions; fix causes, not symptoms.",
  "test-writer": "Emphasis: Verification-and-Doneness, Failure-Modes — a test that can't fail proves nothing.",
  documenter: "Emphasis: Non-Dev-Problems (writing) — the reader is the acceptance test.",
};
```

- [ ] **Step 2: Write the failing test `packages/thinking/src/inject.test.ts`**

```typescript
import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { buildWorkerSystemPrompt } from "./inject.js";

const vaultDir = join(import.meta.dirname, "fixtures");

describe("buildWorkerSystemPrompt", () => {
  const prompt = buildWorkerSystemPrompt({
    role: "coder",
    rolePrompt: "Implement only the files named in your instruction.",
    vaultDir,
    skills: ["namespace-scope-lock"],
  });

  it("starts with the preamble", () => {
    expect(prompt.startsWith("You are a worker agent")).toBe(true);
  });
  it("includes the role emphasis for coder", () => {
    expect(prompt).toContain("Emphasis: Verification-and-Doneness");
  });
  it("includes the compiled framework body", () => {
    expect(prompt).toContain("# Heuristics");
  });
  it("includes the role prompt and skills", () => {
    expect(prompt).toContain("Implement only the files named");
    expect(prompt).toContain("namespace-scope-lock");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `corepack pnpm vitest run packages/thinking/src/inject.test.ts`
Expected: FAIL — `Cannot find module './inject.js'`.

- [ ] **Step 4: Implement `packages/thinking/src/inject.ts`**

```typescript
import type { Role } from "@stella/shared";
import { compileThinking } from "./compile.js";
import { PREAMBLE, ROLE_EMPHASIS } from "./constants.js";

export interface BuildPromptOptions {
  role: Role;
  rolePrompt: string;
  vaultDir: string;
  skills?: string[];
}

export function buildWorkerSystemPrompt(opts: BuildPromptOptions): string {
  const emphasis = ROLE_EMPHASIS[opts.role] ?? "";
  const framework = compileThinking(opts.vaultDir);
  const skills = (opts.skills ?? []).length
    ? `\n\n## Skills\n${(opts.skills ?? []).map((s) => `- ${s}`).join("\n")}`
    : "";
  return [
    PREAMBLE,
    emphasis,
    "---",
    framework,
    "---",
    `## Your role\n${opts.rolePrompt}${skills}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
```

- [ ] **Step 5: Implement the barrel `packages/thinking/src/index.ts`**

```typescript
export { syncVault } from "./sync.js";
export { compileThinking } from "./compile.js";
export { buildWorkerSystemPrompt } from "./inject.js";
export type { BuildPromptOptions } from "./inject.js";
export { PAGE_ORDER, PREAMBLE, ROLE_EMPHASIS, DEFAULT_VAULT_SRC } from "./constants.js";
```

- [ ] **Step 6: Run test to verify it passes**

Run: `corepack pnpm vitest run packages/thinking/src/inject.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 7: Full-suite + typecheck gate, then commit**

Run: `corepack pnpm test && corepack pnpm typecheck`
Expected: all tests PASS across both packages; typecheck exit 0.

```bash
git add packages/thinking
git commit -m "feat(thinking): worker system-prompt injector with role emphasis"
```

- [ ] **Step 8: Real-vault smoke (manual, non-blocking)**

Run: `corepack pnpm --filter @stella/thinking sync:thinking`
Expected: `Synced 14 pages → …/packages/thinking/vault`. Then in a REPL/script, `buildWorkerSystemPrompt({ role: "coder", rolePrompt: "x", vaultDir: "<vendored>" })` returns a multi-thousand-token string beginning with the preamble. Commit the vendored copy:

```bash
git add packages/thinking/vault
git commit -m "chore(thinking): vendor how-claude-thinks pages from vault"
```

---

## Self-Review

**Spec coverage (Plan 1 portion):**
- Monorepo skeleton (spec §3) → Task 1 ✓
- `shared` Zod single-source (spec §3, §5) → Tasks 2–3 ✓
- Framework vendored-from-vault, Heuristics-first, Home excluded, preamble, role emphasis (spec §4) → Tasks 4–6 ✓
- MOCK client, tools, gates, worker-runner, state → **deferred to Plan 2** (correctly out of Plan 1 scope) ✓
- MCP server, drivers, integration → **deferred to Plan 3** ✓

**Placeholder scan:** no TBD/TODO; every code step shows real code; every run step shows the exact command + expected result. ✓

**Type consistency:** `Role` excludes reasoning roles consistently (Task 2 test rejects `architect`; Task 6 emphasis keys are all worker roles). `WorkerDef.model.reasoningEffort` enum matches between Task 2 schema and its test. `buildWorkerSystemPrompt` signature identical in Task 6 interface block, implementation, and test. `compileThinking(vaultDir)` signature identical across Tasks 5–6. ✓

---

## Plan series (written just-in-time after each lands)

- **Plan 2 — Core engine:** `DeepSeekClient` + deterministic MOCK; `ToolRegistry` (fs/shell/git/web/blackboard, path-jailed); `Blackboard` store; `GateRunner` (detect + ordered run); `WorkerRunner` (tool-call loop consuming `buildWorkerSystemPrompt`); `StateStore` (FileStorage) + loop-detection/escalation. Deliverable: run one worker end-to-end on MOCK through tools+gates+blackboard.
- **Plan 3 — Server & drivers:** MCP server exposing primitives (stdio); `SKILL.md` Claude-Code driver (pipeline, modes, design-council, gates-before-judge, escalation); `deepseek-v4-pro` CLI driver over the same core; `sample-target/` + full MOCK integration test; live smoke on a real task.

---

## As-built deviations (Plan 1 — foundation, executed 2026-07-08)

Recorded so the plan matches reality (commit history has the detail):

- **Toolchain verified on this box:** Node 24, pnpm 11.10.0 (the plan guessed `pnpm@9.12.0`), TypeScript 5.9, vitest 2.1.9, `@types/node` 24. `package.json` carries the real versions.
- **Turbo dropped.** Turbo 2 can't locate the corepack-managed pnpm binary (`cannot find binary path`), so `turbo run typecheck` fails. Replaced with a single root `tsc --noEmit` over `packages/*/src` (root `tsconfig.json`); `turbo.json` and the `turbo` devDep removed. Supersedes spec §3's "pnpm + turbo". Revisit only if build caching is needed AND pnpm is on PATH.
- **esbuild build-approval.** pnpm 11 blocks dependency build scripts by default; `pnpm-workspace.yaml` approves esbuild (`allowBuilds: { esbuild: true }` + `onlyBuiltDependencies: [esbuild]`) or vitest/tsx can't run.
- **Cross-platform fixes to the plan's code:** tests resolve fixtures via `fileURLToPath(new URL("./fixtures", import.meta.url))` not `import.meta.dirname`; `sync.ts`'s CLI guard uses `pathToFileURL(argv[1])` not string interpolation (the plan's version silently no-ops on Windows).
- **`.gitattributes`** (`* text=auto eol=lf`) added to stop CRLF churn.
- **Per-package `typescript` devDeps dropped** — the root provides it.

**As-built verification:** 16 tests pass (6 files); root `tsc --noEmit` clean; real-vault injection smoke = 126,662-char worker prompt, preamble-first, zero leftover wikilinks.
