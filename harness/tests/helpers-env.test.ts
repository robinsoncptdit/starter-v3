import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectRoot } from "./helpers/git-repo";

const outer = mkdtempSync(join(tmpdir(), "outer-"));
afterAll(() => rmSync(outer, { recursive: true, force: true }));

// A git hook runs with GIT_DIR, GIT_INDEX_FILE and the like pointing at the
// real repository. The helpers must never let them reach a test's git calls.
test("the helpers ignore repository-local git variables from a hook", () => {
  const script = `
    const h = await import(${JSON.stringify(join(projectRoot, "harness/tests/helpers/git-repo.ts"))});
    const dir = h.makeRepo({ "a.txt": "a" });
    const leaked = ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"].filter((k) => k in h.gitEnv || k in process.env);
    console.log(JSON.stringify({ files: h.git(dir, "ls-files"), leaked }));
    h.cleanupRepos();
  `;
  const r = Bun.spawnSync(["bun", "-e", script], {
    env: {
      ...process.env,
      GIT_DIR: join(outer, "not-a-repo.git"),
      GIT_INDEX_FILE: join(outer, "index"),
      GIT_WORK_TREE: outer,
    },
  });
  expect(r.stderr.toString()).toBe("");
  expect(JSON.parse(r.stdout.toString())).toEqual({ files: "a.txt", leaked: [] });
});
