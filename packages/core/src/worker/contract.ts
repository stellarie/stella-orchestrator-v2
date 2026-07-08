import { basename } from "node:path";
import type { Role } from "@stella/shared";
import { ROLE_OUTPUT_SECTIONS, ROLE_FILE_SECTION } from "@stella/shared";

export interface ContractInput {
  role: Role;
  firstAnnouncement: string;
  finalOutput: string;
  filesTouched: string[];
}
export interface ContractResult {
  valid: boolean;
  errors: string[];
}

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|mdx|css|scss|html|yml|yaml|txt|py|go|rs|java)$/i;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True if a markdown heading (level >=2) with this exact text exists. */
function hasHeading(md: string, heading: string): boolean {
  return new RegExp(`^#{2,6}[ \\t]+${escapeRe(heading)}[ \\t]*$`, "im").test(md);
}

/** Text between a heading and the next heading (or EOF); "" if the heading is absent. */
function sectionBody(md: string, heading: string): string {
  const lines = md.split(/\r?\n/);
  const hre = new RegExp(`^#{2,6}[ \\t]+${escapeRe(heading)}[ \\t]*$`, "i");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (hre.test(lines[i] ?? "")) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return "";
  const out: string[] = [];
  for (let i = start; i < lines.length; i++) {
    if (/^#{2,6}[ \t]+/.test(lines[i] ?? "")) break;
    out.push(lines[i] ?? "");
  }
  return out.join("\n").trim();
}

function extractPaths(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,;()<>]+/)) {
    const tok = raw.replace(/^[`'"*_]+/, "").replace(/[`'"*_.,:]+$/, "").trim();
    if (!tok) continue;
    if (tok.includes("/") || CODE_EXT.test(tok)) out.push(tok.replace(/\\/g, "/"));
  }
  return out;
}

export function validateWorkerOutput(input: ContractInput): ContractResult {
  const { role, firstAnnouncement, finalOutput, filesTouched } = input;
  const errors: string[] = [];

  // 1. Plan announced up front (first turn; single-turn workers pass finalOutput as firstAnnouncement).
  if (!hasHeading(firstAnnouncement, "Plan") || sectionBody(firstAnnouncement, "Plan") === "") {
    errors.push("missing '## Plan' announcement in the first turn (announce your plan before acting)");
  }

  // 2. ## Output present.
  if (!hasHeading(finalOutput, "Output")) {
    errors.push("missing '## Output' section in the final answer");
  }

  // 3. Role-specific sections.
  for (const s of ROLE_OUTPUT_SECTIONS[role]) {
    if (!hasHeading(finalOutput, s)) errors.push(`missing required Output section '### ${s}' for role ${role}`);
  }

  // 4-7. Completion checklist + proof cross-check.
  if (!hasHeading(finalOutput, "Completion Checklist")) {
    errors.push("missing '## Completion Checklist' section");
  } else {
    const body = sectionBody(finalOutput, "Completion Checklist");
    const items = body.split(/\r?\n/).filter((l) => /^\s*-\s*\[[ xX]\]/.test(l));
    if (items.length === 0) errors.push("'## Completion Checklist' has no items");
    for (const item of items) {
      if (/^\s*-\s*\[\s\]/.test(item)) errors.push(`unchecked checklist item: ${item.trim()}`);
      if (!/proof\s*:/i.test(item) || /proof\s*:\s*$/i.test(item.trimEnd())) {
        errors.push(`checklist item missing a 'proof:' clause: ${item.trim()}`);
      }
    }
    // cross-check claimed paths against reality
    const touchedNorm = filesTouched.map((f) => f.replace(/\\/g, "/"));
    const touchedBase = new Set(touchedNorm.map((f) => basename(f)));
    const claimed = new Set<string>();
    for (const item of items) {
      const proof = item.replace(/^.*?proof\s*:/i, "");
      for (const p of extractPaths(proof)) claimed.add(p);
    }
    const fileSection = ROLE_FILE_SECTION[role];
    if (fileSection) for (const p of extractPaths(sectionBody(finalOutput, fileSection))) claimed.add(p);
    for (const c of claimed) {
      if (!touchedNorm.includes(c) && !touchedBase.has(basename(c))) {
        errors.push(`proof claims file '${c}' but the worker never wrote it (not in filesTouched)`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
