import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contractText } from "./helpers/contracts";
import { cleanupRepos, commit, gitEnv, makeRepo, projectFile, projectRoot, SLOW, write } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

const promptsMd = await projectFile("PROMPTS.md");
const scripts = Object.fromEntries(
  readdirSync(join(projectRoot, "scripts"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => [`scripts/${f}`, readFileSync(join(projectRoot, "scripts", f), "utf8")]),
);
const OWNER_STEP = "Owner only (Claude never runs this): read the real thing.";

function project(over: object = {}, check = "true", extra: Record<string, string> = {}): string {
  const f = { id: "F-001", title: "x", outcome: "It works.", verify: ["Run it."], checks: [], risk: "standard", depends_on: [], passes: false, ...over };
  return makeRepo({
    ...scripts,
    "package.json": JSON.stringify({ name: "p", private: true, type: "module", scripts: { check } }),
    "features.json": JSON.stringify({ locked: false, features: [f] }),
    "PROMPTS.md": promptsMd,
    ...extra,
  });
}

function done(dir: string, ...args: string[]) {
  const r = Bun.spawnSync(["bun", join(dir, "scripts/done.ts"), ...args], { cwd: dir, env: gitEnv });
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` };
}

const standard = { "Contract review": "n/a", "Diff review": "n/a", "Owner run": "n/a" } as const;

describe("bun run done", () => {
  test("a feature with a Build step left isn't done, and the step is named", () => {
    const dir = project();
    expect(done(dir, "F-001")).toMatchObject({ code: 1 });
    expect(done(dir, "F-001").out).toContain("not done: F-001");
    expect(done(dir, "F-001").out).toContain("write-contract");
  });

  test("a passing feature is done", () => {
    const dir = project({ passes: true, checks: ["tests/a.test.ts"] }, "true", {
      "tests/a.test.ts": "",
      "contracts/F-001.md": contractText({ ...standard, Built: "2026-12-22", "Code review": "2026-12-22, none" }),
    });
    const r = done(dir, "F-001");
    expect(r.out).toStartWith("done: F-001, passes");
    expect(r.code).toBe(0);
  });

  test("a built feature without its code review isn't done", () => {
    const dir = project();
    commit(dir, { "contracts/F-001.md": contractText({ ...standard, Built: "2026-12-22" }) });
    const r = done(dir, "F-001");
    expect(r.code).toBe(1);
    expect(r.out).toContain('"code-review" is still to do');
  });

  test("a high-risk feature that needs the critic is done for this session", () => {
    const dir = project({ risk: "high" });
    commit(dir, { "contracts/F-001.md": contractText({ "Owner run": "n/a" }) });
    const r = done(dir, "F-001");
    expect(r.out).toContain("critic");
    expect(r.code).toBe(0);
  });

  test("a feature waiting on an owner run is done for this session", () => {
    const dir = project({ verify: [OWNER_STEP] });
    commit(dir, { "contracts/F-001.md": contractText({ "Contract review": "n/a", "Diff review": "n/a", Built: "2026-12-22", "Code review": "2026-12-22, none" }) });
    const r = done(dir, "F-001");
    expect(r.out).toContain("waiting on Chuck");
    expect(r.code).toBe(0);
  });

  test("a failing check means not done, whatever the router says", () => {
    const dir = project({ passes: true, checks: ["tests/a.test.ts"] }, "false", {
      "tests/a.test.ts": "",
      "contracts/F-001.md": contractText({ ...standard, Built: "2026-12-22", "Code review": "2026-12-22, none" }),
    });
    const r = done(dir, "F-001");
    expect(r.code).toBe(1);
    expect(r.out).toContain("check fails");
  });

  test("uncommitted work means not done, new files included", () => {
    const dir = project({ passes: true, checks: ["tests/a.test.ts"] }, "true", {
      "tests/a.test.ts": "",
      "contracts/F-001.md": contractText({ ...standard, Built: "2026-12-22", "Code review": "2026-12-22, none" }),
    });
    write(dir, { "src/new.ts": "" });
    const r = done(dir, "F-001");
    expect(r.code).toBe(1);
    expect(r.out).toContain("src/new.ts");
  });

  test("an unreadable contract means not done, with the reason", () => {
    const dir = project();
    commit(dir, { "contracts/F-001.md": "# no hand-off\n" });
    const r = done(dir, "F-001");
    expect(r.code).toBe(1);
    expect(r.out).toContain("no Hand-off section");
  });

  test("an unknown or missing id refuses", () => {
    const dir = project();
    expect(done(dir, "F-009")).toMatchObject({ code: 1 });
    expect(done(dir)).toMatchObject({ code: 1 });
  });
});
