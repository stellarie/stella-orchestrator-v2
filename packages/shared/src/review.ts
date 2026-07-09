import { z } from "zod";

export const ReviewSeveritySchema = z.enum(["blocker", "major", "minor"]);
export type ReviewSeverity = z.infer<typeof ReviewSeveritySchema>;

export const ReviewFindingSchema = z.object({
  severity: ReviewSeveritySchema,
  ref: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().positive().optional(),
  problem: z.string().min(1),
  requiredFix: z.string().min(1),
  unit: z.string().min(1),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

export const ReviewReportSchema = z.object({
  findings: z.array(ReviewFindingSchema),
});
export type ReviewReport = z.infer<typeof ReviewReportSchema>;
