#!/usr/bin/env bun
// Keeps the files every session reads small, so the 30th session starts as
// lean as the first. Part of `bun run check`. Each message says where the
// overflow belongs; moving it there is the fix, never raising a cap.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./repo";

export const CAPS = {
  progressLines: 20,
  progressChars: 2000,
  decisionRows: 15,
  claudeLines: 99,
  briefLines: 80,
  briefChars: 6000,
} as const;

const PROGRESS_HOME =
  "Move the overflow where it belongs: critic findings into the contract's Hand-off section, " +
  "setup steps into init.sh or CLAUDE.md Commands, what waits on Chuck is `bun run next`'s job, " +
  "open decisions into DECISIONS.md, notes on reference material into docs/, and history into git log.";

function lineCount(text: string): number {
  if (text === "") return 0;
  return text.replace(/\r?\n$/, "").split(/\r?\n/).length;
}

/** Table rows after the header and its separator line. */
function decisionRows(text: string): number {
  const rows = text.split(/\r?\n/).filter((l) => l.trimStart().startsWith("|"));
  return Math.max(0, rows.length - 2);
}

/** Size problems in the files given, keyed by path relative to the root. */
export function sizeErrors(files: Partial<Record<"PROGRESS.md" | "DECISIONS.md" | "CLAUDE.md" | "BRIEF.md", string>>): string[] {
  const errors: string[] = [];
  const progress = files["PROGRESS.md"];
  if (progress !== undefined) {
    const n = lineCount(progress);
    if (n > CAPS.progressLines) {
      errors.push(`PROGRESS.md has ${n} lines; the cap is ${CAPS.progressLines}. ${PROGRESS_HOME}`);
    } else if (progress.length > CAPS.progressChars) {
      errors.push(`PROGRESS.md has ${progress.length} characters; the cap is ${CAPS.progressChars}. ${PROGRESS_HOME}`);
    }
  }
  const decisions = files["DECISIONS.md"];
  if (decisions !== undefined) {
    const n = decisionRows(decisions);
    if (n > CAPS.decisionRows) {
      errors.push(
        `DECISIONS.md has ${n} rows; the cap is ${CAPS.decisionRows}. Fold each settled decision into BRIEF.md, a contract or CLAUDE.md, ` +
          "delete its row, and say where it went in the commit message.",
      );
    }
  }
  const claude = files["CLAUDE.md"];
  if (claude !== undefined) {
    const n = lineCount(claude);
    if (n > CAPS.claudeLines) {
      errors.push(
        `CLAUDE.md has ${n} lines; the cap is ${CAPS.claudeLines}. Keep commands, the session loop, boundaries and corrections only; ` +
          "product detail goes in BRIEF.md and feature detail in its contract.",
      );
    }
  }
  const brief = files["BRIEF.md"];
  if (brief !== undefined && (lineCount(brief) > CAPS.briefLines || brief.length > CAPS.briefChars)) {
    errors.push(
      `BRIEF.md has ${lineCount(brief)} lines and ${brief.length} characters; the caps are ${CAPS.briefLines} and ${CAPS.briefChars}. ` +
        "Every contract and critic session reads it. Keep it to one page at product level; technical detail goes in the feature's contract.",
    );
  }
  return errors;
}

function main(): number {
  let root: string;
  try {
    root = repoRoot(process.cwd());
  } catch (e) {
    console.error(`size check: ${(e as Error).message}`);
    return 1;
  }
  const files: Record<string, string> = {};
  for (const p of ["PROGRESS.md", "DECISIONS.md", "CLAUDE.md", "BRIEF.md"]) {
    if (existsSync(join(root, p))) files[p] = readFileSync(join(root, p), "utf8");
  }
  const errors = sizeErrors(files);
  if (errors.length === 0) return 0;
  console.error(`size check: ${errors.length} problem(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  return 1;
}

if (import.meta.main) process.exit(main());
