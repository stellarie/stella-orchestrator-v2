import type { Role } from "@stella/shared";
import { compileThinking } from "./compile.js";
import { PREAMBLE, ROLE_EMPHASIS } from "./constants.js";

export interface BuildPromptOptions {
  role: Role;
  rolePrompt: string;
  vaultDir: string;
  skills?: string[];
  memoryIndex?: string;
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
  return [
    PREAMBLE,
    emphasis,
    "---",
    framework,
    "---",
    memory,
    `## Your role\n${opts.rolePrompt}${skills}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
