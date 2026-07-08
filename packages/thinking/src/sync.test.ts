import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { syncVault } from "./sync.js";

let dest: string;
const src = fileURLToPath(new URL("./fixtures", import.meta.url));

beforeEach(() => {
  dest = mkdtempSync(join(tmpdir(), "thinking-"));
});
afterEach(() => {
  rmSync(dest, { recursive: true, force: true });
});

describe("syncVault", () => {
  it("copies every markdown page and reports them", () => {
    const copied = syncVault(src, dest);
    expect(copied.sort()).toEqual(["Heuristics-Index.md", "Home.md", "The-Substrate.md"]);
    expect(readdirSync(dest).sort()).toEqual(["Heuristics-Index.md", "Home.md", "The-Substrate.md"]);
  });
});
