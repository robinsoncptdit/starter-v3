#!/usr/bin/env bun
// Shows how this copy's harness files differ from the template's.
//
//   bun run harness:diff                         against ~/starter-v3
//   bun run harness:diff <template folder>
//   bun run harness:diff --base <commit> [...]   for a copy with no stamp
//
// harness/VERSION holds the template commit the copy was exported from;
// `git archive` fills it in (.gitattributes, export-subst). The template's
// harness/manifest.json lists the harness files. Each file is compared three
// ways: the copy, the template at that commit, and the template's last commit.
// Uncommitted template changes don't count. Reads only; changes nothing.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { repoRoot } from "./repo";

const STAMP = "harness/VERSION";
const MANIFEST = "harness/manifest.json";

function git(cwd: string, ...args: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString() };
}

function show(tpl: string, rev: string, p: string): string | undefined {
  const r = git(tpl, "show", `${rev}:${p}`);
  return r.ok ? r.out : undefined;
}

function manifestFiles(text: string | undefined): string[] {
  if (text === undefined) return [];
  const files = (JSON.parse(text) as { files?: unknown }).files;
  if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) throw new Error(`${MANIFEST} has no "files" list`);
  return files;
}

export type Kind = "template" | "both" | "new" | "removed" | "local";

export function classify(mine: string | undefined, base: string | undefined, head: string | undefined): Kind | undefined {
  if (mine === head) return undefined;
  if (head === base) return "local";
  if (mine !== base) return "both";
  if (base === undefined) return "new";
  if (head === undefined) return "removed";
  return "template";
}

const HEADINGS: Record<Kind, string> = {
  template: "Changed in the template; take its version:",
  new: "New in the template:",
  removed: "Removed from the template:",
  both: "Changed in both; merge by hand:",
  local: "Changed only in this copy:",
};

interface Args {
  template: string;
  base?: string;
}

function parseArgs(argv: string[]): Args | string {
  let base: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--base") {
      base = argv[++i];
      if (base === undefined || base.startsWith("--")) return "--base needs a commit";
    } else if (argv[i]!.startsWith("--")) return `unknown argument ${argv[i]}`;
    else rest.push(argv[i]!);
  }
  if (rest.length > 1) return "give at most one template folder";
  return { template: resolve(rest[0] ?? (process.env.STARTER_TEMPLATE || join(homedir(), "starter-v3"))), base };
}

function main(argv: string[]): number {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    console.error(`harness:diff: ${args}`);
    return 1;
  }
  let copy: string;
  try {
    copy = repoRoot(process.cwd());
  } catch {
    copy = process.cwd();
  }
  const tpl = args.template;
  if (!existsSync(tpl) || !git(tpl, "rev-parse", "--verify", "-q", "HEAD").ok) {
    console.error(`harness:diff: ${tpl} isn't a template repository with commits`);
    return 1;
  }

  let base = args.base;
  if (base === undefined) {
    const stamp = existsSync(join(copy, STAMP)) ? readFileSync(join(copy, STAMP), "utf8").trim().split(/\s+/)[0] : undefined;
    if (!stamp || !/^[0-9a-f]{7,64}$/.test(stamp)) {
      console.error(
        `harness:diff: ${STAMP} doesn't name a template commit (a copy made without \`git archive\`, or the template itself). ` +
          "Pass the commit it was copied from with --base <commit>.",
      );
      return 1;
    }
    base = stamp;
  }
  if (!git(tpl, "cat-file", "-e", `${base}^{commit}`).ok) {
    console.error(`harness:diff: commit ${base} isn't in the template at ${tpl}; pull the template, or pass the right --base`);
    return 1;
  }

  let files: string[];
  try {
    files = [...new Set([...manifestFiles(show(tpl, base, MANIFEST)), ...manifestFiles(show(tpl, "HEAD", MANIFEST))])].sort();
  } catch (e) {
    console.error(`harness:diff: ${(e as Error).message}`);
    return 1;
  }

  const groups = new Map<Kind, string[]>();
  for (const p of files) {
    const mine = existsSync(join(copy, p)) ? readFileSync(join(copy, p), "utf8") : undefined;
    const k = classify(mine, show(tpl, base, p), show(tpl, "HEAD", p));
    if (k) groups.set(k, [...(groups.get(k) ?? []), p]);
  }

  const head = git(tpl, "rev-parse", "--short", "HEAD").out.trim();
  const from = `${base.slice(0, 7)} → ${head}`;
  const out: string[] = [];
  const pending = (["template", "new", "removed", "both"] as const).some((k) => groups.has(k));
  out.push(pending ? `Template updates since this copy was made (${from}).` : `Up to date with the template (${from}).`);
  for (const k of ["template", "new", "removed", "both", "local"] as const) {
    const list = groups.get(k);
    if (!list) continue;
    out.push("", HEADINGS[k], ...list.map((p) => `  ${p}`));
  }
  if (pending) out.push("", `See each change with: git -C ${tpl} diff ${base.slice(0, 7)} HEAD -- <file>`);
  console.log(out.join("\n"));
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
