import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanupRepos, commit, git, gitEnv, makeRepo, projectFile, projectRoot, SLOW, write } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

const bin = mkdtempSync(join(tmpdir(), "fake-bin-"));
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec bun '${join(projectRoot, "harness/tests/helpers/fake-claude.ts")}' "$@"\n`);
chmodSync(join(bin, "claude"), 0o755);
afterAll(() => {
  cleanupRepos();
  rmSync(bin, { recursive: true, force: true });
});

const promptsMd = await projectFile("PROMPTS.md");
const brief = await projectFile("harness/examples/BRIEF.md");
const scripts = Object.fromEntries(
  readdirSync(join(projectRoot, "scripts"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => [`scripts/${f}`, readFileSync(join(projectRoot, "scripts", f), "utf8")]),
);

const feat = (id: string, over: object = {}) => ({
  id, title: `Title ${id}`, outcome: "It works.", verify: ["Run it."], checks: [], risk: "standard", depends_on: [], passes: false, ...over,
});

function project(features: object[], over: { locked?: boolean; brief?: string } = {}): string {
  return makeRepo({
    ...scripts,
    "harness/manifest.json": JSON.stringify({ files: ["scripts/auto.ts", "PROMPTS.md", "package.json"] }),
    "package.json": JSON.stringify({ name: "p", private: true, type: "module", scripts: { check: "true" } }),
    "features.json": JSON.stringify({ locked: over.locked ?? true, features }),
    "BRIEF.md": over.brief ?? brief,
    "PROMPTS.md": promptsMd,
    "tests/a.test.ts": "",
  });
}

function auto(dir: string, fake = "", args: string[] = [], env: Record<string, string> = {}) {
  const log = join(dir, ".git", "fake.log");
  const r = Bun.spawnSync(["bun", join(dir, "scripts/auto.ts"), "--quiet", ...args], {
    cwd: dir,
    env: { ...gitEnv, CLAUDECODE: "", PATH: `${bin}:${process.env.PATH}`, FAKE: fake, FAKE_LOG: log, ...env },
    stdin: "ignore",
  });
  const sessions = existsSync(log)
    ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { prompt: string; argv: string[]; wait: string })
    : [];
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}`, sessions };
}

describe("bun run auto", () => {
  test("gives each feature its own fresh session, and stops when all pass", () => {
    const dir = project([feat("F-001"), feat("F-002", { depends_on: ["F-001"] })]);
    const r = auto(dir);
    expect(r.out).toContain("All features pass");
    expect(r.code).toBe(0);
    expect(r.sessions).toHaveLength(2);
    expect(r.sessions[0]!.prompt).toStartWith("/goal ");
    expect(r.sessions[0]!.prompt).toContain("F-001");
    expect(r.sessions[1]!.prompt).toContain("F-002");
    const ids = r.sessions.map((s) => s.argv[s.argv.indexOf("--session-id") + 1]);
    expect(new Set(ids).size).toBe(2);
    expect(r.sessions.flatMap((s) => s.argv).filter((a) => ["--continue", "--resume", "--dangerously-skip-permissions"].includes(a))).toEqual([]);
  });

  test("a high-risk feature alternates between builder and critic, each one fresh", () => {
    const r = auto(project([feat("F-001", { risk: "high" })]));
    expect(r.code).toBe(0);
    expect(r.sessions.map((s) => (s.prompt.startsWith("/goal ") ? "build" : "critic"))).toEqual(["build", "critic", "build", "critic", "build"]);
  });

  test("a bug the code review finds is fixed and reviewed again, without a stop", () => {
    const dir = project([feat("F-001")]);
    const r = auto(dir, "review-finds-bug");
    expect(r.code).toBe(0);
    const log = git(dir, "log", "--format=%s", "--reverse").split("\n");
    expect(log.filter((l) => l.includes("code review"))).toEqual(["F-001: code review, fails", "F-001: code review, none"]);
  });

  test("after F-001, mentions the launch recipe once, and not when there is one", () => {
    const list = [feat("F-001"), feat("F-002")];
    expect(auto(project(list)).out.split("/run-skill-generator")).toHaveLength(2);
    const dir = project(list);
    commit(dir, { ".claude/skills/run-app/SKILL.md": "---\nname: run-app\ndescription: x\n---\n" });
    expect(auto(dir).out).not.toContain("/run-skill-generator");
  });

  test("runs in auto mode and lets background agents take longer than ten minutes", () => {
    const [s] = auto(project([feat("F-001")])).sessions;
    expect(s!.argv[s!.argv.indexOf("--permission-mode") + 1]).toBe("auto");
    expect(Number(s!.wait)).toBeGreaterThan(600_000);
  });

  test("stops for an owner run, after building what else it can", () => {
    const step = "Owner only (Claude never runs this): check the live system.";
    const r = auto(project([feat("F-001", { verify: [step] }), feat("F-002")]));
    expect(r.sessions).toHaveLength(2);
    expect(r.out).toContain("bun run owner F-001");
    expect(r.code).toBe(0);
  });
});

describe("bun run auto stops and asks", () => {
  const one = () => project([feat("F-001"), feat("F-002")]);

  test("when a session made no progress, and shows what it said", () => {
    const r = auto(one(), "stuck");
    expect(r.sessions).toHaveLength(1);
    expect(r.out).toContain("Chuck has to decide");
    expect(r.out).toContain("claude --resume");
    expect(r.code).toBe(1);
  });

  test("when a session leaves work uncommitted", () => {
    const r = auto(one(), "dirty");
    expect(r.sessions).toHaveLength(1);
    expect(r.out).toContain("half-done.ts");
    expect(r.code).toBe(1);
  });

  test("when /goal didn't run, though the session reported success", () => {
    const r = auto(one(), "goal-refused");
    expect(r.sessions).toHaveLength(1);
    expect(r.out).toContain("/goal can't run yet");
    expect(r.code).toBe(1);
  });

  test.each([["untrusted", "trust"], ["manual", "auto mode"]])("at once when the session starts %s", (fake, word) => {
    const at = Date.now();
    const r = auto(one(), fake);
    expect(r.out).toContain(word);
    expect(r.code).toBe(1);
    expect(Date.now() - at).toBeLessThan(60_000);
  });

  test("when the same review has failed three times", () => {
    const r = auto(project([feat("F-001", { risk: "high" })]), "critic-always-fails");
    expect(r.sessions.filter((s) => s.prompt.startsWith("You're reviewing"))).toHaveLength(3);
    expect(r.out).toContain("failed 3 times");
    expect(r.code).toBe(1);
  });

  test("when the code review has failed three times", () => {
    const r = auto(one(), "review-always-fails");
    expect(r.out).toContain("F-001's code review has failed 3 times");
    expect(r.sessions.length).toBeLessThanOrEqual(3);
    expect(r.code).toBe(1);
  });

  test("when a critic changed more than its contract", () => {
    const r = auto(project([feat("F-001", { risk: "high" })]), "critic-edits-code");
    expect(r.out).toContain("src.ts");
    expect(r.code).toBe(1);
  });

  test("when a session changed the brief or the harness", () => {
    const r = auto(one(), "edits-brief");
    expect(r.sessions).toHaveLength(1);
    expect(r.out).toContain("BRIEF.md");
    expect(r.code).toBe(1);
  });

  test("at the session limit, and says how to go on", () => {
    const r = auto(one(), "", ["--sessions", "1"]);
    expect(r.sessions).toHaveLength(1);
    expect(r.out).toContain("--sessions");
    expect(r.code).toBe(1);
  });

  test("after one feature, when asked for one", () => {
    const r = auto(one(), "", ["--feature", "F-001"]);
    expect(r.sessions).toHaveLength(1);
    expect(r.out).toContain("F-001 is finished");
    expect(r.code).toBe(0);
  });
});

describe("bun run auto from the very start", () => {
  // Bun's own terminal, not `script`: on macOS Bun gives a child's stdin a
  // socket, and macOS `script` refuses one ("tcgetattr/ioctl: Operation not
  // supported on socket").
  async function inTerminal(dir: string, typed: string) {
    const log = join(dir, ".git", "fake.log");
    let out = "";
    let answered = false;
    const p = Bun.spawn(["bun", join(dir, "scripts/auto.ts"), "--quiet"], {
      cwd: dir,
      env: { ...gitEnv, CLAUDECODE: "", PATH: `${bin}:${process.env.PATH}`, FAKE: "", FAKE_LOG: log, FAKE_BRIEF: brief },
      terminal: {
        cols: 200,
        rows: 50,
        data(terminal, bytes) {
          out += new TextDecoder().decode(bytes);
          if (answered || !out.includes("(y/n)")) return;
          answered = true;
          terminal.write(typed);
        },
      },
    });
    const code = await p.exited;
    p.terminal?.close();
    return { code, out, sessions: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0 };
  }

  test("opens the interview, asks before it locks the list, then builds", async () => {
    const dir = project([feat("F-001")], { locked: false, brief: "# Brief\n" });
    const r = await inTerminal(dir, "y\n");
    expect(r.out).toContain("Title F-001");
    expect(r.out).toContain("All features pass");
    expect(git(dir, "log", "--format=%s")).toContain("Lock the feature list");
    expect(r.sessions).toBe(2);
  });

  test("anything but yes leaves the list unlocked and builds nothing", async () => {
    const dir = project([feat("F-001")], { locked: false });
    const r = await inTerminal(dir, "n\n");
    expect(r.out).toContain("stays unlocked");
    expect(JSON.parse(readFileSync(join(dir, "features.json"), "utf8")).locked).toBe(false);
    expect(r.sessions).toBe(0);
  });
});

describe("bun run auto starts nothing", () => {
  const refuses = (r: ReturnType<typeof auto>, word: string) => {
    expect(r.out).toContain(word);
    expect(r.sessions).toHaveLength(0);
    expect(r.code).toBe(1);
  };
  test("inside Claude Code", () => refuses(auto(project([feat("F-001")]), "", [], { CLAUDECODE: "1" }), "inside Claude Code"));
  test("over uncommitted work", () => {
    const dir = project([feat("F-001")]);
    write(dir, { "mine.ts": "" });
    refuses(auto(dir), "mine.ts");
  });
  test("while another run is going", () => {
    const dir = project([feat("F-001")]);
    write(dir, { ".git/harness-auto.lock": String(process.pid) });
    refuses(auto(dir), "already running");
  });
  test("before the list is locked, without a terminal to ask in", () => {
    refuses(auto(project([feat("F-001")], { locked: false })), "locked");
    refuses(auto(project([feat("F-001")], { locked: false, brief: "# Brief\n" })), "nterview");
  });
  test("for a flag it doesn't know", () => refuses(auto(project([feat("F-001")]), "", ["--yolo"]), "--yolo"));
  test("on a dry run, which names the next session", () => {
    const r = auto(project([feat("F-001")]), "", ["--dry-run"]);
    expect(r.out).toContain("F-001");
    expect(r.sessions).toHaveLength(0);
    expect(r.code).toBe(0);
  });
  test("a lock left by a run that died doesn't block the next one", () => {
    const dir = project([feat("F-001")]);
    write(dir, { ".git/harness-auto.lock": "999999999" });
    expect(auto(dir).code).toBe(0);
    expect(existsSync(join(dir, ".git/harness-auto.lock"))).toBe(false);
    expect(git(dir, "status", "--porcelain")).toBe("");
  });
});
