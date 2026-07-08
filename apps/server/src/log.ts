import { stderr, env } from "node:process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Logger = (event: string, detail?: string) => void;

export interface LoggerOptions {
  /** Where lines go (default: stderr — never stdout, which is the MCP JSON-RPC channel). */
  sink?: (line: string) => void;
  /** Default: enabled unless ORCH_LOG=silent. */
  enabled?: boolean;
  /**
   * If set (falls back to ORCH_LOG_FILE), every line is ALSO appended to this file, so a
   * separate process — e.g. a Claude session watching from outside — can tail the live run.
   * Best-effort: a locked/unwritable path is swallowed. Logging must never break a run.
   */
  file?: string;
}

export function createLogger(name: string, opts: LoggerOptions = {}): Logger {
  const enabled = opts.enabled ?? env.ORCH_LOG !== "silent";
  const file = opts.file ?? env.ORCH_LOG_FILE;
  let fileReady = false;
  const appendToFile = (line: string): void => {
    if (!file) return;
    try {
      if (!fileReady) {
        mkdirSync(dirname(file), { recursive: true });
        fileReady = true;
      }
      appendFileSync(file, line);
    } catch {
      // ignore — a broken log sink must never take down the orchestrator
    }
  };
  const sink =
    opts.sink ??
    ((line: string) => {
      stderr.write(line);
      appendToFile(line);
    });
  return (event, detail) => {
    if (!enabled) return;
    sink(detail ? `[${name}] ${event}: ${detail}\n` : `[${name}] ${event}\n`);
  };
}
