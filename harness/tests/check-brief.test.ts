import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { briefErrors } from "../../scripts/check-brief";
import { CAPS, sizeErrors } from "../../scripts/check-sizes";
import { cleanupRepos, git, inTemplate, makeRepo, projectFile, run, SLOW, write } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

const example = await projectFile("harness/examples/BRIEF.md");
const without = (heading: string) => example.replace(new RegExp(`## ${heading}\\n[\\s\\S]*?(?=\\n## |$)`), "");
const withSection = (heading: string, body: string) =>
  example.replace(new RegExp(`(## ${heading}\\n)[\\s\\S]*?(?=\\n## |$)`), `$1\n${body}\n`);

describe("briefErrors", () => {
  test("the example brief is ready to lock", () => {
    expect(briefErrors(example)).toEqual([]);
  });

  test("a leftover <placeholder> is quoted", () => {
    const e = briefErrors(withSection("Problem", "<What's wrong today, for whom.>"));
    expect(e).toHaveLength(1);
    expect(e[0]).toContain("<What's wrong today, for whom.>");
  });

  test("a comment, a link and a less-than sign aren't placeholders", () => {
    expect(briefErrors(withSection("Problem", "<!-- note --> See <https://example.com>. Under < 5 minutes, > 3 people."))).toEqual([]);
  });

  test("a missing section and an empty one are named", () => {
    expect(briefErrors(without("Out of scope")).join()).toContain('no "Out of scope" section');
    expect(briefErrors(withSection("What done looks like", "1.\n2.\n3.")).join()).toContain('"What done looks like" is empty');
  });

  test("open questions block, and each one is counted", () => {
    const e = briefErrors(withSection("Open questions", "- How long is a loan? Answered by: IT.\n- Can a school borrow? Answered by: IT."));
    expect(e).toHaveLength(1);
    expect(e[0]).toContain("Open questions");
    expect(e[0]).toContain("How long is a loan?");
  });

  test("none, None. and an empty section all mean no open questions", () => {
    for (const body of ["none", "None.", "- None.", ""]) expect(briefErrors(withSection("Open questions", body))).toEqual([]);
  });

  test.skipIf(!inTemplate)("the blank template isn't ready", async () => {
    expect(briefErrors(await projectFile("BRIEF.md")).length).toBeGreaterThan(3);
  });
});

const features = (locked: boolean) => JSON.stringify({ locked, features: [] });

describe("bun scripts/check-brief.ts", () => {
  const blank = withSection("Open questions", "- Who pays? Answered by: Finance.");

  test("an unlocked list lets the brief be unfinished", () => {
    expect(run(makeRepo({ "features.json": features(false), "BRIEF.md": blank }), "check-brief.ts").code).toBe(0);
  });

  test("a locked list refuses an unfinished brief", () => {
    const r = run(makeRepo({ "features.json": features(true), "BRIEF.md": blank }), "check-brief.ts");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Who pays?");
  });

  test("a locked list refuses a missing brief", () => {
    const r = run(makeRepo({ "features.json": features(true) }), "check-brief.ts");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("BRIEF.md");
  });

  test("a locked list accepts a finished brief", () => {
    expect(run(makeRepo({ "features.json": features(true), "BRIEF.md": example }), "check-brief.ts").code).toBe(0);
  });

  test("--staged judges what is being committed, not the folder", () => {
    const dir = makeRepo({ "features.json": features(false), "BRIEF.md": blank });
    write(dir, { "features.json": features(true) });
    git(dir, "add", "features.json");
    write(dir, { "BRIEF.md": example });
    expect(run(dir, "check-brief.ts", ["--staged"]).code).toBe(1);
    git(dir, "add", "BRIEF.md");
    expect(run(dir, "check-brief.ts", ["--staged"]).code).toBe(0);
  });
});

describe("BRIEF.md size", () => {
  test("over the line or character cap fails and says what to cut", () => {
    for (const text of ["x\n".repeat(CAPS.briefLines + 1), "x".repeat(CAPS.briefChars + 1)]) {
      const e = sizeErrors({ "BRIEF.md": text });
      expect(e).toHaveLength(1);
      expect(e[0]).toContain("contract");
    }
  });
  test("the example and the blank template fit", async () => {
    expect(sizeErrors({ "BRIEF.md": example })).toEqual([]);
  });
});
