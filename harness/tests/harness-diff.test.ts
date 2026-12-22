import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commit, git, gitEnv, makeRepo, run, SLOW, write } from "./helpers/git-repo";
import { cleanupRepos } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

const exports: string[] = [];
afterAll(() => {
  cleanupRepos();
  for (const d of exports.splice(0)) rmSync(d, { recursive: true, force: true });
});

const manifest = (files: string[]) => JSON.stringify({ files }, null, 2) + "\n";

/** A template repo with a stamp, a manifest and two harness files. */
function template(): string {
  return makeRepo({
    ".gitattributes": "harness/VERSION export-subst\n",
    "harness/VERSION": "$Format:%H %cs$\n",
    "harness/manifest.json": manifest(["scripts/a.ts", "scripts/b.ts"]),
    "scripts/a.ts": "a1\n",
    "scripts/b.ts": "b1\n",
  });
}

/** Export the template as README "Start a project" does, into a new git repo. */
function exportCopy(tpl: string): string {
  const dir = mkdtempSync(join(tmpdir(), "harness-copy-"));
  exports.push(dir);
  const archive = Bun.spawnSync(["git", "archive", "HEAD"], { cwd: tpl, env: gitEnv });
  const tar = Bun.spawnSync(["tar", "-x", "-C", dir], { stdin: archive.stdout });
  if (tar.exitCode !== 0) throw new Error(tar.stderr.toString());
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

const diff = (copy: string, ...args: string[]) => run(copy, "harness-diff.ts", args);

describe("bun run harness:diff", () => {
  test("reads ~/starter-v2 unless told otherwise", () => {
    const r = run(exportCopy(template()), "harness-diff.ts", [], { HOME: "/nonexistent-home", STARTER_TEMPLATE: "" });
    expect(r.stderr).toContain("/nonexistent-home/starter-v2");
  });

  test("a fresh export is up to date", () => {
    const tpl = template();
    const r = diff(exportCopy(tpl), tpl);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Up to date with the template");
  });

  test("lists a harness file the template changed after the export", () => {
    const tpl = template();
    const copy = exportCopy(tpl);
    commit(tpl, { "scripts/a.ts": "a2\n" });
    const r = diff(copy, tpl);
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("Up to date");
    expect(r.stdout).toMatch(/Changed in the template; take its version:\n {2}scripts\/a\.ts\n/);
    expect(r.stdout).not.toContain("scripts/b.ts");
  });

  test("a change made only in the copy is listed apart and is still up to date", () => {
    const tpl = template();
    const copy = exportCopy(tpl);
    write(copy, { "scripts/b.ts": "b-local\n" });
    const r = diff(copy, tpl);
    expect(r.stdout).toContain("Up to date with the template");
    expect(r.stdout).toMatch(/Changed only in this copy:\n {2}scripts\/b\.ts\n/);
  });

  test("a file both sides changed needs a hand merge", () => {
    const tpl = template();
    const copy = exportCopy(tpl);
    write(copy, { "scripts/a.ts": "a-local\n" });
    commit(tpl, { "scripts/a.ts": "a2\n" });
    const r = diff(copy, tpl);
    expect(r.stdout).toMatch(/Changed in both; merge by hand:\n {2}scripts\/a\.ts\n/);
  });

  test("a file the template added, and one it removed, are listed", () => {
    const tpl = template();
    const copy = exportCopy(tpl);
    git(tpl, "rm", "-q", "scripts/b.ts");
    commit(tpl, { "harness/manifest.json": manifest(["scripts/a.ts", "scripts/c.ts"]), "scripts/c.ts": "c1\n" });
    const r = diff(copy, tpl);
    expect(r.stdout).toMatch(/New in the template:\n {2}scripts\/c\.ts\n/);
    expect(r.stdout).toMatch(/Removed from the template:\n {2}scripts\/b\.ts\n/);
  });

  test("only committed template changes count", () => {
    const tpl = template();
    const copy = exportCopy(tpl);
    writeFileSync(join(tpl, "scripts/a.ts"), "uncommitted\n");
    expect(diff(copy, tpl).stdout).toContain("Up to date with the template");
  });

  test("an unfilled stamp refuses and points at --base", () => {
    const tpl = template();
    const copy = makeRepo({ "harness/VERSION": "$Format:%H %cs$\n", "scripts/a.ts": "a1\n" });
    const r = diff(copy, tpl);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--base");
  });

  test("--base names the template commit for a copy with no stamp", () => {
    const tpl = template();
    const base = git(tpl, "rev-parse", "HEAD");
    const copy = makeRepo({ "scripts/a.ts": "a1\n", "scripts/b.ts": "b1\n" });
    commit(tpl, { "scripts/b.ts": "b2\n" });
    const r = diff(copy, "--base", base, tpl);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Changed in the template; take its version:\n {2}scripts\/b\.ts\n/);
  });

  test("a base the template doesn't have refuses", () => {
    const tpl = template();
    const copy = exportCopy(tpl);
    const r = diff(copy, "--base", "0123456789abcdef0123456789abcdef01234567", tpl);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("isn't in the template");
  });
});
