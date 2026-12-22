import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { cleanupRepos, emptyRepo, gitEnv, projectFile, projectRoot, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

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

  // A `!` rule can't reach a rule that starts with `/`, so `Read(!/.env.example)`
  // carved nothing out of `Read(/.env.*)` and the example file stayed blocked.
  test("blocks .env files anywhere but leaves .env.example readable", () => {
    const deny = settings.permissions.deny;
    const at = (r: string) => deny.indexOf(r);
    expect(at("Read(.env)")).toBeGreaterThan(-1);
    expect(at("Read(.env.*)")).toBeGreaterThan(-1);
    expect(at("Read(!.env.example)")).toBeGreaterThan(at("Read(.env.*)"));
    expect(deny.filter((r) => r.startsWith("Read(!/") || r.startsWith("Read(/"))).toEqual([]);
  });

  test("turns off Superpowers here, whose skills start their own planning and worktrees", () => {
    const plugins = (settings as unknown as { enabledPlugins: Record<string, boolean> }).enabledPlugins;
    expect(plugins["superpowers@claude-plugins-official"]).toBe(false);
    expect(plugins["superpowers@superpowers-marketplace"]).toBe(false);
  });

  // /verify doesn't know which steps are "Owner only". The verifier agent does.
  test("keeps Claude from starting /verify by itself", () => {
    const o = (settings as unknown as { skillOverrides: Record<string, string> }).skillOverrides;
    expect(o).toEqual({ verify: "user-invocable-only" });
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
