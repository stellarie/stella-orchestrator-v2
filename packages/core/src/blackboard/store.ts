import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { resolveInJail } from "../tools/pathjail.js";

const BB_DIR = ".blackboard";

/** Shared artifact store living at `<root>/.blackboard/`, path-jailed to that folder. */
export class Blackboard {
  constructor(private readonly root: string) {}

  private base(): string {
    return join(this.root, BB_DIR);
  }

  async write(rel: string, content: string): Promise<void> {
    const abs = resolveInJail(this.base(), rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }

  async read(rel: string): Promise<string> {
    const abs = resolveInJail(this.base(), rel);
    return readFile(abs, "utf8");
  }

  async list(): Promise<string[]> {
    try {
      return await readdir(this.base(), { recursive: true });
    } catch {
      return [];
    }
  }
}
