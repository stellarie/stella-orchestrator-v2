import { z } from "zod";

export const MemoryScopeSchema = z.enum(["global", "project"]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemoryTypeSchema = z.enum(["project", "reference", "convention", "pitfall"]);
export type MemoryType = z.infer<typeof MemoryTypeSchema>;

export const MemoryConfidenceSchema = z.enum(["high", "medium", "low"]);
export type MemoryConfidence = z.infer<typeof MemoryConfidenceSchema>;

export const MemoryEntryFrontmatterSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  scope: MemoryScopeSchema,
  type: MemoryTypeSchema.default("project"),
  confidence: MemoryConfidenceSchema.default("medium"),
  tags: z.array(z.string()).default([]),
  source_run: z.string().min(1),
  created: z.string().min(1),
  updated: z.string().min(1),
});
export type MemoryEntryFrontmatter = z.infer<typeof MemoryEntryFrontmatterSchema>;

export const MemoryCandidateFrontmatterSchema = z.object({
  title: z.string().min(1),
  scope: MemoryScopeSchema,
  proposed_by: z.string().min(1),
  run: z.string().min(1),
  created: z.string().min(1),
});
export type MemoryCandidateFrontmatter = z.infer<typeof MemoryCandidateFrontmatterSchema>;
