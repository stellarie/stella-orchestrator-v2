import type { Role } from "./enums.js";

/** Required `### ` sub-sections of a worker's `## Output`, per role. Single source of truth. */
export const ROLE_OUTPUT_SECTIONS: Record<Role, string[]> = {
  researcher: ["Findings", "Sources"],
  proposer: ["Approach", "Trade-offs", "Risks"],
  "red-teamer": ["Attacks", "Disagreements"],
  coder: ["Files Changed", "Notes"],
  "test-writer": ["Tests Added", "How to run"],
  documenter: ["Document"],
  reviewer: ["Findings"],
};

/** Roles whose file-list section is cross-checked against what the worker actually wrote. */
export const ROLE_FILE_SECTION: Partial<Record<Role, string>> = {
  coder: "Files Changed",
  "test-writer": "Tests Added",
};
