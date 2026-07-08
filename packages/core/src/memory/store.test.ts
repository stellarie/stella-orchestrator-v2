import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore, Memory, parseFrontmatter } from "./store.js";
import { MemoryEntryFrontmatterSchema } from "@stella/shared";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mem-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("MemoryStore", () => {
  it("propose -> list -> promote -> read round-trips, and promoted entry has valid frontmatter", async () => {
    const s = new MemoryStore(root, "project");
    const id = await s.proposeCandidate({
      title: "Podman flag",
      body: "needs -c podman-machine-default",
      proposedBy: "coder",
      run: "r1",
    });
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
    await s.writeEntry(
      MemoryEntryFrontmatterSchema.parse({
        name: "a-fact",
        description: "hook A",
        scope: "global",
        source_run: "orchestrator",
        created: now,
        updated: now,
      }),
      "body A",
    );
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
    await g.writeEntry(
      MemoryEntryFrontmatterSchema.parse({ name: "g1", description: "global hook", scope: "global", source_run: "o", created: now, updated: now }),
      "x",
    );
    await p.writeEntry(
      MemoryEntryFrontmatterSchema.parse({ name: "p1", description: "project hook", scope: "project", source_run: "o", created: now, updated: now }),
      "y",
    );
    const idx = await new Memory(g, p).compileIndex();
    expect(idx).toContain("Global memory");
    expect(idx).toContain("g1");
    expect(idx).toContain("Project memory");
    expect(idx).toContain("p1");
  });
});
