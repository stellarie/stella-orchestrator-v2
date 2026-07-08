import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface TraceEvent {
  t: string;
  [k: string]: unknown;
}

/** Per-run JSONL trace + human-readable thinking sidecar. Best-effort: never throws into a run. */
export class WorkerTracer {
  private ready = false;
  private readonly thinkingFile: string;

  constructor(private readonly file: string) {
    this.thinkingFile = file.replace(/\.jsonl$/, "") + ".thinking.md";
  }

  private ensureDir(): void {
    if (this.ready) return;
    mkdirSync(dirname(this.file), { recursive: true });
    this.ready = true;
  }

  emit(ev: TraceEvent): void {
    try {
      this.ensureDir();
      appendFileSync(this.file, JSON.stringify(ev) + "\n");
    } catch {
      // best-effort: a broken trace sink must never take down a worker run
    }
  }

  appendThinking(text: string): void {
    try {
      this.ensureDir();
      appendFileSync(this.thinkingFile, text.endsWith("\n") ? text : text + "\n");
    } catch {
      // best-effort
    }
  }

  get path(): string {
    return this.file;
  }
}
