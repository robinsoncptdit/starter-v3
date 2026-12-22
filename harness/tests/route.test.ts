import { describe, expect, test } from "bun:test";
import type { Feature } from "../../scripts/check-features";
import { route, type ContractSnapshot } from "../../scripts/route";
import { contractText, feature, snap } from "./helpers/contracts";

const NO_OWNER = { "Owner run": "n/a" } as const;
const OWNER_STEP = "Owner only (Claude never runs this): read the real thing.";

function one(f: Feature, c?: ContractSnapshot) {
  return route([f], new Map(c ? [[f.id, c]] : []));
}

describe("route", () => {
  test("no contract → write-contract", () => {
    expect(one(feature("F-001"))).toEqual({ waiting: [], next: { kind: "build", id: "F-001", step: "write-contract" } });
  });

  test("dirty contract refuses", () => {
    const d = one(feature("F-001"), snap([contractText(NO_OWNER)], { dirty: true }));
    expect(d).toEqual({ refuse: "F-001: contracts/F-001.md has uncommitted changes; commit or discard them first" });
  });

  test("unreadable line refuses with the line name", () => {
    const d = one(feature("F-001"), snap([contractText({ ...NO_OWNER, Built: "soon" })]));
    expect("refuse" in d && d.refuse).toContain("F-001: Built line can't be read");
  });

  test("misfit line refuses", () => {
    const d = one(feature("F-001", { risk: "standard" }), snap([contractText(NO_OWNER)]));
    expect("refuse" in d && d.refuse).toContain("F-001: Contract review must be n/a");
  });

  test("high, contract review empty → critic before since parentOfFirst", () => {
    expect(one(feature("F-001"), snap([contractText(NO_OWNER)]))).toEqual({
      waiting: [],
      next: { kind: "critic", id: "F-001", stage: "before", since: "p0" },
    });
  });

  test("contract in root commit refuses", () => {
    const d = one(feature("F-001"), snap([contractText(NO_OWNER)], { parentOfFirst: undefined }));
    expect(d).toEqual({
      refuse: "F-001: the contract was added in the repo's first commit; there is no earlier commit to diff from",
    });
  });

  test("contract findings → revise-contract", () => {
    const c = snap([contractText({ ...NO_OWNER, "Contract review": "2026-12-09, fails.\n  1. x" })]);
    expect(one(feature("F-001"), c)).toEqual({ waiting: [], next: { kind: "build", id: "F-001", step: "revise-contract" } });
  });

  test("built empty → build", () => {
    const c = snap([contractText({ ...NO_OWNER, "Contract review": "2026-12-09, none" })]);
    expect(one(feature("F-001"), c)).toEqual({ waiting: [], next: { kind: "build", id: "F-001", step: "build" } });
  });

  test("standard risk, built empty → build", () => {
    const c = snap([contractText({ ...NO_OWNER, "Contract review": "n/a", "Diff review": "n/a" })]);
    expect(one(feature("F-001", { risk: "standard" }), c)).toEqual({
      waiting: [],
      next: { kind: "build", id: "F-001", step: "build" },
    });
  });

  test('high, diff review empty → critic after since first "none" commit', () => {
    const c = snap([
      contractText(NO_OWNER),
      contractText({ ...NO_OWNER, "Contract review": "2026-12-09, none" }),
      contractText({ ...NO_OWNER, "Contract review": "2026-12-09, none", Built: "2026-12-10" }),
    ]);
    expect(one(feature("F-001"), c)).toEqual({
      waiting: [],
      next: { kind: "critic", id: "F-001", stage: "after", since: "c1" },
    });
  });

  test("diff findings → fix-diff", () => {
    const c = snap([
      contractText({ ...NO_OWNER, "Contract review": "2026-12-09, none", Built: "2026-12-10", "Diff review": "2026-12-11, fails." }),
    ]);
    expect(one(feature("F-001"), c)).toEqual({ waiting: [], next: { kind: "build", id: "F-001", step: "fix-diff" } });
  });

  const reviewed = { "Contract review": "2026-12-09, none", Built: "2026-12-10", "Diff review": "2026-12-11, none" };

  test("owner steps waiting → listed, and the next feature is decided", () => {
    const f1 = feature("F-001", { verify: ["Run it.", OWNER_STEP] });
    const d = route([f1, feature("F-002")], new Map([["F-001", snap([contractText(reviewed)])]]));
    expect(d).toEqual({
      waiting: [{ id: "F-001", steps: [OWNER_STEP] }],
      next: { kind: "build", id: "F-002", step: "write-contract" },
    });
  });

  test("owner run failed → fix-owner", () => {
    const f1 = feature("F-001", { verify: [OWNER_STEP] });
    const c = snap([contractText({ ...reviewed, "Owner run": "2026-12-12, failed, count off" })]);
    expect(one(f1, c)).toEqual({ waiting: [], next: { kind: "build", id: "F-001", step: "fix-owner" } });
  });

  test("everything filled → finish", () => {
    const f1 = feature("F-001", { verify: [OWNER_STEP] });
    const c = snap([contractText({ ...reviewed, "Owner run": "2026-12-12, passed, ok" })]);
    expect(one(f1, c)).toEqual({ waiting: [], next: { kind: "build", id: "F-001", step: "finish" } });
  });

  test("dependency not passing is skipped", () => {
    const d = route(
      [feature("F-002", { depends_on: ["F-003"] }), feature("F-003")],
      new Map(),
    );
    expect(d).toEqual({ waiting: [], next: { kind: "build", id: "F-003", step: "write-contract" } });
  });

  test("features are taken in id order", () => {
    const d = route([feature("F-010"), feature("F-002")], new Map());
    expect(d).toEqual({ waiting: [], next: { kind: "build", id: "F-002", step: "write-contract" } });
  });

  test("all pass → done", () => {
    expect(route([feature("F-001", { passes: true })], new Map())).toEqual({ waiting: [], done: true });
  });

  test("only owner work left → waiting with no next", () => {
    const f1 = feature("F-001", { verify: [OWNER_STEP] });
    expect(one(f1, snap([contractText(reviewed)]))).toEqual({ waiting: [{ id: "F-001", steps: [OWNER_STEP] }] });
  });

  test("nothing ready → empty waiting, no next", () => {
    const d = route([feature("F-001", { depends_on: ["F-002"] }), feature("F-002", { depends_on: ["F-001"] })], new Map());
    expect(d).toEqual({ waiting: [] });
  });
});

import { consistency } from "../../scripts/route";

describe("consistency", () => {
  const none = "2026-12-09, none";
  const fails = "2026-12-09, fails.\n  1. x";
  const check = (f: Feature, c?: ContractSnapshot) => consistency([f], new Map(c ? [[f.id, c]] : []));

  test("rule 1 flags a placeholder in a committed contract", () => {
    const c = snap([contractText({ ...NO_OWNER, "Contract review": "<risk high only: none>" })]);
    expect(check(feature("F-001"), c)).toEqual([
      "F-001: Contract review line can't be read: <risk high only: none>",
    ]);
  });

  test("rule 1 flags a misfit line", () => {
    expect(check(feature("F-001", { risk: "standard" }), snap([contractText({ ...NO_OWNER, "Diff review": "n/a" })]))).toEqual([
      "F-001: Contract review must be n/a on a standard-risk feature",
    ]);
  });

  test("rule 1 ignores an uncommitted contract", () => {
    const c: ContractSnapshot = { exists: true, dirty: true, text: "garbage", history: () => [] };
    expect(check(feature("F-001"), c)).toEqual([]);
  });

  test("rule 1 reads the committed version, not the working tree", () => {
    const c = snap([contractText(NO_OWNER)], { dirty: true, text: "garbage" });
    expect(check(feature("F-001"), c)).toEqual([]);
  });

  test("rule 1 skips a passing feature with the old section", () => {
    const old = "# c\n\n## Critic review (risk: high only)\n\n- Contract review: 2026-12-09, none\n- Diff review: 2026-12-10, none\n";
    expect(check(feature("F-001", { passes: true, checks: ["tests/a.test.ts"] }), snap([old]))).toEqual([]);
  });

  test("rule 1 flags the old section on a feature that doesn't pass", () => {
    const old = "# c\n\n## Critic review (risk: high only)\n\n- Contract review:\n- Diff review:\n";
    expect(check(feature("F-001"), snap([old]))[0]).toContain("old Critic review section");
  });

  test("rule 2 flags a body change after findings", () => {
    const c = snap([
      contractText({ ...NO_OWNER, "Contract review": fails }),
      contractText({ ...NO_OWNER, "Contract review": fails }, "It works, revised."),
    ]);
    expect(check(feature("F-001"), c)).toEqual([
      "F-001: the contract changed after the Contract review findings were written, but the line still holds them; clear it",
    ]);
  });

  test("rule 2 passes when the revision cleared the line", () => {
    const c = snap([
      contractText({ ...NO_OWNER, "Contract review": fails }),
      contractText(NO_OWNER, "It works, revised."),
    ]);
    expect(check(feature("F-001"), c)).toEqual([]);
  });

  test("rule 2 passes when findings are newest and the body is unchanged", () => {
    const c = snap([contractText(NO_OWNER), contractText({ ...NO_OWNER, "Contract review": fails })]);
    expect(check(feature("F-001"), c)).toEqual([]);
  });

  test("rule 2 covers a failed owner run", () => {
    const f = feature("F-001", { verify: [OWNER_STEP] });
    const failed = { "Contract review": none, Built: "2026-12-10", "Diff review": none, "Owner run": "2026-12-12, failed, off" };
    const c = snap([contractText(failed), contractText(failed, "Changed.")]);
    expect(check(f, c)).toEqual([
      "F-001: the contract changed after the Owner run findings were written, but the line still holds them; clear it",
    ]);
  });

  const passing = { passes: true, checks: ["tests/a.test.ts"] };
  const done = { "Contract review": none, Built: "2026-12-10", "Diff review": none };

  test("rule 3: passes with no contract", () => {
    expect(check(feature("F-001", passing))).toEqual(["F-001: passes but has no contract"]);
  });

  test("rule 4: passes with diff review not none", () => {
    const c = snap([contractText({ ...done, ...NO_OWNER, "Diff review": "" })]);
    expect(check(feature("F-001", passing), c)).toEqual(['F-001: passes but its diff review isn\'t "none"']);
    expect(check(feature("F-001", passing), snap([contractText({ ...done, ...NO_OWNER })]))).toEqual([]);
  });

  test("rule 5: passes without a passed owner run", () => {
    const f = feature("F-001", { ...passing, verify: [OWNER_STEP] });
    expect(check(f, snap([contractText(done)]))).toEqual(["F-001: passes but Chuck's owner run isn't recorded as passed"]);
    expect(check(f, snap([contractText({ ...done, "Owner run": "2026-12-12, passed, ok" })]))).toEqual([]);
  });

  test("a fresh list with no contracts is clean", () => {
    expect(consistency([feature("F-001", { risk: "standard" })], new Map())).toEqual([]);
  });
});

describe("refusals keep the owner reminder", () => {
  test("a refusal on a later feature still lists who is waiting", () => {
    const f1 = feature("F-001", { verify: [OWNER_STEP] });
    const reviewed = { "Contract review": "2026-12-09, none", Built: "2026-12-10", "Diff review": "2026-12-11, none" };
    const d = route(
      [f1, feature("F-002")],
      new Map([
        ["F-001", snap([contractText(reviewed)])],
        ["F-002", snap([contractText(NO_OWNER)], { dirty: true })],
      ]),
    );
    expect(d).toEqual({
      refuse: "F-002: contracts/F-002.md has uncommitted changes; commit or discard them first",
      waiting: [{ id: "F-001", steps: [OWNER_STEP] }],
    });
  });
});
