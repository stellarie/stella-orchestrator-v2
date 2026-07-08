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
