import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { compileThinking } from "./compile.js";

const fixtures = fileURLToPath(new URL("./fixtures", import.meta.url));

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
