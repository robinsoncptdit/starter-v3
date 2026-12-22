import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bodyWithoutHandoff, fitErrors, parseHandoff, setLine, type Handoff, type LineName } from "../../scripts/handoff";

const root = join(import.meta.dir, "..", "..");
const template = await Bun.file(join(root, "contracts", "_TEMPLATE.md")).text();

function contract(lines: Partial<Record<LineName, string>> = {}, before = "# F-001 x: contract\n\n## Outcome\n\nIt works.\n\n"): string {
  const v = (n: LineName) => (lines[n] === undefined ? "" : ` ${lines[n]}`);
  return (
    before +
    "## Hand-off\n\n" +
    `- Contract review:${v("Contract review")}\n` +
    `- Built:${v("Built")}\n` +
    `- Code review:${v("Code review")}\n` +
    `- Diff review:${v("Diff review")}\n` +
    `- Owner run:${v("Owner run")}\n`
  );
}

function ok(md: string): Handoff {
  const r = parseHandoff(md);
  if ("error" in r) throw new Error(r.error);
  return r.handoff;
}

function err(md: string): string {
  const r = parseHandoff(md);
  if (!("error" in r)) throw new Error("expected an error");
  return r.error;
}

describe("parseHandoff", () => {
  test("parses the shipped template as five empty lines", () => {
    const h = ok(template);
    for (const n of ["Contract review", "Built", "Code review", "Diff review", "Owner run"] as const) {
      expect(h[n]).toEqual({ kind: "empty" });
    }
  });

  test("classifies each state", () => {
    const cases: [LineName, string, string][] = [
      ["Contract review", "", "empty"],
      ["Contract review", "n/a", "na"],
      ["Diff review", "N/A", "na"],
      ["Contract review", "2026-12-09, none", "none"],
      ["Diff review", "2026-12-09, none.", "none"],
      ["Contract review", "2026-12-09, fails.\n  1. x", "findings"],
      ["Built", "2026-12-09", "built"],
      ["Code review", "2026-12-09, none", "none"],
      ["Code review", "2026-12-09, fails.\n  1. x", "findings"],
      ["Owner run", "2026-12-09, passed, 412 people", "passed"],
      ["Owner run", "2026-12-09, failed, count off", "failed"],
      ["Owner run", "n/a", "na"],
    ];
    for (const [line, value, kind] of cases) {
      expect([line, value, ok(contract({ [line]: value }))[line].kind]).toEqual([line, value, kind]);
    }
  });

  test("findings keep their date and text", () => {
    const h = ok(contract({ "Contract review": "2026-12-09, fails.\n  1. x" }));
    expect(h["Contract review"]).toEqual({ kind: "findings", date: "2026-12-09", text: "2026-12-09, fails.\n  1. x" });
  });

  test("owner notes are kept", () => {
    const h = ok(contract({ "Owner run": "2026-12-09, passed, 412 people, matches" }));
    expect(h["Owner run"]).toEqual({ kind: "passed", date: "2026-12-09", note: "412 people, matches" });
  });

  test("a placeholder is unreadable, never a pass", () => {
    expect(err(contract({ "Contract review": '<risk high only: date, "none" or findings>' }))).toContain(
      "Contract review line can't be read",
    );
  });

  test("states a line doesn't allow are unreadable", () => {
    expect(err(contract({ Built: "2026-12-09, none" }))).toContain("Built line can't be read");
    expect(err(contract({ "Code review": "n/a" }))).toContain("Code review line can't be read");
    expect(err(contract({ "Owner run": "2026-12-09, fails." }))).toContain("Owner run line can't be read");
    expect(err(contract({ "Diff review": "2026-12-09, passed, x" }))).toContain("Diff review line can't be read");
  });

  test("CRLF parses like LF", () => {
    const lf = contract({ "Contract review": "2026-12-09, none", Built: "2026-12-10" });
    expect(ok(lf.replaceAll("\n", "\r\n"))).toEqual(ok(lf));
  });

  test("missing or repeated line names the line", () => {
    const md = contract();
    expect(err(md.replace("- Built:\n", ""))).toContain("Built");
    expect(err(md.replace("- Diff review:\n", "- Diff review:\n- Diff review:\n"))).toContain("Diff review");
  });

  test("old Critic review section asks for conversion", () => {
    const md = "# F-001\n\n## Critic review (risk: high only)\n\n- Contract review: 2026-12-09, none\n- Diff review:\n";
    expect(err(md)).toContain("old Critic review section");
  });

  test("a contract with no Hand-off section is an error", () => {
    expect(err("# F-001\n\n## Outcome\n\nx\n")).toContain("Hand-off");
  });

  test("the section ends at the next heading", () => {
    const h = ok(contract({ "Owner run": "n/a" }) + "\n## Notes\n\n- Built: 2026-01-01\n");
    expect(h["Owner run"]).toEqual({ kind: "na" });
  });
});

describe("fitErrors", () => {
  const fit = ok(contract({ "Contract review": "2026-12-09, none", "Diff review": "", "Owner run": "n/a" }));
  test("a fitting handoff has none", () => {
    expect(fitErrors(fit, "high", false)).toEqual([]);
  });
  test("standard risk needs n/a on both reviews", () => {
    expect(fitErrors(ok(contract({ "Contract review": "n/a", "Owner run": "n/a" })), "standard", false)).toHaveLength(1);
  });
  test("high risk can't have n/a reviews", () => {
    expect(fitErrors(ok(contract({ "Contract review": "n/a", "Owner run": "n/a" })), "high", false)).toHaveLength(1);
  });
  test("owner steps need an Owner run line that isn't n/a", () => {
    expect(fitErrors(fit, "high", true)).toHaveLength(1);
  });
  test("no owner steps need Owner run n/a", () => {
    expect(fitErrors(ok(contract({ "Contract review": "", "Owner run": "" })), "high", false)).toHaveLength(1);
  });
});

describe("setLine", () => {
  test("a mixed-ending file keeps each other line's ending", () => {
    const lf = contract();
    // CRLF in the body above Hand-off, LF in the section itself.
    const at = lf.indexOf("## Hand-off");
    const mixed = lf.slice(0, at).replaceAll("\n", "\r\n") + lf.slice(at);
    const out = setLine(mixed, "Owner run", "2026-12-09, passed, fine");
    expect(out).toBe(mixed.replace("- Owner run:\n", "- Owner run: 2026-12-09, passed, fine\n"));
    const crlfLast = lf.slice(0, at) + lf.slice(at).replaceAll("\n", "\r\n");
    expect(setLine(crlfLast, "Built", "2026-12-10")).toBe(crlfLast.replace("- Built:\r\n", "- Built: 2026-12-10\r\n"));
  });
  test("round trip on the template keeps everything else", () => {
    const out = setLine(template, "Owner run", "2026-12-09, passed, fine");
    expect(ok(out)["Owner run"]).toEqual({ kind: "passed", date: "2026-12-09", note: "fine" });
    expect(out.replace("- Owner run: 2026-12-09, passed, fine", "- Owner run:")).toBe(template);
  });
  test("replaces a multi-line value", () => {
    const md = contract({ "Contract review": "2026-12-09, fails.\n  1. x\n  2. y" });
    const out = setLine(md, "Contract review", "");
    expect(ok(out)["Contract review"]).toEqual({ kind: "empty" });
    expect(out).toBe(contract());
  });
});

describe("bodyWithoutHandoff", () => {
  test("ignores edits inside Hand-off and sees edits outside it", () => {
    const a = contract();
    expect(bodyWithoutHandoff(contract({ Built: "2026-12-09" }))).toBe(bodyWithoutHandoff(a));
    expect(bodyWithoutHandoff(a.replace("It works.", "It works better."))).not.toBe(bodyWithoutHandoff(a));
  });
});

describe("review verdicts are exact", () => {
  test('"None" in any case is a pass', () => {
    expect(ok(contract({ "Contract review": "2026-12-09, None" }))["Contract review"].kind).toBe("none");
  });
  test("a none with extra words is unreadable, not findings", () => {
    expect(err(contract({ "Diff review": "2026-12-09, none. Looks good." }))).toContain("Diff review line can't be read");
  });
  test("findings must say fails", () => {
    expect(err(contract({ "Contract review": "2026-12-09, a few problems" }))).toContain("Contract review line can't be read");
    expect(ok(contract({ "Contract review": "2026-12-09, Fails.\n  1. x" }))["Contract review"].kind).toBe("findings");
  });
});

import { outcomeError } from "../../scripts/handoff";

describe("outcomeError", () => {
  const c = (outcome: string) => `# F-001\n\n## Outcome\n\n${outcome}\n\n## Approach\n\nx\n`;

  test("the same words pass, however the lines wrap", () => {
    expect(outcomeError(c("IT staff can see\n  every device."), "IT staff can see every device.")).toBeUndefined();
  });
  test("different words fail and show both", () => {
    const e = outcomeError(c("IT staff can see most devices."), "IT staff can see every device.");
    expect(e).toContain("most devices");
    expect(e).toContain("every device");
  });
  test("a missing section and the blank placeholder fail", () => {
    expect(outcomeError("# F-001\n", "x")).toContain("no Outcome section");
    expect(outcomeError(c("<Copy it from features.json, word for word.>"), "x")).toBeDefined();
  });
  test("a comment in the section is ignored", () => {
    expect(outcomeError(c("<!-- from features.json -->\nIt works."), "It works.")).toBeUndefined();
  });
});
