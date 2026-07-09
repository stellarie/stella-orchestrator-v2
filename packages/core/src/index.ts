// LLM
export * from "./llm/types.js";
export { MockLLMClient } from "./llm/mock.js";

// Tools
export type { Tool, ToolContext } from "./tools/types.js";
export { resolveInJail } from "./tools/pathjail.js";
export { fsTool } from "./tools/fs-tool.js";
export { shellTool } from "./tools/shell-tool.js";
export { gitTool } from "./tools/git-tool.js";
export { blackboardTool } from "./tools/blackboard-tool.js";
export { memoryTool } from "./tools/memory-tool.js";
export { ToolRegistry } from "./tools/registry.js";

// Blackboard
export { Blackboard } from "./blackboard/store.js";

// Memory
export { MemoryStore, Memory, parseFrontmatter } from "./memory/store.js";
export type { CandidateMeta, EntrySummary, PromoteEntry, CandidateInput } from "./memory/store.js";

// Gates
export { GateRunner } from "./gates/runner.js";
export type { GateRunnerOptions } from "./gates/runner.js";

// Worker
export { WorkerRunner } from "./worker/runner.js";
export type { WorkerRunResult, WorkerRunnerDeps } from "./worker/runner.js";
export { WorkerTracer } from "./worker/trace.js";
export type { TraceEvent } from "./worker/trace.js";
export { validateWorkerOutput } from "./worker/contract.js";
export type { ContractInput, ContractResult } from "./worker/contract.js";

// State
export { StateStore } from "./state/store.js";
export { IterationTracker } from "./state/escalation.js";

// LLM — DeepSeek
export { DeepSeekClient } from "./llm/deepseek.js";
export type { DeepSeekClientOptions } from "./llm/deepseek.js";

// Tools — web
export { makeWebTool, webTool } from "./tools/web-tool.js";
export type { WebToolOptions, SearchImpl } from "./tools/web-tool.js";

// Orchestration
export type { Orchestrator, StageContext, ReasonStage, JudgeVerdict } from "./orchestration/orchestrator.js";
export {
  runPipeline,
  composeCoderInstruction,
  composeTestWriterInstruction,
  composeDocumentInstruction,
} from "./orchestration/pipeline.js";
export type { PipelineDeps, PipelineResult, PipelineLog } from "./orchestration/pipeline.js";
export { DeepSeekOrchestrator } from "./orchestration/deepseek-orchestrator.js";
export {
  composeReworkPrompt,
  composeReviewRework,
  composeReviewerInstruction,
  readDraftFindings,
  parseReviewReport,
  formatReport,
} from "./orchestration/review-io.js";
