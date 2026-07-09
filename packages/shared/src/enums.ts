import { z } from "zod";

export const RoleSchema = z.enum([
  "researcher",
  "proposer",
  "red-teamer",
  "coder",
  "test-writer",
  "documenter",
  "reviewer",
]);
export type Role = z.infer<typeof RoleSchema>;

export const ModeSchema = z.enum(["auto", "delegated", "gated"]);
export type Mode = z.infer<typeof ModeSchema>;

export const PipelineStageSchema = z.enum([
  "research",
  "architect",
  "design-council",
  "plan",
  "test-strategy",
  "implement",
  "gates",
  "review",
  "document",
  "commit",
]);
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const GateKindSchema = z.enum(["typecheck", "lint", "build", "test"]);
export type GateKind = z.infer<typeof GateKindSchema>;
