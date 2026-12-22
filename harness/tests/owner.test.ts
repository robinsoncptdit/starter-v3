import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { ask, cleanNote, gate, precheck, record } from "../../scripts/owner";
import { contractText } from "./helpers/contracts";
import { commit, git, gitEnv, makeRepo, projectRoot, run, SLOW, write } from "./helpers/git-repo";
import { cleanupRepos } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

// record() runs git in-process: keep the user's own git config (signing, hooks) out of it.
for (const k of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) {
  process.env[k] = gitEnv[k];
}

const STEP = "Owner only (Claude never runs this): read the real thing.";
const reviewed = { "Contract review": "2026-12-09, none", Built: "2026-12-10", "Code review": "2026-12-10, none", "Diff review": "2026-12-11, none" };

function repo(handoff: Parameters<typeof contractText>[0] | undefined, over: object = {}) {
  const f = { id: "F-001", title: "x", outcome: "x", verify: [STEP], checks: [], risk: "high", depends_on: [], passes: false, ...over };
  const files: Record<string, string> = { "features.json": JSON.stringify({ locked: false, features: [f] }) };
  if (handoff) files["contracts/F-001.md"] = contractText(handoff);
  return makeRepo(files);
}

const sink = () => new Writable({ write: (_c, _e, cb) => cb() });

describe("gate", () => {
  test("no TTY refuses", () => {
    expect(gate({}, false, true)).toBe("owner: run this in your own terminal");
    expect(gate({}, true, false)).toBe("owner: run this in your own terminal");
  });
  test("a TTY with CLAUDECODE refuses", () => {
    expect(gate({ CLAUDECODE: "1" }, true, true)).toBe("owner: refused inside Claude Code (CLAUDECODE is set)");
  });
  test("a TTY without CLAUDECODE passes", () => {
    expect(gate({ CLAUDECODE: "" }, true, true)).toBeUndefined();
  });
});

describe("precheck", () => {
  test("ready returns the owner steps", () => {
    expect(precheck(repo(reviewed), "F-001")).toEqual({ steps: [STEP] });
  });
  test("unknown feature", () => {
    expect(precheck(repo(reviewed), "F-009")).toEqual({ refuse: "owner: F-009 is not in features.json" });
  });
  test("no owner steps", () => {
    const r = precheck(repo({ ...reviewed, "Owner run": "n/a" }, { verify: ["Run it."] }), "F-001");
    expect(r).toEqual({ refuse: 'owner: F-001 has no verify step starting "Owner only"' });
  });
  test("no contract", () => {
    expect(precheck(repo(undefined), "F-001")).toEqual({ refuse: "owner: contracts/F-001.md doesn't exist yet" });
  });
  test("dirty contract", () => {
    const dir = repo(reviewed);
    write(dir, { "contracts/F-001.md": contractText(reviewed) + "\nedit\n" });
    expect(precheck(dir, "F-001")).toEqual({ refuse: "owner: contracts/F-001.md has uncommitted changes; commit them first" });
  });
  test("not built", () => {
    const r = precheck(repo({ "Contract review": "2026-12-09, none" }), "F-001");
    expect(r).toEqual({ refuse: "owner: F-001 isn't built yet; a Build session builds it first" });
  });
  test("before the code review passed", () => {
    const r = precheck(repo({ ...reviewed, "Code review": "" }), "F-001");
    expect(r).toEqual({ refuse: "owner: F-001's code review hasn't passed yet; a Build session does that first" });
  });
  test("high risk before the diff review passed", () => {
    const r = precheck(repo({ ...reviewed, "Diff review": "" }), "F-001");
    expect(r).toEqual({ refuse: "owner: F-001's diff review hasn't passed yet; the critic reviews the change first" });
  });
  test("already passed", () => {
    const r = precheck(repo({ ...reviewed, "Owner run": "2026-12-12, passed, ok" }), "F-001");
    expect(r).toEqual({ refuse: "owner: F-001's owner run is already recorded as passed" });
  });
  test("failed and not cleared", () => {
    const r = precheck(repo({ ...reviewed, "Owner run": "2026-12-12, failed, off" }), "F-001");
    expect(r).toEqual({ refuse: "owner: F-001's last owner run failed; a Build session fixes it and clears the line first" });
  });
});

describe("record", () => {
  test("writes the line and commits only the contract", () => {
    const dir = repo(reviewed);
    commit(dir, { "notes.txt": "a" });
    write(dir, { "notes.txt": "b" });
    const hash = record(dir, "F-001", true, "412 people", "2026-12-12");
    expect(git(dir, "rev-parse", "HEAD")).toBe(hash);
    expect(git(dir, "show", "--format=%s", "--name-only", "HEAD").split("\n").filter(Boolean)).toEqual([
      "F-001: owner run passed",
      "contracts/F-001.md",
    ]);
    expect(git(dir, "status", "--porcelain")).toBe("M notes.txt");
    expect(readFileSync(join(dir, "contracts/F-001.md"), "utf8")).toContain("- Owner run: 2026-12-12, passed, 412 people\n");
  });
  test("a failed run says failed", () => {
    const dir = repo(reviewed);
    record(dir, "F-001", false, "count off", "2026-12-12");
    expect(git(dir, "log", "-1", "--format=%s")).toBe("F-001: owner run failed");
  });
});

describe("ask", () => {
  test("reads y and a note", async () => {
    expect(await ask(Readable.from(["maybe\n", "y\n", "fine\n"]), sink())).toEqual({ passed: true, note: "fine" });
  });
  test("an empty note becomes no note", async () => {
    expect(await ask(Readable.from(["n\n", "\n"]), sink())).toEqual({ passed: false, note: "no note" });
  });
  test("abort at the prompt writes nothing", async () => {
    expect(await ask(Readable.from([]), sink())).toBeUndefined();
    expect(await ask(Readable.from(["y\n"]), sink())).toBeUndefined();
  });
  test("cleanNote joins lines and cuts at 200", () => {
    expect(cleanNote("a\nb")).toBe("a b");
    expect(cleanNote("x".repeat(300))).toHaveLength(200);
  });
});

describe("end to end", () => {
  test("refuses without a TTY", () => {
    const dir = repo(reviewed);
    const before = readFileSync(join(dir, "contracts/F-001.md"), "utf8");
    const r = run(dir, "owner.ts", ["F-001"], { CLAUDECODE: "" });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("owner: run this in your own terminal");
    expect(readFileSync(join(dir, "contracts/F-001.md"), "utf8")).toBe(before);
  });
  test("refuses under CLAUDECODE even with a TTY", () => {
    const dir = repo(reviewed);
    // `script` gives the command a terminal. macOS takes the command as arguments; Linux takes it after -c.
    const owner = join(projectRoot, "scripts/owner.ts");
    const inTerminal =
      process.platform === "darwin"
        ? ["script", "-q", "/dev/null", "bun", owner, "F-001"]
        : ["script", "-qec", `bun '${owner}' F-001`, "/dev/null"];
    const r = Bun.spawnSync(inTerminal, {
      cwd: dir,
      env: { ...gitEnv, CLAUDECODE: "1" },
      stdin: "pipe",
    });
    expect(r.exitCode).toBe(1);
    expect(r.stdout.toString() + r.stderr.toString()).toContain("CLAUDECODE");
    expect(git(dir, "log", "--format=%s")).toBe("first");
  });
});

describe("record when the commit fails", () => {
  test("restores the contract and throws", () => {
    const dir = repo(reviewed);
    const before = readFileSync(join(dir, "contracts/F-001.md"), "utf8");
    write(dir, { ".git/index.lock": "" });
    expect(() => record(dir, "F-001", true, "ok", "2026-12-12")).toThrow("git commit failed");
    expect(readFileSync(join(dir, "contracts/F-001.md"), "utf8")).toBe(before);
  });
});
