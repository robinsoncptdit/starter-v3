import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { projectRoot } from "./helpers/git-repo";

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
});
