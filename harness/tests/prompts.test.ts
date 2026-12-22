import { describe, expect, test } from "bun:test";
import { extractPrompt, fillCritic, fillGoal } from "../../scripts/prompts";
import { projectFile } from "./helpers/git-repo";

const promptsMd = await projectFile("PROMPTS.md");

describe("prompts", () => {
  test("extractPrompt finds Build and Critic in the real PROMPTS.md", () => {
    expect(extractPrompt(promptsMd, "Build")).toContain("PROGRESS.md");
    expect(extractPrompt(promptsMd, "Critic")).toContain("You're reviewing feature <id>");
  });

  test("extractPrompt refuses a missing heading", () => {
    expect(() => extractPrompt("# Prompts\n", "Build")).toThrow('PROMPTS.md has no "Build" section with a code block');
  });

  test("fillCritic keeps only the stage's line and fills id and since", () => {
    const t = extractPrompt(promptsMd, "Critic");
    const before = fillCritic(t, "F-002", "abc1234", "before");
    expect(before).toContain("You're reviewing feature F-002.");
    expect(before).toContain("the diff since abc1234");
    expect(before).toContain("Is the contract complete?");
    expect(before).not.toContain("Does the change do what the contract says?");
    expect(before).not.toContain("<");
    const after = fillCritic(t, "F-002", "abc1234", "after");
    expect(after).toContain("Does the change do what the contract says?");
    expect(after).not.toContain("Is the contract complete?");
  });
});

import { BUILD_STEPS } from "../../scripts/route";

describe("Build prompt and router agree", () => {
  test("Build prompt names every BuildStep", () => {
    const build = extractPrompt(promptsMd, "Build");
    for (const step of BUILD_STEPS) expect([step, build.includes(`- ${step}:`)]).toEqual([step, true]);
  });
});

describe("hand-off instructions", () => {
  test("Build prompt says what to do when bun run next refuses", () => {
    expect(extractPrompt(promptsMd, "Build")).toContain("If `bun run next` refuses");
  });
  test("Critic prompt ends with the output of bun run next", () => {
    expect(extractPrompt(promptsMd, "Critic")).toContain("End your reply with the full output of `bun run next`.");
  });
});

describe("test isolation", () => {
  test("no test reads the project's own features.json", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(import.meta.dir);
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith(".test.ts") && f !== "check-features.test.ts" && f !== "prompts.test.ts")
      .filter((f) => /projectFile\("features\.json"\)|\.\.\/features\.json/.test(readFileSync(join(dir, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("context stays bounded", () => {
  test("Build prompt uses --brief mid-run and the full output only at the end", () => {
    const build = extractPrompt(promptsMd, "Build");
    expect(build).toContain("run `bun run next --brief`");
    expect(build).toContain("End your reply with the full output of `bun run next`.");
  });
});

describe("goal prompt", () => {
  // Claude Code refuses a /goal condition over 4,000 characters.
  test("names the feature and step, has a turn limit, and fits", () => {
    const g = fillGoal(extractPrompt(promptsMd, "Goal"), "F-003", "build");
    expect(g).toStartWith("/goal ");
    expect(g).toContain("`bun run done F-003`");
    expect(g).toContain("build");
    expect(g).toMatch(/stop after \d+ turns/i);
    expect(g).not.toMatch(/<(id|step)>/);
    expect(g.length).toBeLessThan(4000);
  });
  test("leaves the critic to a session that didn't write the feature", () => {
    expect(extractPrompt(promptsMd, "Goal")).toContain("Don't start the step that comes next");
    expect(extractPrompt(promptsMd, "Build")).toContain("Never run the critic as an agent of this session");
  });
});

describe("prompts stay small", () => {
  test("Build and Critic each fit well under a screenful of tokens", () => {
    expect(extractPrompt(promptsMd, "Build").length).toBeLessThan(5500);
    expect(extractPrompt(promptsMd, "Critic").length).toBeLessThan(2000);
  });
});

// BRIEF.md and DECISIONS.md were once written and then never read. Every file a
// project keeps has a prompt that reads it, at the step where it matters.
describe("every project file has a reader", () => {
  const build = extractPrompt(promptsMd, "Build");
  const critic = extractPrompt(promptsMd, "Critic");
  const line = (step: string) => build.split("\n").find((l) => l.startsWith(`- ${step}:`)) ?? "";

  test("writing a contract starts from the brief and the open decisions, and stops on a conflict", () => {
    expect(line("write-contract")).toContain("BRIEF.md");
    expect(line("write-contract")).toContain("DECISIONS.md");
    expect(line("write-contract")).toContain("Out of scope");
    expect(line("write-contract")).toContain("stop");
  });
  test("every later step rereads the contract and the feature's entry", () => {
    expect(build).toContain("read contracts/<id>.md and the feature's entry in features.json");
  });
  test("a session reads PROGRESS.md and records new decisions", () => {
    expect(build).toContain("read PROGRESS.md");
    expect(build).toContain("goes in DECISIONS.md");
  });
  test("the critic judges against the brief too", () => {
    expect(critic).toContain("BRIEF.md");
    expect(critic).toContain("Given constraint");
  });
  test("a goal run may stop on a conflict with the brief", () => {
    expect(extractPrompt(promptsMd, "Goal")).toContain("BRIEF.md");
  });
  test("the interview knows the brief must be finished before the lock", () => {
    const interview = promptsMd.slice(promptsMd.indexOf("## Interview"), promptsMd.indexOf("## Build"));
    expect(interview).toContain("harness/examples/BRIEF.md");
    expect(interview).toContain('"None."');
  });
});
