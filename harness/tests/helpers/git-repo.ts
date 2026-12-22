// Throwaway git repos for tests. Never touches the real project.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Bun's limit is five seconds a test. One test here can start dozens of processes, which took longer than
 *  that on a Mac. Each file that starts any calls setDefaultTimeout(SLOW) itself: the setting is per file. */
export const SLOW = 180_000;

export const projectRoot = join(import.meta.dir, "..", "..", "..");

// Inside a git hook (pre-commit runs this suite), GIT_DIR, GIT_INDEX_FILE and
// the other repository-local variables point at the real repository. Drop them
// from this process too, so the scripts tests call in-process never see them.
const localVars = Bun.spawnSync(["git", "rev-parse", "--local-env-vars"], { env: {} }).stdout.toString().split("\n").filter(Boolean);
for (const k of [...localVars, "GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR", "GIT_PREFIX"]) {
  delete process.env[k];
}

// The scripts under test commit too, in this process. Give them an identity, so
// the suite doesn't depend on the machine having one (a CI runner has none).
for (const who of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${who}_NAME`] = "Test";
  process.env[`GIT_${who}_EMAIL`] = "test@example.invalid";
}

/** Git settings that ignore the user's own config (signing, hooks, templates). */
export const gitEnv: Record<string, string> = {
  ...(process.env as Record<string, string>),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

export function git(dir: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: dir, env: gitEnv });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

export function write(dir: string, files: Record<string, string>): void {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
}

/** Commit `files` and return the new commit's hash. */
export function commit(dir: string, files: Record<string, string>, msg = "change"): string {
  write(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return git(dir, "rev-parse", "HEAD");
}

/** True in the template itself, where git archive hasn't filled in harness/VERSION yet. Tests of the
 *  template's own docs skip in a copy, which may rewrite them. */
export const inTemplate = (await Bun.file(join(projectRoot, "harness/VERSION")).text()).startsWith("$Format:");

/** An empty repo with no commits. */
const made: string[] = [];

/** Remove every repo these helpers made. Call it from afterAll. */
export function cleanupRepos(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function emptyRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "router-test-"));
  made.push(dir);
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

/** A repo with one commit holding `files`. */
export function makeRepo(files: Record<string, string>): string {
  const dir = emptyRepo();
  commit(dir, files, "first");
  return dir;
}

export async function projectFile(p: string): Promise<string> {
  return Bun.file(join(projectRoot, p)).text();
}

export function run(dir: string, script: string, args: string[] = [], env: Record<string, string> = {}) {
  const r = Bun.spawnSync(["bun", join(projectRoot, "scripts", script), ...args], {
    cwd: dir,
    env: { ...gitEnv, ...env },
    stdin: "pipe",
  });
  return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

export function runNext(dir: string, ...args: string[]) {
  return run(dir, "next.ts", args);
}
