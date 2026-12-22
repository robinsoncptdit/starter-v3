import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { commit, emptyRepo, git, makeRepo, projectFile, runNext, SLOW, write } from "./helpers/git-repo";
import { cleanupRepos } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);
import { contractText } from "./helpers/contracts";

const promptsMd = await projectFile("PROMPTS.md");
// The template's starting list, written out: a copy's own features.json changes as features pass.
const templateFeatures = JSON.stringify({
  locked: false,
  features: [
    {
      id: "F-001",
      title: "Walking skeleton",
      outcome: "It starts.",
      verify: ["Run it."],
      checks: [],
      risk: "standard",
      depends_on: [],
      passes: false,
    },
  ],
});

function features(fs: object[]): string {
  return JSON.stringify({ locked: false, features: fs }, null, 2);
}

function feat(id: string, over: object = {}) {
  return { id, title: id, outcome: "It works.", verify: ["Run it."], checks: [], risk: "high", depends_on: [], passes: false, ...over };
}

const NO_OWNER = { "Owner run": "n/a" } as const;

describe("bun run next", () => {
  test("template state → Build write-contract F-001, exit 0", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures });
    const r = runNext(dir);
    expect(r.code).toBe(0);
    expect(r.stdout.startsWith("Next: Build, write-contract. F-001. Fresh session.\n---\n")).toBe(true);
  });

  test("high contract committed → Critic before, since = commit before the contract", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001")]) });
    const base = git(dir, "rev-parse", "HEAD");
    commit(dir, { "contracts/F-001.md": contractText(NO_OWNER) });
    const r = runNext(dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Next: Critic, before building. F-001. Fresh session that didn't write it.\n---\n");
    expect(r.stdout).toContain(`the diff since ${base.slice(0, 7)}`);
    expect(r.stdout).toContain("You're reviewing feature F-001.");
  });

  test("owner waiting line names bun run owner and prints first", () => {
    const step = "Owner only (Claude never runs this): read the real thing.";
    const reviewed = { "Contract review": "2026-12-09, none", Built: "2026-12-10", "Code review": "2026-12-10, none", "Diff review": "2026-12-11, none" };
    const dir = makeRepo({
      "PROMPTS.md": promptsMd,
      "features.json": features([feat("F-001", { verify: [step] }), feat("F-002")]),
    });
    commit(dir, { "contracts/F-001.md": contractText(reviewed) });
    const r = runNext(dir);
    expect(r.code).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines[0]).toBe(
      `Waiting on you: F-001 owner run. Steps: ${step}. When you've done it, run \`bun run owner F-001\` in your own terminal.`,
    );
    expect(lines[1]).toBe("Next: Build, write-contract. F-002. Fresh session.");
  });

  test("only owner work left prints no prompt", () => {
    const step = "Owner only (Claude never runs this): read the real thing.";
    const reviewed = { "Contract review": "2026-12-09, none", Built: "2026-12-10", "Code review": "2026-12-10, none", "Diff review": "2026-12-11, none" };
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001", { verify: [step] })]) });
    commit(dir, { "contracts/F-001.md": contractText(reviewed) });
    const r = runNext(dir);
    expect(r.code).toBe(0);
    expect(r.stdout.trimEnd().split("\n")).toHaveLength(1);
  });

  test("all pass prints so", () => {
    const dir = makeRepo({
      "PROMPTS.md": promptsMd,
      "features.json": features([feat("F-001", { risk: "standard", passes: true, checks: ["tests/a.test.ts"] })]),
      "tests/a.test.ts": "",
      "contracts/F-001.md": contractText({ "Contract review": "n/a", Built: "2026-12-10", "Code review": "2026-12-10, none", "Diff review": "n/a", ...NO_OWNER }),
    });
    expect(runNext(dir)).toMatchObject({
      code: 0,
      stdout: "All features pass.\nBefore you push, type /security-review in a Claude Code session here (README, \"Before you push\").\n",
    });
  });

  test("a code review step names the commits to review", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001", { risk: "standard" })]) });
    const std = { "Contract review": "n/a", "Diff review": "n/a", ...NO_OWNER } as const;
    commit(dir, { "contracts/F-001.md": contractText(std) });
    const added = git(dir, "rev-parse", "HEAD").slice(0, 7);
    commit(dir, { "contracts/F-001.md": contractText({ ...std, Built: "2026-12-10" }) });
    expect(runNext(dir, "--brief").stdout).toBe(`Next: Build, code-review. F-001. Commits: ${added}..HEAD. Fresh session.\n`);
  });

  test("a dirty contract refuses with exit 1", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001")]) });
    commit(dir, { "contracts/F-001.md": contractText(NO_OWNER) });
    write(dir, { "contracts/F-001.md": contractText(NO_OWNER, "Edited.") });
    const r = runNext(dir);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("next: F-001: contracts/F-001.md has uncommitted changes");
  });

  test("--check passes on the template and fails on a placeholder in a committed contract", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures });
    expect(runNext(dir, "--check")).toMatchObject({ code: 0, stdout: "", stderr: "" });
    commit(dir, { "contracts/F-001.md": contractText({ "Contract review": "<risk high only: none>" }, "It starts.") });
    const r = runNext(dir, "--check");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("hand-off check: 1 problem(s)");
    expect(r.stderr).toContain("  - F-001: Contract review line can't be read");
  });

  test("refuses in a repo with no commits", () => {
    const dir = emptyRepo();
    write(dir, { "PROMPTS.md": promptsMd, "features.json": templateFeatures });
    const r = runNext(dir);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe("next: the repository has no commits yet\n");
    expect(runNext(dir, "--check").code).toBe(0);
  });

  test("--check reports an invalid features.json", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": "{ not json" });
    const r = runNext(dir, "--check");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("hand-off check: features.json");
    expect(r.stderr).not.toContain("    at ");
  });

  test("contract in first commit goes to the critic, diffed from the empty tree", () => {
    const dir = makeRepo({
      "PROMPTS.md": promptsMd,
      "features.json": features([feat("F-001")]),
      "contracts/F-001.md": contractText(NO_OWNER),
    });
    const r = runNext(dir);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Next: Critic, before building. F-001.");
    const since = /the diff since (\S+)\./.exec(r.stdout)?.[1];
    expect(since).toBeDefined();
    // The critic runs exactly what the prompt prints.
    expect(git(dir, "diff", "--stat", since!, "HEAD")).toContain("contracts/F-001.md");
  });

  test("outside a git repository refuses", () => {
    const dir = emptyRepo();
    const r = runNext(`${dir}/.git`);
    expect(r.code).toBe(1);
    expect(r.stderr).toStartWith("next: ");
  });
});

describe("bun run next --brief", () => {
  test("prints the decision lines without the prompt", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures });
    expect(runNext(dir, "--brief")).toMatchObject({ code: 0, stdout: "Next: Build, write-contract. F-001. Fresh session.\n" });
  });
});

const example = await projectFile("harness/examples/BRIEF.md");
const unfinished = example.replace(/None\.\s*$/, "- Who pays? Answered by: Finance.\n");

describe("before the list is locked", () => {
  test("an unfinished brief means the interview comes next, not F-001", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures, "BRIEF.md": unfinished });
    const r = runNext(dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Next: Interview. BRIEF.md isn't finished.\n---\n");
    expect(r.stdout).toContain("Interview me");
    expect(runNext(dir, "--brief").stdout).toBe("Next: Interview. BRIEF.md isn't finished.\n");
  });
  test("a finished brief waits on Chuck to lock the list", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures, "BRIEF.md": example });
    const r = runNext(dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Waiting on you: ");
    expect(r.stdout).toContain('"locked": true');
    expect(r.stdout).not.toContain("---");
  });
  test("once locked, building starts", () => {
    const locked = templateFeatures.replace('"locked":false', '"locked":true');
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": locked, "BRIEF.md": example });
    expect(runNext(dir, "--brief").stdout).toBe("Next: Build, write-contract. F-001. Fresh session.\n");
  });
  test("a goal can't run an interview", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures, "BRIEF.md": unfinished });
    const r = runNext(dir, "--goal");
    expect(r.stdout).not.toContain("/goal");
    expect(r.stderr).toContain("interview");
  });
});

describe("bun run next --session", () => {
  test("a refusal is text on stdout and exit 0, so /next still loads", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001")]) });
    commit(dir, { "contracts/F-001.md": contractText(NO_OWNER) });
    write(dir, { "contracts/F-001.md": contractText(NO_OWNER, "Edited.") });
    const r = runNext(dir, "--session");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("next: F-001: contracts/F-001.md has uncommitted changes");
    expect(r.stdout).toContain("Quote");
  });
  test("otherwise it prints what bun run next prints", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures });
    expect(runNext(dir, "--session").stdout).toBe(runNext(dir).stdout);
  });
});

describe("bun run next --goal", () => {
  test("a Build step prints the /goal prompt, filled in", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": templateFeatures });
    const r = runNext(dir, "--goal");
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Next: Build, write-contract. F-001. Fresh session.\n---\n/goal ");
    expect(r.stdout).toContain("`bun run done F-001`");
  });
  test("a Critic step keeps its own prompt and says why", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001")]) });
    commit(dir, { "contracts/F-001.md": contractText(NO_OWNER) });
    const r = runNext(dir, "--goal");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("You're reviewing feature F-001.");
    expect(r.stdout).not.toContain("/goal");
    expect(r.stderr).toContain("critic");
  });
});

describe("bun run next --check and the contract's Outcome", () => {
  test("fails when the Outcome doesn't match features.json", () => {
    const dir = makeRepo({ "PROMPTS.md": promptsMd, "features.json": features([feat("F-001")]) });
    commit(dir, { "contracts/F-001.md": contractText(NO_OWNER, "It mostly works.") });
    const r = runNext(dir, "--check");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("F-001: the contract's Outcome");
    commit(dir, { "contracts/F-001.md": contractText(NO_OWNER, "It works.") });
    expect(runNext(dir, "--check").code).toBe(0);
  });
});
