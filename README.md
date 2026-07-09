# stella-orchestrator-v2

A **server-only** multi-agent SDLC orchestrator. Reasoning-free **primitives** (DeepSeek workers,
path-jailed tools, deterministic gates, a blackboard) with a swappable **driver**:

- **Claude Code is the brain** (primary) — drives the primitives over MCP, guided by the `orchestrate-v2` skill.
- **`deepseek-v4-pro`** (autonomous) — a CLI orchestrator runs the identical pipeline with no Claude attached.

Claude/DeepSeek *reasons*, DeepSeek workers *generate*, deterministic gates *prove* — and gates always run
**before** the review. The review is contract-conformance: a `reviewer` worker checks the delivered code against the
contracts + plan, the orchestrator curates those findings (dropping false positives, adding misses), and the pipeline
reworks until **every** confirmed finding is fixed — it does not pass on gates-green alone, and escalates the open
findings if it can't converge. Every worker gets the full how-claude-thinks framework injected into its system prompt.

Pipeline: `research → architect → plan → test-strategy → implement → gates → review → document`.

---

## Prerequisites

- **Node ≥ 20** (developed on 24). `corepack` ships with Node; pnpm is always invoked as `corepack pnpm`
  (pnpm is not expected to be on `PATH`).
- Optional: a **DeepSeek API key** for live runs. Without one, everything runs in deterministic **MOCK** mode.

## Install & verify

**Linux / macOS (bash):**
```bash
cd ~/stella-orchestrator-v2
corepack pnpm install
corepack pnpm test         # 130 tests
corepack pnpm typecheck
```

**Windows (PowerShell):**
```powershell
cd C:\Users\Stella\stella-orchestrator-v2
corepack pnpm install
corepack pnpm test
corepack pnpm typecheck
```

## Configure once (optional)

Copy `.env.example` → `.env` at the repo root; the CLI and MCP server load it automatically:

```
DEEPSEEK_API_KEY=sk-...          # absent => MOCK mode
DEEPSEEK_MODEL=deepseek-v4-pro
ORCH_REPO=/abs/path/to/target    # default target repo (else pass --repo / call set_repo)
ORCH_MODE=delegated              # auto | delegated | gated
ORCH_LOG=                        # set to "silent" to mute stderr logs
ORCH_LOG_FILE=                   # also append logs to a file (tail the live run from another process/session)
```

---

## Run — autonomous mode (deepseek-v4-pro drives)

**Linux / macOS:**
```bash
corepack pnpm --filter @stella/server orchestrate --repo /path/to/target --mode delegated "add a health endpoint"
# with .env set, the flags are optional:
corepack pnpm --filter @stella/server orchestrate "add a health endpoint"
```

**Windows (PowerShell):**
```powershell
corepack pnpm --filter '@stella/server' orchestrate --repo C:\path\to\target --mode delegated "add a health endpoint"
```

Stage progress streams to **stderr**; the final `verdict=…` prints to **stdout**. No key ⇒ MOCK (offline, deterministic).

---

## Run — Claude Code mode (Claude is the brain)

Two one-time registrations, then it's available every session.

### 1. Register the MCP server (user scope = every project)

There is no `cwd` field in MCP config, so we use pnpm's `-C <repo>` to run from the workspace no matter where
Claude Code spawns it. The server targets your project because the `orchestrate-v2` skill calls
`set_repo(<your project dir>)` first — you never set `ORCH_REPO` by hand. (To auto-target *without* the skill,
hand-add `"env": { "ORCH_REPO": "${CLAUDE_PROJECT_DIR}" }` to the server's entry in `~/.claude.json`.)

**Linux / macOS:**
```bash
claude mcp add --transport stdio --scope user \
  orchestrate-v2 -- corepack pnpm -C ~/stella-orchestrator-v2 --filter @stella/server mcp
```

**Windows:**
```bash
claude mcp add --transport stdio --scope user orchestrate-v2 -- corepack pnpm -C C:/Users/Stella/stella-orchestrator-v2 --filter @stella/server mcp
```

Verify with `claude mcp list` (should show `orchestrate-v2`). Next session Claude Code has the tools:
`set_repo`, `run_worker`, `blackboard_read/write/list`, `run_gates`, `health`.

### 2. The skill

`orchestrate-v2` lives at `~/.claude/skills/orchestrate-v2/SKILL.md` (auto-discovered next session). It tells Claude
how to drive the pipeline — ask Claude to orchestrate a task, or run `/orchestrate-v2`. The skill instructs Claude to
call `set_repo(<your project dir>)` first, so you never have to set `ORCH_REPO` by hand.

### Is it running? (health & logs)

- Ask Claude to call the **`health`** tool → `{ ok, root, model, live, roles }`.
- Watch **stderr** for `[mcp] server.ready` and per-tool-call lines (`[mcp] run_worker: coder`, …).
- `ORCH_LOG=silent` mutes all logging. (All logs go to stderr — stdout is the MCP JSON-RPC channel.)
- Set **`ORCH_LOG_FILE=<path>`** to *also* append every line to a file — so a separate process (e.g. a second Claude session) can `tail` the live run without touching the MCP stdio channel.

---

## Docs

- Design spec: `docs/superpowers/specs/2026-07-08-stella-orchestrator-v2-design.md`
- Contract-conformance review (reviewer role + rework-until-done): `docs/superpowers/specs/2026-07-09-review-contract-conformance-design.md`
- Implementation plans: `docs/superpowers/plans/`

## Status

- **Tested offline (130 tests):** every unit + a full pipeline integration on MOCK.
- **Needs a real key / MCP client (not yet smoke-tested):** live DeepSeek runs and the MCP stdio round-trip with a client.
