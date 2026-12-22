import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { MAX_MODULES, readModules } from "../../scripts/modules";
import { contractText } from "./helpers/contracts";
import { cleanupRepos, commit, makeRepo, projectFile, run, runNext, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

const FENCE = "```";
const types = `${FENCE}ts\nexport interface A { a(x: string): number }\n${FENCE}`;
const row = (name: string, owns = `\`src/${name}.ts\``, tests = `\`tests/${name}.test.ts\``) => `| ${name} | ${owns} | ${tests} |`;
const section = (rows: string[], over: { shared?: string; types?: string } = {}) =>
  `## Modules\n\n${over.shared ?? "Shared types: `src/types.ts`"}\n\n| Module | Owns | Tests |\n|---|---|---|\n${rows.join("\n")}\n\n${over.types ?? types}\n\n`;
const contract = (modules: string) => `# F-001\n\n## Outcome\n\nx\n\n${modules}## Proof\n\n- x\n`;

function errors(modules: string): string {
  const r = readModules(contract(modules));
  if (r.kind !== "invalid") throw new Error(`expected invalid, got ${r.kind}`);
  return r.errors.join("\n");
}

describe("readModules", () => {
  test("two modules with their own files, tests and shared types can fan out", () => {
    const r = readModules(contract(section([row("parse"), row("match", "`src/match.ts`, `src/match/`")])));
    expect(r).toEqual({
      kind: "modules",
      shared: "src/types.ts",
      modules: [
        { name: "parse", owns: ["src/parse.ts"], tests: ["tests/parse.test.ts"] },
        { name: "match", owns: ["src/match.ts", "src/match/"], tests: ["tests/match.test.ts"] },
      ],
    });
  });

  test("no section, n/a and a commented-out example all mean build alone", () => {
    expect(readModules(contract("")).kind).toBe("alone");
    expect(readModules(contract("## Modules\n\nn/a\n\n")).kind).toBe("alone");
    expect(readModules(contract(`## Modules\n\n<!-- ${section([row("a"), row("b")])} -->\n\n`)).kind).toBe("alone");
  });

  test("one module is not a split, and too many means the feature is too big", () => {
    expect(errors(section([row("a")]))).toContain("at least two");
    const many = Array.from({ length: MAX_MODULES + 1 }, (_, i) => row(`m${i}`));
    expect(errors(section(many))).toContain("split the feature");
  });

  test("two modules can't own the same file, or a file inside the other's folder", () => {
    expect(errors(section([row("a", "`src/x.ts`"), row("b", "`src/x.ts`")]))).toContain("a and b both own src/x.ts");
    expect(errors(section([row("a", "`src/x/`"), row("b", "`src/x/y.ts`")]))).toContain("a and b both own src/x/y.ts");
  });

  test("two modules can't share a test file or a name", () => {
    const t = "`tests/same.test.ts`";
    expect(errors(section([row("a", undefined, t), row("b", undefined, t)]))).toContain("tests/same.test.ts");
    expect(errors(section([row("a"), row("a", "`src/z.ts`", "`tests/z.test.ts`")]))).toContain("a appears twice");
  });

  test("a module can't own tests, contracts, the harness or the shared types", () => {
    for (const p of ["tests/a.ts", "contracts/F-001.md", "harness/x.ts", "features.json", "src/types.ts", "../x.ts", "/x.ts"]) {
      expect(errors(section([row("a", `\`${p}\``), row("b")]))).toContain(p);
    }
  });

  test("tests must be files bun test runs", () => {
    expect(errors(section([row("a", undefined, "`tests/a.ts`"), row("b")]))).toContain("tests/a.ts");
  });

  test("a missing shared types line, type block or cell is named", () => {
    expect(errors(section([row("a"), row("b")], { shared: "" }))).toContain("Shared types");
    expect(errors(section([row("a"), row("b")], { types: "" }))).toContain("code block");
    expect(errors(section([row("a", ""), row("b")]))).toContain("a owns no file");
  });
});

const features = JSON.stringify({
  locked: false,
  features: [{ id: "F-001", title: "x", outcome: "It works.", verify: ["x"], checks: [], risk: "standard", depends_on: [], passes: false }],
});
const na = { "Contract review": "n/a", "Diff review": "n/a", "Owner run": "n/a" } as const;
const withModules = (modules: string) => contractText(na).replace("## Hand-off", `${modules}## Hand-off`);

describe("bun run modules", () => {
  test("lists what each agent gets", () => {
    const dir = makeRepo({ "features.json": features, "contracts/F-001.md": withModules(section([row("a"), row("b")])) });
    const r = run(dir, "modules.ts", ["F-001"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("fan out: F-001, 2 modules.");
    expect(r.stdout).toContain("tests/a.test.ts");
  });

  test("says to build alone when the contract has no modules", () => {
    const dir = makeRepo({ "features.json": features, "contracts/F-001.md": contractText(na) });
    expect(run(dir, "modules.ts", ["F-001"])).toMatchObject({ code: 0, stdout: "build alone: F-001 has no Modules table.\n" });
  });

  test("a bad table fails here and in the hand-off check", () => {
    const dir = makeRepo({ "features.json": features, "PROMPTS.md": "" });
    commit(dir, { "contracts/F-001.md": withModules(section([row("a", "`src/x.ts`"), row("b", "`src/x.ts`")])) });
    expect(run(dir, "modules.ts", ["F-001"]).code).toBe(1);
    const check = runNext(dir, "--check");
    expect(check.code).toBe(1);
    expect(check.stderr).toContain("F-001: Modules: a and b both own src/x.ts");
  });
});

test("the contract template starts as build alone", async () => {
  expect(readModules(await projectFile("contracts/_TEMPLATE.md")).kind).toBe("alone");
});
