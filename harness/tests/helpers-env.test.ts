import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectRoot, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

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

// Bun.spawnSync without `env` hands the child the environment this process
// started with, not process.env as it is now. A script called in-process would
// then miss what the helpers set and still see what they removed.
test("a script the tests call in-process sees the environment the helpers set", () => {
  const script = `
    const h = await import(${JSON.stringify(join(projectRoot, "harness/tests/helpers/git-repo.ts"))});
    const { loadContract } = await import(${JSON.stringify(join(projectRoot, "scripts/repo.ts"))});
    const { record } = await import(${JSON.stringify(join(projectRoot, "scripts/owner.ts"))});
    const dir = h.makeRepo({ "contracts/F-001.md": "# x\\n\\n## Hand-off\\n\\n- Contract review: n/a\\n- Built: 2026-12-22\\n- Code review: 2026-12-22, none\\n- Diff review: n/a\\n- Owner run:\\n" });
    record(dir, "F-001", true, "ok", "2026-12-22");
    console.log(JSON.stringify({ author: h.git(dir, "log", "-1", "--format=%an"), versions: loadContract(dir, "F-001").history().length }));
    h.cleanupRepos();
  `;
  const r = Bun.spawnSync(["bun", "-e", script], {
    env: { PATH: process.env.PATH!, HOME: outer, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_DIR: join(outer, "not-a-repo.git") },
  });
  expect(r.stderr.toString()).toBe("");
  expect(JSON.parse(r.stdout.toString())).toEqual({ author: "Test", versions: 2 });
});

// Each test here can start dozens of processes, and a Mac with endpoint
// protection takes far longer to start one than a Linux machine does.
test("every test file that starts processes sets the longer time limit itself", () => {
  const dir = join(projectRoot, "harness/tests");
  const missing = readdirSync(dir).filter((f) => {
    if (!f.endsWith(".test.ts")) return false;
    const text = readFileSync(join(dir, f), "utf8");
    return /spawn|\brun\(|runNext\(|makeRepo\(|emptyRepo\(/.test(text) && !/^setDefaultTimeout\(SLOW\);$/m.test(text);
  });
  expect(missing).toEqual([]);
});
