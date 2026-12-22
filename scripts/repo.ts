// Loads what the router reads: features.json, each contract's working text,
// its committed history and whether it has uncommitted changes.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validate, type Feature } from "./check-features";
import type { ContractSnapshot, Version } from "./route";

function git(root: string, ...args: string[]): { ok: boolean; out: string; err: string } {
  // Without `env`, Bun passes the environment this process started with, not process.env as it is now.
  const r = Bun.spawnSync(["git", ...args], { cwd: root, env: process.env });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
}

export function repoRoot(cwd: string): string {
  const r = git(cwd, "rev-parse", "--show-toplevel");
  if (!r.ok || r.out.trim() === "") throw new Error("not a git repository");
  return r.out.trim();
}

export function hasCommits(root: string): boolean {
  return git(root, "rev-parse", "--verify", "-q", "HEAD").ok;
}

export function loadFeatures(root: string): Feature[] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(root, "features.json"), "utf8"));
  } catch (e) {
    throw new Error(`features.json can't be read: ${(e as Error).message}`);
  }
  const { list, errors } = validate(data, (p) => existsSync(join(root, p)));
  if (!list || errors.length > 0) throw new Error(`features.json is invalid:\n  - ${errors.join("\n  - ")}`);
  return list.features;
}

export function loadContract(root: string, id: string): ContractSnapshot {
  const rel = `contracts/${id}.md`;
  const abs = join(root, rel);
  const exists = existsSync(abs);
  const dirty = git(root, "status", "--porcelain", "--untracked-files=all", "--", rel).out.trim() !== "";
  const text = exists ? readFileSync(abs, "utf8") : undefined;
  const log = git(root, "log", "--no-show-signature", "--format=%H", "--", rel);
  const commits = log.ok ? log.out.split("\n").filter(Boolean) : [];
  const versionAt = (commit: string): Version | undefined => {
    const show = git(root, "show", `${commit}:${rel}`);
    // A commit that deleted the file has no version of it.
    return show.ok ? { commit, text: show.out } : undefined;
  };
  // Only the newest version is read now. The older ones load together, in one
  // more git call, when a caller asks for the history.
  const newest = commits[0] === undefined ? undefined : versionAt(commits[0]);
  let history: Version[] | undefined;
  const loadHistory = (): Version[] =>
    (history ??= [...(newest ? [newest] : []), ...versionsAt(root, commits.slice(1), rel)]);
  // When the newest commit deleted the file, the head is the last version before it.
  const head = newest ?? (commits.length > 1 ? loadHistory()[0] : undefined);
  const oldest = commits.at(-1);
  let base: { rev?: string } | undefined;
  const loadBase = (): string | undefined => {
    if (base) return base.rev;
    const parent = oldest ? git(root, "rev-parse", "--verify", "-q", `${oldest}^`) : undefined;
    // A contract added in the repo's first commit is diffed from the empty tree.
    base = { rev: parent === undefined ? undefined : parent.ok ? parent.out.trim() : emptyTree(root) };
    return base.rev;
  };
  return {
    exists,
    dirty,
    text,
    head,
    history: loadHistory,
    // Read only when the router sends this feature to the critic.
    get parentOfFirst() {
      return loadBase();
    },
  };
}

/** The file at each of these commits, in order. A commit without it is skipped. */
function versionsAt(root: string, commits: string[], rel: string): Version[] {
  if (commits.length === 0) return [];
  const r = Bun.spawnSync(["git", "cat-file", "--batch"], {
    cwd: root,
    env: process.env,
    stdin: new TextEncoder().encode(commits.map((c) => `${c}:${rel}\n`).join("")),
  });
  // Each answer is "<hash> blob <size>\n<size bytes>\n", or "<name> missing\n".
  const out: Version[] = [];
  let at = 0;
  for (const commit of commits) {
    const eol = r.stdout.indexOf(10, at);
    if (eol < 0) break;
    const blob = / blob (\d+)$/.exec(r.stdout.toString("utf8", at, eol));
    at = eol + 1;
    if (!blob) continue;
    const end = at + Number(blob[1]);
    out.push({ commit, text: r.stdout.toString("utf8", at, end) });
    at = end + 1;
  }
  return out;
}

export function loadContracts(root: string, features: Feature[]): Map<string, ContractSnapshot> {
  return new Map(features.map((f) => [f.id, loadContract(root, f.id)]));
}

/** The empty tree's hash in this repository's object format (SHA-1 or SHA-256). */
function emptyTree(root: string): string | undefined {
  const r = Bun.spawnSync(["git", "hash-object", "-t", "tree", "--stdin"], { cwd: root, env: process.env, stdin: new Uint8Array() });
  return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
}

/** Git resolves no abbreviation of the empty tree in a repo that doesn't store it, so it stays whole. */
const EMPTY_TREES = new Set([
  "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
]);

/** A diff base as a prompt prints it: a commit abbreviated, the empty tree whole. */
export function printableBase(rev: string): string {
  return EMPTY_TREES.has(rev) ? rev : rev.slice(0, 7);
}
