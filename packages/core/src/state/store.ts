import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { RunStateSchema, type RunState } from "@stella/shared";

/** Persists run state as one JSON file per run under `dataDir`, validated on the way in and out. */
export class StateStore {
  constructor(private readonly dataDir: string) {}

  async save(state: RunState): Promise<void> {
    const parsed = RunStateSchema.parse(state);
    await mkdir(this.dataDir, { recursive: true });
    await writeFile(join(this.dataDir, `${parsed.runId}.json`), JSON.stringify(parsed, null, 2), "utf8");
  }

  async load(runId: string): Promise<RunState | null> {
    try {
      const raw = await readFile(join(this.dataDir, `${runId}.json`), "utf8");
      return RunStateSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }
}
