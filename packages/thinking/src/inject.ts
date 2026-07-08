import type { Role } from "@stella/shared";
import { ROLE_OUTPUT_SECTIONS } from "@stella/shared";
import { compileThinking } from "./compile.js";
import { PREAMBLE, ROLE_EMPHASIS, OUTPUT_CONTRACT } from "./constants.js";

export interface BuildPromptOptions {
  role: Role;
  rolePrompt: string;
  vaultDir: string;
  skills?: string[];
  memoryIndex?: string;
  contract?: boolean;
}

export function buildWorkerSystemPrompt(opts: BuildPromptOptions): string {
  const emphasis = ROLE_EMPHASIS[opts.role] ?? "";
  const framework = compileThinking(opts.vaultDir);
  const skillList = opts.skills ?? [];
  const skills = skillList.length
    ? `\n\n## Skills\n${skillList.map((s) => `- ${s}`).join("\n")}`
    : "";
  const memory = opts.memoryIndex?.trim()
    ? `## Memory (accumulated knowledge — read full entries with the \`memory\` tool; propose new ones with memory/propose)\n${opts.memoryIndex.trim()}`
    : "";
  const contract = opts.contract
    ? `${OUTPUT_CONTRACT}\n\nYour \`## Output\` must contain these sections:\n${ROLE_OUTPUT_SECTIONS[opts.role].map((s) => `### ${s}`).join("\n")}`
    : "";
  return [
    PREAMBLE,
    emphasis,
    "---",
    framework,
    "---",
    memory,
    `## Your role\n${opts.rolePrompt}${skills}`,
    contract,
  ]
    .filter(Boolean)
    .join("\n\n");
}
