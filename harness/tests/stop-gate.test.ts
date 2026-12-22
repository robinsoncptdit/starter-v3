import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { missingGuards } from "../../scripts/guards";
import { contractText } from "./helpers/contracts";
import { cleanupRepos, commit, gitEnv, makeRepo, projectFile, projectRoot, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

const promptsMd = await projectFile("PROMPTS.md");
const scripts = Object.fromEntries(
  readdirSync(join(projectRoot, "scripts"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => [`scripts/${f}`, readFileSync(join(projectRoot, "scripts", f), "utf8")]),
);

const feature = (over: object = {}) => ({
  id: "F-001",
  title: "x",
  outcome: "It works.",
  verify: ["Run it."],
  checks: [],
  risk: "standard",
  depends_on: [],
  passes: false,
  ...over,
});

/** A project holding the real scripts, whose `bun run check` is `check`. */
function project(check: string, extra: Record<string, string> = {}): string {
  return makeRepo({
    ...scripts,
    "package.json": JSON.stringify({ name: "p", private: true, type: "module", scripts: { check } }),
    "features.json": JSON.stringify({ locked: false, features: [feature()] }),
    "PROMPTS.md": promptsMd,
    ...extra,
  });
}

function stop(dir: string, input: object = {}) {
  const r = Bun.spawnSync(["bun", join(dir, "scripts/stop-gate.ts")], {
    cwd: dir,
    env: gitEnv,
    stdin: new TextEncoder().encode(JSON.stringify({ session_id: "s1", ...input })),
  });
  return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

const again = { stop_hook_active: true };
const message = (stdout: string) => (JSON.parse(stdout) as { systemMessage: string }).systemMessage;

describe("stop-gate", () => {
  test("a passing check lets the turn end and shows the next step as a systemMessage", () => {
    const r = stop(project("true"));
    expect(r.code).toBe(0);
    expect(message(r.stdout)).toStartWith("Next: Build, write-contract. F-001.");
    expect(message(r.stdout)).not.toContain("---");
  });

  test("a failing check blocks the stop", () => {
    const r = stop(project("false"));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("`bun run check` fails");
  });

  test("the hand-off check runs even when package.json drops it", () => {
    const bad = contractText({ "Contract review": "garbage", "Diff review": "n/a", "Owner run": "n/a" });
    const dir = project("true");
    commit(dir, { "contracts/F-001.md": bad });
    const r = stop(dir);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("hand-off check");
  });

  test("the size check runs even when package.json drops it", () => {
    const r = stop(project("true", { "PROGRESS.md": "x\n".repeat(40) }));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("PROGRESS.md has 40 lines");
  });
});

// /goal is itself a Stop hook, so stop_hook_active is true for most of a goal
// run. The gate counts its own blocks and never reads that flag as "skip".
describe("stop-gate counts its own blocks", () => {
  test("a stop another hook continued is still checked", () => {
    const r = stop(project("false"), again);
    expect(r.code).toBe(2);
  });

  test("blocks twice, then lets the turn end and says on screen that the check still fails", () => {
    const dir = project("false");
    expect(stop(dir).code).toBe(2);
    expect(stop(dir, again).code).toBe(2);
    const r = stop(dir, again);
    expect(r.code).toBe(0);
    expect(message(r.stdout)).toContain("still fails");
  });

  test("after letting one through, the next stop in the same run is checked again", () => {
    const dir = project("false");
    stop(dir);
    stop(dir, again);
    expect(stop(dir, again).code).toBe(0);
    expect(stop(dir, again).code).toBe(2);
  });

  test("a new turn starts the count over", () => {
    const dir = project("false");
    stop(dir);
    stop(dir, again);
    expect(stop(dir).code).toBe(2);
    expect(stop(dir, again).code).toBe(2);
  });

  test("a passing check in between clears the count", () => {
    const dir = project("test ! -e broken", { broken: "" });
    expect(stop(dir).code).toBe(2);
    Bun.spawnSync(["rm", join(dir, "broken")]);
    expect(stop(dir, again).code).toBe(0);
    Bun.spawnSync(["touch", join(dir, "broken")]);
    expect(stop(dir, again).code).toBe(2);
    expect(stop(dir, again).code).toBe(2);
    expect(stop(dir, again).code).toBe(0);
  });

  test("two sessions in one folder count apart", () => {
    const dir = project("false");
    stop(dir);
    stop(dir, again);
    expect(stop(dir, { ...again, session_id: "s2" }).code).toBe(2);
    expect(stop(dir, again).code).toBe(0);
  });

  test("the count leaves nothing in the working tree", () => {
    const dir = project("false");
    stop(dir);
    const r = Bun.spawnSync(["git", "status", "--porcelain"], { cwd: dir, env: gitEnv });
    expect(r.stdout.toString()).toBe("");
  });

  test("when it can't keep a count, a second failure is let through instead of trapping the session", () => {
    const dir = project("false");
    // A file where the count's folder belongs: nothing can be written under it.
    Bun.write(join(dir, ".git/harness-stop-gate"), "in the way");
    expect(stop(dir).code).toBe(2);
    expect(stop(dir, again).code).toBe(0);
  });
});

describe("stop-gate and background agents", () => {
  const task = (type: string) => ({ id: "t1", type, status: "running", description: "d" });

  test.each(["subagent", "workflow"])("waits, without checking, while a %s is running", (type) => {
    const r = stop(project("false"), { background_tasks: [task(type)] });
    expect(r.code).toBe(0);
    expect(message(r.stdout)).toContain("still running");
  });

  test("a background shell, such as a dev server, doesn't skip the check", () => {
    expect(stop(project("false"), { background_tasks: [task("shell")] }).code).toBe(2);
  });

  test("an empty or missing list doesn't skip the check", () => {
    expect(stop(project("false"), { background_tasks: [] }).code).toBe(2);
    expect(stop(project("false")).code).toBe(2);
  });
});

describe("the guards run once per stop", () => {
  const guards = ["check-features.ts", "next.ts --check", "check-brief.ts", "check-sizes.ts"];
  const chain = `true && ${guards.map((g) => `bun scripts/${g}`).join(" && ")}`;
  test("a check script that chains them all leaves nothing to run directly", () => {
    expect(missingGuards(chain)).toEqual([]);
  });
  test("one that drops a guard gets that guard run directly", () => {
    expect(missingGuards(chain.replace(" && bun scripts/check-sizes.ts", ""))).toEqual(["check-sizes.ts"]);
    expect(missingGuards("true")).toEqual(guards);
    expect(missingGuards(undefined)).toEqual(guards);
  });
  test("one that could swallow a failure doesn't count", () => {
    for (const bad of [`${chain} || true`, `${chain}; true`, `${chain} | cat`, `${chain} & true`, `# ${chain}`, chain.replace("check-brief.ts", "check-brief.ts --help")]) {
      expect(missingGuards(bad)).not.toEqual([]);
    }
  });
  test("the template's own check script chains them", () => {
    const pkg = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8")) as { scripts: { check: string } };
    expect(missingGuards(pkg.scripts.check.replace(/bun run features:check/, "bun scripts/check-features.ts"))).toEqual([]);
    expect(missingGuards(pkg.scripts.check)).toEqual([]);
  });
});
