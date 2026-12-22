import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupRepos, git, gitEnv, makeRepo, projectRoot, SLOW, write } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

// The Stop hook runs `bun run check` at every stop, so that check covers the
// project's tests and the guards only. The harness's own tests run from
// init.sh and pre-commit instead.
const pkg = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8")) as { scripts: Record<string, string> };
const init = readFileSync(join(projectRoot, "init.sh"), "utf8");

describe("test suites", () => {
  test("bun run check leaves out harness/ and passes with no project tests yet", () => {
    const check = pkg.scripts.check!;
    expect(check).toContain("bun test --pass-with-no-tests --path-ignore-patterns='harness/**'");
    expect(check).not.toContain("harness:test");
  });

  test("bun run harness:test runs the harness suite", () => {
    expect(pkg.scripts["harness:test"]).toBe("bun test ./harness/tests");
  });

  test("init.sh runs the harness suite and then the check", () => {
    const h = init.indexOf("bun run harness:test");
    const c = init.indexOf("bun run check");
    expect(h).toBeGreaterThan(-1);
    expect(c).toBeGreaterThan(h);
  });
});

describe("pre-commit", () => {
  const hook = readFileSync(join(projectRoot, ".githooks/pre-commit"), "utf8");
  test("runs the feature guard on the staged list, then the harness suite", () => {
    const guard = hook.indexOf("bun scripts/check-features.ts --staged");
    const suite = hook.indexOf("bun test ./harness/tests");
    expect(guard).toBeGreaterThan(-1);
    expect(suite).toBeGreaterThan(guard);
  });
  test("refuses to commit a locked list while the brief is unfinished", () => {
    expect(hook).toContain("bun scripts/check-brief.ts --staged");
  });

  // The suite tests the harness. A commit that leaves the harness alone can't break it.
  test("runs the harness suite only when a harness file is staged", () => {
    const pass = "process.exit(0);\n";
    const dir = makeRepo({
      "scripts/check-features.ts": pass,
      "scripts/check-brief.ts": pass,
      "harness/tests/red.test.ts": 'import { expect, test } from "bun:test";\ntest("red", () => expect(1).toBe(2));\n',
    });
    const commitWith = (files: Record<string, string>) => {
      write(dir, files);
      git(dir, "add", "-A");
      return Bun.spawnSync(["bash", join(projectRoot, ".githooks/pre-commit")], { cwd: dir, env: gitEnv }).exitCode;
    };
    expect(commitWith({ "src/a.ts": "" })).toBe(0);
    // A project edits these all the time. The Stop hook copes with an edited check script.
    expect(commitWith({ "package.json": "{}", "tsconfig.json": "{}", "CLAUDE.md": "x", "README.md": "x" })).toBe(0);
    expect(commitWith({ "PROMPTS.md": "x" })).not.toBe(0);
  });
});

describe("init.sh", () => {
  const step = init.slice(init.indexOf("# The harness's own tests"), init.indexOf("bun run check"));
  // Runs that part of init.sh with a stand-in for `bun run harness:test`.
  const runs = (dir: string, ok = true) => {
    const script = `set -euo pipefail\n${step.replace("bun run harness:test", `echo ran; ${ok ? "true" : "false"}`)}`;
    const r = Bun.spawnSync(["bash", "-c", script], { cwd: dir, env: gitEnv });
    return { ran: r.stdout.toString().includes("ran"), code: r.exitCode, err: r.stderr.toString() };
  };
  test("runs the harness suite once, then again only when the harness changes", () => {
    const dir = makeRepo({ "scripts/a.ts": "1", "src/b.ts": "1", "package.json": "{}" });
    expect(runs(dir)).toEqual({ ran: true, code: 0, err: "" });
    expect(runs(dir).ran).toBe(false);
    write(dir, { "src/b.ts": "2", "package.json": '{ "name": "x" }' });
    expect(runs(dir).ran).toBe(false);
    write(dir, { "scripts/a.ts": "2" });
    expect(runs(dir).ran).toBe(true);
    expect(runs(dir).ran).toBe(false);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "x");
    write(dir, { "harness/new.ts": "1" });
    expect(runs(dir).ran).toBe(true);
  });
  test("a failing suite stops init.sh and runs again next time", () => {
    const dir = makeRepo({ "scripts/a.ts": "1" });
    expect(runs(dir, false).code).not.toBe(0);
    expect(runs(dir).ran).toBe(true);
  });
});
