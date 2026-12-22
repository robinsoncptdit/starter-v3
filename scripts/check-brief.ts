#!/usr/bin/env bun
// Refuses to let features.json be locked while BRIEF.md is unfinished.
//
//   bun scripts/check-brief.ts            working tree (part of `bun run check`)
//   bun scripts/check-brief.ts --staged   what is being committed (pre-commit)
//
// Builders and critics judge every contract against the brief, so a blank or
// an open question in it would be settled by whoever builds first. While the
// list is unlocked the interview is still running, and nothing is checked.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./repo";

const SECTIONS = ["Problem", "Who it's for", "What done looks like", "Out of scope", "Given constraints", "Open questions"] as const;
// <text>, but not a <!-- comment -->, a <https://link> or a bare less-than sign.
const PLACEHOLDER = /<(?!https?:|mailto:|br\b)[A-Za-z][^<>\n]*>/g;

/** A section's text without comments, or undefined when the heading is missing. */
function section(md: string, heading: string): string | undefined {
  const lines = md.split("\n");
  const at = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (at < 0) return undefined;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** Lines that say something: list markers alone don't count. */
function said(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim().replace(/^(?:[-*+]|\d+[.)])(?:\s+|$)/, ""))
    .filter((l) => l !== "");
}

/** What still has to be settled before the feature list can be locked. */
export function briefErrors(briefMd: string): string[] {
  const md = briefMd.replaceAll("\r\n", "\n").replaceAll("’", "'").replace(/<!--[\s\S]*?-->/g, "");
  const errors: string[] = [];
  for (const m of md.matchAll(PLACEHOLDER)) {
    errors.push(`still has a placeholder: ${m[0].length > 90 ? `${m[0].slice(0, 87)}...` : m[0]}`);
  }
  for (const heading of SECTIONS) {
    const body = section(md, heading);
    if (body === undefined) {
      errors.push(`has no "${heading}" section`);
      continue;
    }
    const lines = said(body);
    if (heading !== "Open questions") {
      if (lines.length === 0) errors.push(`"${heading}" is empty; write "None." if there's nothing to say`);
      continue;
    }
    const open = lines.filter((l) => !/^none\.?$/i.test(l) && !/^<.*>$/.test(l));
    if (open.length > 0) {
      errors.push(
        `Open questions isn't settled: ${open.map((l) => `"${l}"`).join("; ")}. ` +
          'Work each answer into the section it affects, then write "None."',
      );
    }
  }
  return errors;
}

function main(argv: string[]): number {
  const staged = argv[0] === "--staged";
  if (argv.length > (staged ? 1 : 0)) {
    console.error(`brief check: unknown argument ${argv[staged ? 1 : 0]}`);
    return 1;
  }
  let root: string;
  try {
    root = repoRoot(process.cwd());
  } catch (e) {
    console.error(`brief check: ${(e as Error).message}`);
    return 1;
  }
  const read = (p: string): string | undefined => {
    if (!staged) return existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : undefined;
    const r = Bun.spawnSync(["git", "show", `:${p}`], { cwd: root, stdout: "pipe", stderr: "pipe" });
    return r.exitCode === 0 ? r.stdout.toString() : undefined;
  };

  let locked = false;
  try {
    locked = (JSON.parse(read("features.json") ?? "{}") as { locked?: unknown } | null)?.locked === true;
  } catch {
    // The feature guard reports a features.json it can't read.
  }
  if (!locked) return 0;

  const brief = read("BRIEF.md");
  const errors = brief === undefined ? ["is missing"] : briefErrors(brief);
  if (errors.length === 0) return 0;
  console.error(`brief check: features.json is locked, but BRIEF.md isn't finished. ${errors.length} problem(s)`);
  for (const e of errors) console.error(`  - BRIEF.md ${e}`);
  console.error("Finish the brief, or set \"locked\" back to false until it is.");
  return 1;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
