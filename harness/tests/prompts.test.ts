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
  test("Critic prompt ends with the next step", () => {
    expect(extractPrompt(promptsMd, "Critic")).toContain("End your reply with the output of `bun run next --brief`.");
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
  test("Build prompt never prints a whole prompt back; /next loads it", () => {
    const build = extractPrompt(promptsMd, "Build");
    expect(build).toContain("run `bun run next --brief`");
    expect(build).toContain("End your reply with the output of `bun run next --brief`.");
    expect(build).not.toContain("full output");
  });
});

describe("goal prompt", () => {
  // Claude Code collapses a paste over 800 characters or three lines into a
  // placeholder, and a command only counts at the start of a message.
  test("names the feature and step, has a turn limit, and pastes as one short line", () => {
    const g = fillGoal(extractPrompt(promptsMd, "Goal"), "F-003", "build");
    expect(g).toStartWith("/goal ");
    expect(g).toContain("`bun run done F-003`");
    expect(g).toContain("build");
    expect(g).toMatch(/stop after \d+ turns/i);
    expect(g).not.toMatch(/<(id|step)>/);
    expect(g.trimEnd().split("\n")).toHaveLength(1);
    expect(g.length).toBeLessThan(760);
  });
  test("leaves the critic to a session that didn't write the feature", () => {
    expect(extractPrompt(promptsMd, "Goal")).toContain("Don't start the next step");
    expect(extractPrompt(promptsMd, "Build")).toContain("Never run the critic as an agent of this session");
  });
});

describe("prompts stay small", () => {
  test("Build and Critic each fit well under a screenful of tokens", () => {
    expect(extractPrompt(promptsMd, "Build").length).toBeLessThan(7000);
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

describe("review commands", () => {
  const build = extractPrompt(promptsMd, "Build");
  const step = (name: string) => build.split("\n").find((l) => l.startsWith(`- ${name}:`)) ?? "";

  test("the code review runs as the skill, on the commits the router names, and can't be recorded without a report", () => {
    expect(step("code-review")).toContain("`code-review` skill with `high <commits>`");
    expect(step("code-review")).toContain("Never write the line without a report");
  });
  test("every fix after a review clears the Code review line, so the fix gets reviewed", () => {
    for (const s of ["fix-code", "fix-diff", "fix-owner"]) expect([s, step(s).includes("Code review")]).toEqual([s, true]);
  });
  test("/simplify runs only after a fan-out, before the review, and never on tests", () => {
    const fanOut = build.slice(build.indexOf("Fan out:"), build.indexOf("Stuck:"));
    expect(fanOut).toContain("`simplify` skill");
    expect(build.replace(fanOut, "")).not.toContain("simplify");
    expect(fanOut).toContain("Put back anything it changed in tests");
  });
  test("a goal run may stop when the review can't run", () => {
    expect(extractPrompt(promptsMd, "Goal")).toContain("code review that won't run");
  });
});

describe("agents run in the background", () => {
  test("the Build prompt says to end the turn and wait, not to poll", () => {
    expect(extractPrompt(promptsMd, "Build")).toContain("Agents run in the background");
  });
});

// Claude sees a long paste marked as text from somewhere else. A skill the
// user types isn't, so /next is how a session starts.
describe("/next", async () => {
  const skill = await projectFile(".claude/skills/next/SKILL.md");
  test("only the user can start it, and it loads the prompt from the router", () => {
    expect(skill).toMatch(/^disable-model-invocation: true$/m);
    expect(skill).toMatch(/^!`bun run --silent next --session`$/m);
  });
  test("the command it runs is pre-approved, or the skill would abort", () => {
    expect(skill).toMatch(/^allowed-tools: Bash\(bun run --silent next --session\)$/m);
  });
});

test("the interview ends by handing back, so the build starts in a fresh session", () => {
  const interview = extractPrompt(promptsMd, "Interview");
  expect(interview).toContain("/exit");
  expect(interview).toContain("Don't start building");
});
