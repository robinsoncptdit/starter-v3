import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { CAPS, sizeErrors } from "../../scripts/check-sizes";
import { cleanupRepos, inTemplate, makeRepo, projectFile, run, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

const lines = (n: number, text = "x") => Array.from({ length: n }, () => text).join("\n") + "\n";
const decisions = (rows: number) =>
  "# Decisions\n\n| ID | Date | Decision | Why | Who decided |\n|---|---|---|---|---|\n" +
  Array.from({ length: rows }, (_, i) => `| D-${i + 1} | 2026-12-09 | d | w | Chuck |`).join("\n") +
  "\n";

describe("sizeErrors", () => {
  test("files at their caps pass", () => {
    expect(
      sizeErrors({
        "PROGRESS.md": lines(CAPS.progressLines),
        "DECISIONS.md": decisions(CAPS.decisionRows),
        "CLAUDE.md": lines(CAPS.claudeLines),
      }),
    ).toEqual([]);
  });

  test("PROGRESS.md over the line cap fails and says where the overflow goes", () => {
    const e = sizeErrors({ "PROGRESS.md": lines(CAPS.progressLines + 1) });
    expect(e).toHaveLength(1);
    expect(e[0]).toContain(`PROGRESS.md has ${CAPS.progressLines + 1} lines; the cap is ${CAPS.progressLines}`);
    expect(e[0]).toContain("contract");
    expect(e[0]).toContain("git log");
  });

  test("PROGRESS.md over the character cap fails even in few lines", () => {
    const e = sizeErrors({ "PROGRESS.md": "x".repeat(CAPS.progressChars + 1) + "\n" });
    expect(e).toHaveLength(1);
    expect(e[0]).toContain(`the cap is ${CAPS.progressChars}`);
  });

  test("DECISIONS.md over the row cap fails and says where settled rows go", () => {
    const e = sizeErrors({ "DECISIONS.md": decisions(CAPS.decisionRows + 1) });
    expect(e).toHaveLength(1);
    expect(e[0]).toContain(`DECISIONS.md has ${CAPS.decisionRows + 1} rows; the cap is ${CAPS.decisionRows}`);
    expect(e[0]).toContain("BRIEF.md");
  });

  test("CLAUDE.md over the line cap fails", () => {
    const e = sizeErrors({ "CLAUDE.md": lines(CAPS.claudeLines + 1) });
    expect(e).toHaveLength(1);
    expect(e[0]).toContain(`CLAUDE.md has ${CAPS.claudeLines + 1} lines; the cap is ${CAPS.claudeLines}`);
  });

  test("a missing file is not an error", () => {
    expect(sizeErrors({})).toEqual([]);
  });

  // Reads this repo's own PROGRESS.md, so it runs only in the template: a copy fills the file in.
  test.skipIf(!inTemplate)("the shipped templates fit with room to fill them in", async () => {
    const progress = await projectFile("PROGRESS.md");
    expect(progress.split("\n").length).toBeLessThan(CAPS.progressLines);
    expect(progress.length).toBeLessThan(CAPS.progressChars / 2);
  });
});

describe("bun scripts/check-sizes.ts", () => {
  test("exits 1 on an over-cap file and names it", () => {
    const dir = makeRepo({ "PROGRESS.md": lines(CAPS.progressLines + 5) });
    const r = run(dir, "check-sizes.ts");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("PROGRESS.md has");
  });

  test("exits 0 when every file fits", () => {
    const dir = makeRepo({ "PROGRESS.md": lines(3), "DECISIONS.md": decisions(2) });
    const r = run(dir, "check-sizes.ts");
    expect(r.code).toBe(0);
  });
});
