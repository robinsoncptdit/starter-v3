import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inTemplate, projectRoot, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

// Skips in a copy: a copy may add its own scripts or drop a harness file,
// and `bun run harness:diff` reports that instead.

function tracked(...paths: string[]): string[] {
  const r = Bun.spawnSync(["git", "ls-files", "--", ...paths], { cwd: projectRoot });
  return r.stdout.toString().split("\n").filter(Boolean);
}

describe.skipIf(!inTemplate)("harness manifest (template only)", () => {
  const files: string[] = JSON.parse(readFileSync(join(projectRoot, "harness/manifest.json"), "utf8")).files;

  test("lists every tracked file under scripts/ and harness/", () => {
    const missing = tracked("scripts", "harness").filter((p) => p !== "harness/VERSION" && !files.includes(p));
    expect(missing).toEqual([]);
  });

  test("every entry exists", () => {
    expect(files.filter((p) => !existsSync(join(projectRoot, p)))).toEqual([]);
  });

  test("git archive fills in the stamp", () => {
    expect(readFileSync(join(projectRoot, ".gitattributes"), "utf8")).toContain("harness/VERSION export-subst");
  });
});
