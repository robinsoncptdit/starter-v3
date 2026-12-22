import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { compare, parseArgs, validate, type Feature, type FeatureList } from "../../scripts/check-features";

function feature(over: Partial<Feature> = {}): Feature {
  return {
    id: "F-001",
    title: "Walking skeleton",
    outcome: "It starts.",
    verify: ["Run it."],
    checks: [],
    risk: "standard",
    depends_on: [],
    passes: false,
    ...over,
  };
}

function list(features: Feature[], locked = true): FeatureList {
  return { locked, features };
}

const exists = (p: string) => p === "tests/f001.test.ts";

describe("validate", () => {
  test("accepts this repository's features.json", async () => {
    const root = join(import.meta.dir, "..", "..");
    const data = await Bun.file(join(root, "features.json")).json();
    expect(validate(data, (p) => existsSync(join(root, p))).errors).toEqual([]);
  });

  test("rejects a missing field, a bad id and an unknown field", () => {
    const { errors } = validate({ locked: true, features: [{ ...feature({ id: "1" }), extra: 1, title: undefined }] }, exists);
    expect(errors.some((e) => e.includes("id must look like"))).toBe(true);
    expect(errors.some((e) => e.includes("unknown field `extra`"))).toBe(true);
    expect(errors.some((e) => e.includes("title"))).toBe(true);
  });

  test("rejects duplicate ids", () => {
    expect(validate(list([feature(), feature()]), exists).errors).toContain("F-001 appears twice");
  });

  test("rejects unknown and self dependencies", () => {
    const { errors } = validate(list([feature({ depends_on: ["F-001"] }), feature({ id: "F-002", depends_on: ["F-009"] })]), exists);
    expect(errors).toContain("F-001 depends on itself");
    expect(errors).toContain("F-002 depends on unknown F-009");
  });

  test("check paths must be test files inside tests/", () => {
    for (const bad of ["/etc/hosts", "../x.test.ts", "tests/../package.json", "tests/./a.test.ts", "src/a.test.ts", "tests/a.ts", "tests\\a.test.ts"]) {
      const { errors } = validate(list([feature({ checks: [bad] })]), () => true);
      expect(errors.some((e) => e.includes("must be a tests/**/*.test.ts path"))).toBe(true);
    }
    expect(validate(list([feature({ checks: ["tests/sub/a.test.ts"] })]), () => true).errors).toEqual([]);
  });

  test("passes needs existing checks and passing dependencies", () => {
    const none = validate(list([feature({ passes: true })]), exists).errors;
    expect(none).toContain("F-001 passes but lists no checks");

    const missing = validate(list([feature({ passes: true, checks: ["tests/nope.test.ts"] })]), exists).errors;
    expect(missing).toContain("F-001 passes but its check tests/nope.test.ts does not exist");

    const dep = validate(
      list([feature(), feature({ id: "F-002", depends_on: ["F-001"], passes: true, checks: ["tests/f001.test.ts"] })]),
      exists,
    ).errors;
    expect(dep).toContain("F-002 passes but its dependency F-001 does not");
  });
});

describe("compare", () => {
  const base = list([feature(), feature({ id: "F-002", title: "Second" })]);

  test("an unlocked base allows any change", () => {
    expect(compare(list(base.features, false), list([feature({ title: "Renamed" })]))).toEqual([]);
  });

  test("flipping passes and adding its checks is allowed", () => {
    const now = list([feature({ passes: true, checks: ["tests/f001.test.ts"] }), base.features[1]!]);
    expect(compare(base, now)).toEqual([]);
  });

  test("passes may go back to false", () => {
    const passing = list([feature({ passes: true, checks: ["tests/f001.test.ts"] })]);
    const now = list([feature({ passes: false, checks: ["tests/f001.test.ts"] })]);
    expect(compare(passing, now)).toEqual([]);
  });

  test("refuses edits, removals, additions, unlocking and dropped checks", () => {
    const passing = list([feature({ passes: true, checks: ["tests/f001.test.ts"] }), base.features[1]!]);
    const now: FeatureList = {
      locked: false,
      features: [feature({ verify: ["Easier step."], passes: true }), feature({ id: "F-003" })],
    };
    const errors = compare(passing, now);
    expect(errors).toContain("the list was unlocked; only a person may unlock it (README.md)");
    expect(errors).toContain("F-001.verify changed");
    expect(errors).toContain("F-001 dropped check tests/f001.test.ts");
    expect(errors).toContain("F-002 was removed");
    expect(errors).toContain("F-003 was added");
  });

  test("refuses checks added to a feature that does not pass", () => {
    const now = list([feature({ checks: ["tests/f001.test.ts"] }), base.features[1]!]);
    expect(compare(base, now)).toContain("F-001 added checks without passing");
  });
});

describe("parseArgs", () => {
  test("reads the local and CI forms", () => {
    expect(parseArgs([])).toEqual({ staged: false });
    expect(parseArgs(["--staged"])).toEqual({ staged: true });
    expect(parseArgs(["--root", "pr", "--base-file", "trusted/features.json"])).toEqual({
      staged: false,
      root: "pr",
      baseFile: "trusted/features.json",
    });
  });

  test("refuses unknown, valueless and conflicting arguments", () => {
    expect(parseArgs(["--force"])).toBe("unknown argument --force");
    expect(parseArgs(["--root"])).toBe("--root needs a value");
    expect(parseArgs(["--base-file", "--staged"])).toBe("--base-file needs a value");
    expect(parseArgs(["--staged", "--base-file", "x"])).toBe("--staged and --base-file cannot be combined");
  });
});
