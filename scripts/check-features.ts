#!/usr/bin/env bun
// Feature guard. Validates features.json and, once the committed list is
// locked, refuses every change except a `passes` flag.
//
//   bun scripts/check-features.ts            working tree vs HEAD
//   bun scripts/check-features.ts --staged   index vs HEAD (pre-commit)
//   bun <trusted copy> --root <pr checkout> --base-file <trusted features.json>
//                                             a PR's files vs the base branch (CI)
//
// FEATURES_UNLOCK=1 skips the comparison with HEAD. It is for a person
// rescoping from their own terminal, never for an agent.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type Risk = "standard" | "high";

export interface Feature {
  id: string;
  title: string;
  outcome: string;
  verify: string[];
  checks: string[];
  risk: Risk;
  depends_on: string[];
  passes: boolean;
}

export interface FeatureList {
  locked: boolean;
  features: Feature[];
}

const ID = /^F-\d{3}$/;
// A check is a test file under tests/ that `bun test` runs. No absolute
// paths, no `..`, no backslashes, so a check cannot point outside the suite.
const CHECK = /^tests\/(?:[\w.-]+\/)*[\w.-]+\.test\.ts$/;

export function isCheckPath(p: string): boolean {
  return CHECK.test(p) && !p.split("/").some((seg) => seg === ".." || seg === ".");
}
const KEYS = ["id", "title", "outcome", "verify", "checks", "risk", "depends_on", "passes"] as const;

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

/** Shape and internal consistency. Returns the parsed list when the shape holds. */
export function validate(data: unknown, fileExists: (p: string) => boolean): { list?: FeatureList; errors: string[] } {
  const errors: string[] = [];
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { errors: ["features.json must be an object with `locked` and `features`"] };
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.locked !== "boolean") errors.push("`locked` must be true or false");
  if (!Array.isArray(obj.features)) return { errors: [...errors, "`features` must be an array"] };

  const seen = new Set<string>();
  obj.features.forEach((raw, i) => {
    const at = `features[${i}]`;
    if (typeof raw !== "object" || raw === null) {
      errors.push(`${at} must be an object`);
      return;
    }
    const f = raw as Record<string, unknown>;
    for (const k of Object.keys(f)) {
      if (!(KEYS as readonly string[]).includes(k)) errors.push(`${at} has unknown field \`${k}\``);
    }
    if (typeof f.id !== "string" || !ID.test(f.id)) errors.push(`${at}.id must look like F-001`);
    else if (seen.has(f.id)) errors.push(`${f.id} appears twice`);
    else seen.add(f.id);
    for (const k of ["title", "outcome"] as const) {
      if (typeof f[k] !== "string" || (f[k] as string).trim() === "") errors.push(`${at}.${k} must be a non-empty string`);
    }
    if (!isStringArray(f.verify) || f.verify.length === 0) errors.push(`${at}.verify must list at least one step`);
    if (!isStringArray(f.checks)) errors.push(`${at}.checks must be an array of paths`);
    else {
      for (const c of f.checks) {
        if (!isCheckPath(c)) errors.push(`${at}.checks entry ${JSON.stringify(c)} must be a tests/**/*.test.ts path`);
      }
    }
    if (!isStringArray(f.depends_on)) errors.push(`${at}.depends_on must be an array of ids`);
    if (f.risk !== "standard" && f.risk !== "high") errors.push(`${at}.risk must be "standard" or "high"`);
    if (typeof f.passes !== "boolean") errors.push(`${at}.passes must be true or false`);
  });
  if (errors.length > 0) return { errors };

  const list = obj as unknown as FeatureList;
  const byId = new Map(list.features.map((f) => [f.id, f]));
  for (const f of list.features) {
    for (const d of f.depends_on) {
      if (d === f.id) errors.push(`${f.id} depends on itself`);
      else if (!byId.has(d)) errors.push(`${f.id} depends on unknown ${d}`);
    }
    if (!f.passes) continue;
    if (f.checks.length === 0) errors.push(`${f.id} passes but lists no checks`);
    for (const c of f.checks) {
      if (!fileExists(c)) errors.push(`${f.id} passes but its check ${c} does not exist`);
    }
    for (const d of f.depends_on) {
      if (byId.get(d)?.passes === false) errors.push(`${f.id} passes but its dependency ${d} does not`);
    }
  }
  return { list, errors };
}

/** Changes from the committed list that a locked list does not allow. */
export function compare(base: FeatureList, current: FeatureList): string[] {
  if (!base.locked) return [];
  const errors: string[] = [];
  if (!current.locked) errors.push("the list was unlocked; only a person may unlock it (README.md)");
  const now = new Map(current.features.map((f) => [f.id, f]));
  const before = new Set(base.features.map((f) => f.id));
  for (const b of base.features) {
    const c = now.get(b.id);
    if (!c) {
      errors.push(`${b.id} was removed`);
      continue;
    }
    for (const k of KEYS) {
      if (k === "passes" || k === "checks") continue;
      if (JSON.stringify(b[k]) !== JSON.stringify(c[k])) errors.push(`${b.id}.${k} changed`);
    }
    // checks may grow when a feature is proven, never shrink.
    for (const p of b.checks) {
      if (!c.checks.includes(p)) errors.push(`${b.id} dropped check ${p}`);
    }
    if (c.checks.length > b.checks.length && !c.passes) errors.push(`${b.id} added checks without passing`);
  }
  for (const c of current.features) {
    if (!before.has(c.id)) errors.push(`${c.id} was added`);
  }
  return errors;
}

function git(args: string[], cwd: string): string | undefined {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
}

function parse(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${where} is not valid JSON: ${(e as Error).message}`);
  }
}

export interface Args {
  staged: boolean;
  root?: string;
  baseFile?: string;
}

export function parseArgs(argv: string[]): Args | string {
  const args: Args = { staged: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged") args.staged = true;
    else if (a === "--root" || a === "--base-file") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) return `${a} needs a value`;
      if (a === "--root") args.root = v;
      else args.baseFile = v;
    } else return `unknown argument ${a}`;
  }
  if (args.staged && args.baseFile) return "--staged and --base-file cannot be combined";
  return args;
}

function main(): number {
  const args = parseArgs(process.argv.slice(2));
  if (typeof args === "string") {
    console.error(`features guard: ${args}`);
    return 2;
  }
  const root = resolve(args.root ?? join(import.meta.dir, ".."));
  const text = args.staged ? git(["show", ":features.json"], root) : readFileSync(join(root, "features.json"), "utf8");
  if (text === undefined) {
    console.error("features guard: features.json is not staged");
    return 1;
  }

  let errors: string[];
  try {
    const { list, errors: shape } = validate(parse(text, "features.json"), (p) => existsSync(join(root, p)));
    errors = shape;
    // With --base-file the baseline must exist: CI fails closed. Without it,
    // a repository with no HEAD (or no committed list yet) has no baseline.
    let baseText: string | undefined;
    let baseName = "HEAD:features.json";
    if (args.baseFile) {
      baseName = args.baseFile;
      if (!existsSync(args.baseFile)) throw new Error(`base file ${args.baseFile} does not exist`);
      baseText = readFileSync(args.baseFile, "utf8");
    } else {
      baseText = git(["show", "HEAD:features.json"], root);
    }
    if (list && baseText !== undefined && process.env.FEATURES_UNLOCK !== "1") {
      // Fail closed: a committed list that no longer validates (for example
      // after a rule tightened) cannot vouch for anything; a person fixes it.
      const base = validate(parse(baseText, baseName), () => true);
      if (base.list) errors.push(...compare(base.list, list));
      else errors.push(`${baseName} is invalid; a person must fix it (${base.errors.join("; ")})`);
    }
  } catch (e) {
    errors = [(e as Error).message];
  }

  if (errors.length > 0) {
    console.error(`features guard: ${errors.length} problem(s)`);
    for (const e of errors) console.error(`  - ${e}`);
    return 1;
  }
  console.log("features guard: ok");
  return 0;
}

if (import.meta.main) process.exit(main());
