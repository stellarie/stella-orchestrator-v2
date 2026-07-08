import { mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { argv } from "node:process";
import { DEFAULT_VAULT_SRC } from "./constants.js";

export function syncVault(srcDir: string, destDir: string): string[] {
  mkdirSync(destDir, { recursive: true });
  const pages = readdirSync(srcDir).filter((f) => f.endsWith(".md"));
  for (const page of pages) copyFileSync(join(srcDir, page), join(destDir, page));
  return pages;
}

// CLI entrypoint: `pnpm --filter @stella/thinking sync:thinking`
const entry = argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  const dest = fileURLToPath(new URL("../vault", import.meta.url));
  const copied = syncVault(DEFAULT_VAULT_SRC, dest);
  console.log(`Synced ${copied.length} pages -> ${dest}`);
}
