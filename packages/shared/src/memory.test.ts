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
    expect(fm.type).toBe("project"); // default
    expect(fm.confidence).toBe("medium"); // default
    expect(fm.tags).toEqual([]); // default
  });

  it("rejects an entry missing required fields", () => {
    expect(() => MemoryEntryFrontmatterSchema.parse({ name: "x" })).toThrow();
  });

  it("constrains scope", () => {
    expect(() => MemoryScopeSchema.parse("planet")).toThrow();
  });
});
