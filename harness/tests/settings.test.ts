import { afterAll, describe, expect, test } from "bun:test";
import { cleanupRepos, emptyRepo, gitEnv, projectFile, projectRoot } from "./helpers/git-repo";

afterAll(cleanupRepos);

const settings = JSON.parse(await projectFile(".claude/settings.json")) as {
  permissions: { deny: string[] };
  hooks: Record<string, { hooks: { command: string }[] }[]>;
};
const manifest = JSON.parse(await projectFile("harness/manifest.json")) as { files: string[] };

describe(".claude/settings.json", () => {
  test("denies edits to every harness script, and to harness/", () => {
    const deny = new Set(settings.permissions.deny);
    const scripts = manifest.files.filter((p) => p.startsWith("scripts/"));
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.filter((p) => !deny.has(`Edit(/${p})`))).toEqual([]);
    expect(deny.has("Edit(/harness/**)")).toBe(true);
    expect(deny.has("Edit(/.claude/agents/**)")).toBe(true);
  });

  test("denies agents their own worktree, where the Edit rules above point elsewhere", () => {
    expect(settings.permissions.deny).toContain("Agent(isolation:worktree)");
  });

  test("runs the agent scope hook on every edit and shell command", () => {
    const pre = (settings.hooks.PreToolUse ?? []) as { matcher?: string; hooks: { command: string }[] }[];
    const h = pre.find((x) => x.hooks.some((c) => c.command.includes("scripts/agent-scope.ts")));
    for (const tool of ["Edit", "Write", "NotebookEdit", "Bash"]) expect(h?.matcher?.split("|")).toContain(tool);
  });

  test("a SessionStart hook prints the next step, and a refusal as text without failing", () => {
    const commands = (settings.hooks.SessionStart ?? []).flatMap((h) => h.hooks.map((x) => x.command));
    const cmd = commands.find((c) => c.includes("scripts/next.ts") && c.includes("--brief"));
    expect(cmd).toBeDefined();
    // A new copy before its first commit: next.ts refuses. The hook still exits 0 and shows why.
    const dir = emptyRepo();
    const r = Bun.spawnSync(["bash", "-c", cmd!], { cwd: dir, env: { ...gitEnv, CLAUDE_PROJECT_DIR: projectRoot } });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toContain("next:");
  });
});
