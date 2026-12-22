import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refusal } from "../../scripts/agent-scope";
import { gitEnv, projectRoot, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

const root = projectRoot;
const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));
afterAll(() => rmSync(elsewhere, { recursive: true, force: true }));

const edit = (agent: string | undefined, path: string, tool = "Edit") =>
  refusal({ agent_type: agent, tool_name: tool, tool_input: { file_path: path } }, root);
const bash = (agent: string | undefined, command: string) =>
  refusal({ agent_type: agent, tool_name: "Bash", tool_input: { command } }, root);

describe("agent scope", () => {
  test("the main session and other agents are left alone", () => {
    expect(edit(undefined, join(root, "tests/a.test.ts"))).toBeUndefined();
    expect(edit("Explore", join(root, "contracts/F-001.md"))).toBeUndefined();
    expect(bash(undefined, "git commit -m x")).toBeUndefined();
  });

  test("test-writer writes under tests/ only", () => {
    expect(edit("test-writer", join(root, "tests/deep/a.test.ts"), "Write")).toBeUndefined();
    for (const p of ["src/a.ts", "contracts/F-001.md", "features.json", "harness/tests/a.test.ts"]) {
      expect(edit("test-writer", join(root, p))).toContain("tests/");
    }
  });

  test("module-builder can't touch tests, contracts, the harness or the project's records", () => {
    expect(edit("module-builder", join(root, "src/a.ts"))).toBeUndefined();
    for (const p of ["tests/a.test.ts", "contracts/F-001.md", "harness/x.ts", "features.json", "PROGRESS.md", "CLAUDE.md", ".claude/agents/scout.md", "package.json"]) {
      expect(edit("module-builder", join(root, p))).toBeDefined();
    }
  });

  test("letter case and .. don't get around it", () => {
    expect(edit("module-builder", join(root, "Tests/a.test.ts"))).toBeDefined();
    expect(edit("module-builder", `${root}/src/../tests/a.test.ts`)).toBeDefined();
  });

  test("no agent edits outside the project", () => {
    expect(edit("module-builder", join(elsewhere, "a.ts"))).toContain("outside");
    expect(edit("test-writer", join(elsewhere, "tests/a.test.ts"))).toContain("outside");
  });

  test("scout and verifier edit nothing", () => {
    expect(edit("scout", join(root, "src/a.ts"))).toBeDefined();
    expect(edit("verifier", join(root, "src/a.ts"))).toBeDefined();
  });

  test("agents read git but never change it", () => {
    for (const c of ["git log --oneline", "git diff --stat", "git show HEAD:a", "bun test tests/a.test.ts", "git log --grep commit", "echo done"]) {
      expect([c, bash("module-builder", c)]).toEqual([c, undefined]);
    }
    for (const c of ["git commit -m x", "git add -A", "cd src && git stash", "git -C . checkout -- tests", "git --no-pager reset --hard", "git restore tests"]) {
      expect(bash("module-builder", c)).toContain("main session");
    }
  });
});

describe("the hook", () => {
  const hook = (input: string) => {
    const r = Bun.spawnSync(["bun", join(root, "scripts/agent-scope.ts")], { cwd: root, env: gitEnv, stdin: new TextEncoder().encode(input) });
    return { code: r.exitCode, stderr: r.stderr.toString() };
  };
  test("exits 2 with the reason on a refusal, 0 otherwise", () => {
    const bad = hook(JSON.stringify({ agent_type: "module-builder", tool_name: "Edit", tool_input: { file_path: join(root, "tests/a.test.ts") } }));
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("tests/a.test.ts");
    expect(hook(JSON.stringify({ tool_name: "Edit", tool_input: { file_path: join(root, "src/a.ts") } })).code).toBe(0);
  });
  test("input it can't read never blocks the main session", () => {
    expect(hook("not json").code).toBe(0);
  });
});
