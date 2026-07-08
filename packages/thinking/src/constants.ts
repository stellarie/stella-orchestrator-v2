import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_VAULT_SRC = join(homedir(), "notes", "wiki", "how-claude-thinks");

/** Injection order: Heuristics-Index first, then the 12 substance pages. Home is excluded. */
export const PAGE_ORDER = [
  "Heuristics-Index",
  "The-Substrate",
  "Problem-Intake",
  "Scoping",
  "Scaling-Up-and-Down",
  "Information-and-Evidence",
  "Decomposition-and-Planning",
  "Drawing-Conclusions",
  "Handling-Uncertainty",
  "Debugging-and-Diagnosis",
  "Verification-and-Doneness",
  "Failure-Modes",
  "Non-Dev-Problems",
] as const;

export const EXCLUDE_FROM_INJECTION = new Set(["Home"]);
