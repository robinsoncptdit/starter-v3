import { describe, expect, test } from "bun:test";
import { extractPrompt } from "../../scripts/prompts";
import { inTemplate, projectFile } from "./helpers/git-repo";

function section(md: string, heading: string): string {
  const start = md.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`README.md has no "${heading}" section`);
  const end = md.indexOf("\n## ", start + 1);
  return md.slice(start, end < 0 ? undefined : end);
}

describe.skipIf(!inTemplate)("README agrees with the harness (template only)", async () => {
  const readme = await projectFile("README.md");
  const pkg = JSON.parse(await projectFile("package.json")) as { scripts: Record<string, string> };

  test('"How done is enforced" names every script bun run check runs', () => {
    const done = section(readme, 'How "done" is enforced');
    const scripts = [...pkg.scripts.check!.matchAll(/bun (scripts\/[\w-]+\.ts)/g)].map((m) => m[1]!);
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.filter((s) => !done.includes(`\`${s}`))).toEqual([]);
  });

  test("Hand-offs says a build session may carry one feature through several steps, as the Build prompt does", async () => {
    const build = extractPrompt(await projectFile("PROMPTS.md"), "Build");
    expect(build).toContain("Carry on while it names this same feature and a Build step.");
    const handoffs = section(readme, "Hand-offs");
    expect(handoffs).not.toContain("Each step of a feature runs in a fresh session.");
    expect(handoffs).toContain("carries one feature through its Build steps");
    expect(handoffs).toContain("`/next`");
  });

  test("CLAUDE.md lists every command a session uses, and its caps match the size check", async () => {
    const claude = await projectFile("CLAUDE.md");
    for (const c of ["auto", "check", "next", "done", "modules", "owner", "harness:diff", "harness:test"]) {
      expect([c, claude.includes(`bun run ${c}`)]).toEqual([c, true]);
      expect([c, c in pkg.scripts]).toEqual([c, true]);
    }
  });

  test("the template-only rule stays out of exported copies", async () => {
    expect(await projectFile(".gitattributes")).toContain(".claude/rules/template-only.md export-ignore");
  });

  test("the README says who reads, changes and checks every project file", () => {
    const files = section(readme, "The files");
    for (const f of ["BRIEF.md", "features.json", "contracts/F-xxx.md", "PROGRESS.md", "DECISIONS.md", "CLAUDE.md", "PROMPTS.md"]) {
      const row = files.split("\n").find((l) => l.startsWith(`| \`${f}\` |`));
      expect([f, row?.split("|").length]).toEqual([f, 7]);
      expect([f, row?.split("|").slice(1, 6).every((c) => c.trim() !== "")]).toEqual([f, true]);
    }
  });
});
