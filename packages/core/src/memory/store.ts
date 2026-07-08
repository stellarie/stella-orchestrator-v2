import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { MemoryEntryFrontmatterSchema, type MemoryEntryFrontmatter, type MemoryScope } from "@stella/shared";
import { resolveInJail } from "../tools/pathjail.js";

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function parseFrontmatter(md: string): { data: Record<string, unknown>; body: string } {
  const m = FM_RE.exec(md);
  if (!m) return { data: {}, body: md };
  const data = (parseYaml(m[1] ?? "") ?? {}) as Record<string, unknown>;
  return { data, body: m[2] ?? "" };
}

function stringifyEntry(fm: MemoryEntryFrontmatter, body: string): string {
  return `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n${body.trim()}\n`;
}

export interface CandidateInput {
  title: string;
  body: string;
  proposedBy: string;
  run: string;
}
export interface CandidateMeta {
  id: string;
  title: string;
  proposedBy: string;
  run: string;
}
export interface EntrySummary {
  name: string;
  description: string;
}
export interface PromoteEntry {
  name: string;
  description: string;
  type?: string;
  confidence?: string;
  tags?: string[];
  body?: string;
}

/** Durable + candidate memory for one scope dir, path-jailed to that folder (mirrors Blackboard). */
export class MemoryStore {
  constructor(
    private readonly root: string,
    private readonly scope: MemoryScope,
  ) {}

  private p(...parts: string[]): string {
    return resolveInJail(this.root, join(...parts));
  }

  async readEntry(name: string): Promise<string> {
    return readFile(this.p("entries", `${name}.md`), "utf8");
  }

  async listEntries(): Promise<EntrySummary[]> {
    let files: string[];
    try {
      files = (await readdir(this.p("entries"))).filter((f) => f.endsWith(".md"));
    } catch {
      return [];
    }
    const out: EntrySummary[] = [];
    for (const f of files) {
      const { data } = parseFrontmatter(await readFile(this.p("entries", f), "utf8"));
      out.push({ name: f.replace(/\.md$/, ""), description: typeof data.description === "string" ? data.description : "" });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async compileIndex(): Promise<string> {
    const entries = await this.listEntries();
    return entries.map((e) => `- [[${e.name}]] — ${e.description}`).join("\n");
  }

  async proposeCandidate(input: CandidateInput): Promise<string> {
    const id = `${input.run}-${Date.now().toString(36)}`;
    const fm = {
      title: input.title,
      scope: this.scope,
      proposed_by: input.proposedBy,
      run: input.run,
      created: new Date().toISOString(),
    };
    const abs = this.p("_candidates", `${id}.md`);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n${input.body.trim()}\n`, "utf8");
    return id;
  }

  async listCandidates(): Promise<CandidateMeta[]> {
    let files: string[];
    try {
      files = (await readdir(this.p("_candidates"))).filter((f) => f.endsWith(".md"));
    } catch {
      return [];
    }
    const out: CandidateMeta[] = [];
    for (const f of files) {
      const { data } = parseFrontmatter(await readFile(this.p("_candidates", f), "utf8"));
      out.push({
        id: f.replace(/\.md$/, ""),
        title: String(data.title ?? ""),
        proposedBy: String(data.proposed_by ?? ""),
        run: String(data.run ?? ""),
      });
    }
    return out;
  }

  async promote(id: string, entry: PromoteEntry): Promise<void> {
    const { data, body } = parseFrontmatter(await readFile(this.p("_candidates", `${id}.md`), "utf8"));
    const now = new Date().toISOString();
    const fm = MemoryEntryFrontmatterSchema.parse({
      name: entry.name,
      description: entry.description,
      scope: this.scope,
      type: entry.type,
      confidence: entry.confidence,
      tags: entry.tags,
      source_run: String(data.run ?? "orchestrator"),
      created: now,
      updated: now,
    });
    await this.writeEntry(fm, entry.body ?? body);
    await rm(this.p("_candidates", `${id}.md`), { force: true });
  }

  async writeEntry(fm: MemoryEntryFrontmatter, body: string): Promise<void> {
    const valid = MemoryEntryFrontmatterSchema.parse(fm); // throws if invalid/missing
    const abs = this.p("entries", `${valid.name}.md`);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, stringifyEntry(valid, body), "utf8");
    await this.rebuildIndex();
  }

  async forget(name: string): Promise<void> {
    await rm(this.p("entries", `${name}.md`), { force: true });
    await this.rebuildIndex();
  }

  private async rebuildIndex(): Promise<void> {
    const idx = await this.compileIndex();
    await writeFile(this.p("MEMORY.md"), `# Memory Index (${this.scope})\n\n${idx}\n`, "utf8");
  }
}

/** Facade over the global + project stores. */
export class Memory {
  constructor(
    readonly global: MemoryStore,
    readonly project: MemoryStore,
  ) {}

  store(scope: MemoryScope): MemoryStore {
    return scope === "global" ? this.global : this.project;
  }

  async compileIndex(): Promise<string> {
    const g = await this.global.compileIndex();
    const p = await this.project.compileIndex();
    const parts: string[] = [];
    if (g) parts.push(`### Global memory\n${g}`);
    if (p) parts.push(`### Project memory\n${p}`);
    return parts.join("\n\n");
  }
}
