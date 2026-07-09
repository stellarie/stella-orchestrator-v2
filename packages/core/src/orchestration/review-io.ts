import type { ReviewFinding, ReviewReport } from "@stella/shared";
import { ReviewReportSchema } from "@stella/shared";
import type { Blackboard } from "../blackboard/store.js";

const FINDINGS_FILE = "review-findings.json";

/** Pull the first JSON object out of a possibly fenced/prose-wrapped string. */
export function extractJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** Parse text into a ReviewReport, or null if it isn't a valid one. */
export function parseReviewReport(text: string): ReviewReport | null {
  const parsed = ReviewReportSchema.safeParse(extractJson(text));
  return parsed.success ? parsed.data : null;
}

/** Read the reviewer worker's findings file from the blackboard; [] if absent/invalid. */
export async function readDraftFindings(blackboard: Blackboard): Promise<ReviewFinding[]> {
  let raw: string;
  try {
    raw = await blackboard.read(FINDINGS_FILE);
  } catch {
    return [];
  }
  const report = parseReviewReport(raw);
  return report ? report.findings : [];
}

/** One implementer's targeted rework prompt: the SPECIFIC violations its unit must fix. */
export function composeReworkPrompt(unit: string, findings: ReviewFinding[]): string {
  const lines = findings.map((f) => {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    return `- [${f.severity}] ${f.ref} — ${f.problem} → ${f.requiredFix} (${loc})`;
  });
  return [
    `Contract-conformance rework for ${unit}. These SPECIFIC violations MUST be fixed — nothing else:`,
    ...lines,
    `Keep everything that already conforms; do NOT rebuild or you risk regressing working code.`,
  ].join("\n");
}

/** Group all confirmed findings by owning unit and compose one rework block per unit. */
export function composeReviewRework(findings: ReviewFinding[]): string {
  const byUnit = new Map<string, ReviewFinding[]>();
  for (const f of findings) {
    const arr = byUnit.get(f.unit) ?? [];
    arr.push(f);
    byUnit.set(f.unit, arr);
  }
  return [...byUnit.entries()].map(([unit, fs]) => composeReworkPrompt(unit, fs)).join("\n\n");
}

/** Human-readable markdown for a report written to the blackboard. */
export function formatReport(report: ReviewReport): string {
  if (report.findings.length === 0) {
    return "# Review — PASS\n\nNo open findings; code conforms to the design.";
  }
  const rows = report.findings.map((f) => {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    return `- **[${f.severity}] ${f.ref}** (${f.unit} · ${loc})\n  - problem: ${f.problem}\n  - fix: ${f.requiredFix}`;
  });
  return [`# Review — ${report.findings.length} open finding(s)`, ...rows].join("\n");
}

/** Drives the reviewer worker to audit code vs design and emit review-findings.json. */
export function composeReviewerInstruction(instruction: string, priorOutputs: Record<string, string>): string {
  const design = [
    `Architecture:\n${priorOutputs.architect ?? ""}`,
    `Plan:\n${priorOutputs.plan ?? ""}`,
    `Test strategy:\n${priorOutputs["test-strategy"] ?? ""}`,
  ].join("\n\n");
  return [
    `Task under review: ${instruction}`,
    design,
    `Review the DELIVERED CODE against this design. Read the design artifacts on the blackboard and the actual source files with the fs tool.`,
    `For every contracted signature/export/acceptance-criterion in the design, and every plan-unit acceptance criterion, verify it exists in the code with the right NAME and SHAPE and actually shipped (not renamed, inlined, missing, or half-built).`,
    `Write your findings as JSON to the blackboard file "${FINDINGS_FILE}" using the blackboard tool, matching exactly:`,
    `{"findings":[{"severity":"blocker|major|minor","ref":"<violated clause>","file":"<path>","line":<optional int>,"problem":"<what is wrong>","requiredFix":"<concrete change>","unit":"<owning file/unit>"}]}`,
    `An empty findings array means the code FULLY conforms. Summarize the same findings under ## Output ### Findings.`,
  ].join("\n\n");
}
