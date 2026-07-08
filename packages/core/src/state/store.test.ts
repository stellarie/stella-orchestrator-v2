import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunState } from "@stella/shared";
import { StateStore } from "./store.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const state: RunState = {
  runId: "run-1",
  stage: "implement",
  mode: "delegated",
  iterations: { coder: 2 },
  escalated: false,
};

describe("StateStore", () => {
  it("saves and loads a run state through the schema", async () => {
    const store = new StateStore(dir);
    await store.save(state);
    const loaded = await store.load("run-1");
    expect(loaded?.stage).toBe("implement");
    expect(loaded?.iterations.coder).toBe(2);
  });

  it("returns null for a missing run", async () => {
    expect(await new StateStore(dir).load("nope")).toBeNull();
  });
});
