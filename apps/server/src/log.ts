import { stderr, env } from "node:process";

export type Logger = (event: string, detail?: string) => void;

export interface LoggerOptions {
  /** Where lines go (default: stderr — never stdout, which is the MCP JSON-RPC channel). */
  sink?: (line: string) => void;
  /** Default: enabled unless ORCH_LOG=silent. */
  enabled?: boolean;
}

export function createLogger(name: string, opts: LoggerOptions = {}): Logger {
  const enabled = opts.enabled ?? env.ORCH_LOG !== "silent";
  const sink =
    opts.sink ??
    ((line: string) => {
      stderr.write(line);
    });
  return (event, detail) => {
    if (!enabled) return;
    sink(detail ? `[${name}] ${event}: ${detail}\n` : `[${name}] ${event}\n`);
  };
}
