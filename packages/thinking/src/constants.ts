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

export const PREAMBLE = `You are a worker agent in a multi-agent system. The text below is your reasoning operating manual — adopt these disciplines as your own. It is written in the first person ("I"); read every "I" as "you".`;

export const ROLE_EMPHASIS: Record<string, string> = {
  researcher:
    "Emphasis: Information-and-Evidence — source seniority, stop conditions, vary the search before concluding absence.",
  proposer: "Emphasis: Scoping, Scaling-Up-and-Down — propose at the right altitude; minimal-complete.",
  "red-teamer":
    "Emphasis: Drawing-Conclusions, Failure-Modes — generate rivals, seek disconfirmation, attack coherence-not-correctness.",
  coder:
    "Emphasis: Verification-and-Doneness, Debugging-and-Diagnosis — evidence before assertions; fix causes, not symptoms.",
  "test-writer": "Emphasis: Verification-and-Doneness, Failure-Modes — a test that can't fail proves nothing.",
  documenter: "Emphasis: Non-Dev-Problems (writing) — the reader is the acceptance test.",
};

export const OUTPUT_CONTRACT = `## OUTPUT CONTRACT (mandatory — non-conforming output is rejected as INVALID)
Announce your plan in your FIRST message, then deliver a final message containing ALL of:

## Plan
A numbered list of what you will do — stated up front, before you act.

## Output
The role-specific sections listed below.

## Completion Checklist
- [x] <what you did> — proof: <concrete evidence: exact file paths you wrote, blackboard artifacts, or command results>

Rules: announce ## Plan in your FIRST message; every checklist item MUST be checked [x] and MUST carry a real \`proof:\`; when proof references a file you wrote, name its exact path — a path you did not actually write will be rejected.`;
