import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

/**
 * Load the orchestrator repo-root `.env` (if present) so ORCH_REPO, DEEPSEEK_API_KEY,
 * DEEPSEEK_MODEL, and ORCH_MODE can be set once instead of passed on every run.
 * Called only from the CLI/MCP entrypoints — never during tests.
 */
export function loadRootEnv(): void {
  const envPath = fileURLToPath(new URL("../../../.env", import.meta.url));
  if (!existsSync(envPath)) return;
  try {
    loadEnvFile(envPath);
  } catch {
    // ignore a malformed or locked .env
  }
}
