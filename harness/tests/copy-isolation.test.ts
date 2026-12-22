import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git, gitEnv, projectRoot, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

// The barrier for observation 0272: a harness test must pass in a copy whose
// own files have been filled in, not only in the template, where they are
// still blank. Twice a test read the project's own state and would have
// failed every copy's init.sh while passing here. This builds such a copy
// and runs the harness suite in it. Inside that run, this test skips itself.
const INSIDE = "HARNESS_COPY_SIMULATION";

const sims: string[] = [];
afterAll(() => {
  for (const d of sims.splice(0)) rmSync(d, { recursive: true, force: true });
});

const contract = `# F-001 Walking skeleton: contract

## Outcome

It starts.

## Hand-off

- Contract review: n/a
- Built: 2026-12-09
- Code review: 2026-12-09, none
- Diff review: n/a
- Owner run: n/a
`;

/** Each per-project file as a copy might hold it, at or near its cap. */
const filledIn: Record<string, string> = {
  "harness/VERSION": "0123456789abcdef0123456789abcdef01234567 2026-12-09\n",
  "README.md": "# A project\n\nIts own README.\n",
  "BRIEF.md": "# Brief\n\nA project's own brief.\n",
  "PROGRESS.md": "# Progress\n\n" + Array.from({ length: 18 }, (_, i) => `- line ${i + 1}`).join("\n") + "\n",
  "DECISIONS.md":
    "# Decisions\n\n| ID | Date | Decision | Why | Who decided |\n|---|---|---|---|---|\n" +
    Array.from({ length: 15 }, (_, i) => `| D-${i + 1} | 2026-12-09 | d | w | Chuck |`).join("\n") +
    "\n",
  "features.json": JSON.stringify(
    {
      locked: true,
      features: [
        {
          id: "F-001",
          title: "Walking skeleton",
          outcome: "It starts.",
          verify: ["Run it."],
          checks: ["tests/smoke.test.ts"],
          risk: "standard",
          depends_on: [],
          passes: true,
        },
        {
          id: "F-002",
          title: "Second",
          outcome: "It does more.",
          verify: ["Owner only (Claude never runs this): check the live system."],
          checks: [],
          risk: "high",
          depends_on: ["F-001"],
          passes: false,
        },
      ],
    },
    null,
    2,
  ),
  "contracts/F-001.md": contract,
  "tests/smoke.test.ts": 'import { expect, test } from "bun:test";\ntest("smoke", () => expect(1).toBe(1));\n',
};

test.skipIf(process.env[INSIDE] === "1")(
  "the harness suite passes in a copy whose own files are filled in",
  () => {
    const sim = mkdtempSync(join(tmpdir(), "copy-sim-"));
    sims.push(sim);
    // The working tree as it stands, so a new test counts before it's committed.
    const listed = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], { cwd: projectRoot, env: gitEnv });
    for (const p of listed.stdout.toString().split("\n").filter(Boolean)) {
      if (p.startsWith(".obsidian/")) continue;
      mkdirSync(dirname(join(sim, p)), { recursive: true });
      try {
        copyFileSync(join(projectRoot, p), join(sim, p));
      } catch {
        // Listed but deleted in the working tree.
      }
    }
    for (const [p, text] of Object.entries(filledIn)) {
      mkdirSync(dirname(join(sim, p)), { recursive: true });
      writeFileSync(join(sim, p), text);
    }
    git(sim, "init", "-q", "-b", "main");
    git(sim, "add", "-A");
    git(sim, "commit", "-q", "-m", "a copy, some way in");

    const r = Bun.spawnSync(["bun", "test", "./harness/tests"], { cwd: sim, env: { ...gitEnv, [INSIDE]: "1" } });
    const out = `${r.stdout.toString()}${r.stderr.toString()}`;
    const failed = out.split("\n").filter((l) => l.startsWith("(fail)"));
    expect(failed).toEqual([]);
    expect(r.exitCode).toBe(0);
  },
  // The whole suite again, inside this one test.
  900_000,
);
