import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENTS } from "../../scripts/agent-scope";
import { projectFile, projectRoot } from "./helpers/git-repo";

const dir = join(projectRoot, ".claude/agents");
const read = (name: string) => readFileSync(join(dir, `${name}.md`), "utf8");
const field = (md: string, key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(md.split("\n---\n")[0]!)?.[1];
const tools = (name: string) => (field(read(name), "tools") ?? "").split(",").map((t) => t.trim());

describe("harness agents", () => {
  test("every agent the scope hook knows has a file whose name matches", () => {
    const files = readdirSync(dir).map((f) => f.replace(/\.md$/, ""));
    for (const a of AGENTS) {
      expect(files).toContain(a);
      expect(field(read(a), "name")).toBe(a);
      expect(field(read(a), "description")).toBeDefined();
    }
  });

  test("only the writers have edit tools, and none can start agents", () => {
    for (const a of ["scout", "verifier"]) expect(tools(a).filter((t) => ["Edit", "Write"].includes(t))).toEqual([]);
    for (const a of ["test-writer", "module-builder"]) expect(tools(a)).toContain("Edit");
    for (const a of AGENTS) expect(tools(a)).not.toContain("Agent");
  });

  test("none runs in a worktree, where the deny rules point elsewhere", () => {
    for (const a of AGENTS) expect(field(read(a), "isolation")).toBeUndefined();
  });

  test("each one says to skip CLAUDE.md's session loop", () => {
    for (const a of AGENTS) expect(read(a)).toContain('Skip "Every session" in CLAUDE.md');
  });

  test("PROMPTS.md uses every one of them", async () => {
    const prompts = await projectFile("PROMPTS.md");
    for (const a of AGENTS) expect([a, prompts.includes(`\`${a}\``)]).toEqual([a, true]);
  });
});
