#!/usr/bin/env bun
// For Chuck only, in his own terminal: record the result of a feature's
// owner-only verify steps in its contract, and commit that one file.
//
//   bun run owner F-003                  show the steps, then ask for the result
//   bun run owner F-003 -- <command>     also run the command first
//
// Refuses without a terminal or inside Claude Code. That stops a session
// following its rules; it is not proof. A session could fake a terminal,
// unset CLAUDECODE, or edit the Owner run line by hand. Proof would need a
// commit signed with a key only Chuck can use; on 2026-12-09 he chose to keep
// it a deterrent instead (CLAUDE.md, Boundaries; README, Hand-offs).
// The command's output is never stored.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseHandoff, setLine } from "./handoff";
import { loadContract, loadFeatures, repoRoot } from "./repo";
import { ownerSteps } from "./route";

export function gate(env: Record<string, string | undefined>, stdinTTY: boolean, stdoutTTY: boolean): string | undefined {
  if (!stdinTTY || !stdoutTTY) return "owner: run this in your own terminal";
  if (env.CLAUDECODE) return "owner: refused inside Claude Code (CLAUDECODE is set)";
  return undefined;
}

export function precheck(root: string, id: string): { steps: string[] } | { refuse: string } {
  const f = loadFeatures(root).find((x) => x.id === id);
  if (!f) return { refuse: `owner: ${id} is not in features.json` };
  const steps = ownerSteps(f);
  if (steps.length === 0) return { refuse: `owner: ${id} has no verify step starting "Owner only"` };
  const c = loadContract(root, id);
  if (!c.exists) return { refuse: `owner: contracts/${id}.md doesn't exist yet` };
  if (c.dirty) return { refuse: `owner: contracts/${id}.md has uncommitted changes; commit them first` };
  const p = parseHandoff(c.text ?? "");
  if ("error" in p) return { refuse: `owner: ${id}: ${p.error}` };
  const h = p.handoff;
  if (h.Built.kind !== "built") return { refuse: `owner: ${id} isn't built yet; a Build session builds it first` };
  if (h["Code review"].kind !== "none") {
    return { refuse: `owner: ${id}'s code review hasn't passed yet; a Build session does that first` };
  }
  if (f.risk === "high" && h["Diff review"].kind !== "none") {
    return { refuse: `owner: ${id}'s diff review hasn't passed yet; the critic reviews the change first` };
  }
  if (h["Owner run"].kind === "passed") return { refuse: `owner: ${id}'s owner run is already recorded as passed` };
  if (h["Owner run"].kind === "failed") {
    return { refuse: `owner: ${id}'s last owner run failed; a Build session fixes it and clears the line first` };
  }
  return { steps };
}

export function cleanNote(note: string): string {
  const one = note.replace(/\s*\n\s*/g, " ").trim().slice(0, 200);
  return one === "" ? "no note" : one;
}

/** Asks the two questions. Undefined when input ends before both are answered. */
export async function ask(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Promise<{ passed: boolean; note: string } | undefined> {
  const rl = createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const next = async (q: string) => {
    output.write(q);
    const r = await lines.next();
    return r.done ? undefined : String(r.value);
  };
  try {
    let passed: boolean | undefined;
    while (passed === undefined) {
      const a = await next("Did it pass? (y/n) ");
      if (a === undefined) return undefined;
      if (/^y(es)?$/i.test(a.trim())) passed = true;
      else if (/^no?$/i.test(a.trim())) passed = false;
    }
    const note = await next("One-line note (no names or personal data): ");
    if (note === undefined) return undefined;
    return { passed, note: cleanNote(note) };
  } finally {
    rl.close();
  }
}

export function record(root: string, id: string, passed: boolean, note: string, date: string): string {
  const rel = `contracts/${id}.md`;
  const abs = join(root, rel);
  const result = passed ? "passed" : "failed";
  const original = readFileSync(abs, "utf8");
  writeFileSync(abs, setLine(original, "Owner run", `${date}, ${result}, ${cleanNote(note)}`));
  const c = Bun.spawnSync(["git", "commit", "-q", "-m", `${id}: owner run ${result}`, "--", rel], { cwd: root, env: process.env });
  if (c.exitCode !== 0) {
    // Never leave a written but uncommitted result behind.
    writeFileSync(abs, original);
    throw new Error(`git commit failed, nothing was recorded: ${c.stderr.toString().trim()}`);
  }
  return Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, env: process.env }).stdout.toString().trim();
}

async function main(argv: string[]): Promise<number> {
  const refused = gate(process.env, process.stdin.isTTY === true, process.stdout.isTTY === true);
  if (refused) {
    console.error(refused);
    return 1;
  }
  const [id, ...rest] = argv;
  if (!id || !/^F-\d{3}$/.test(id)) {
    console.error("owner: usage: bun run owner F-003 [-- <command>]");
    return 1;
  }
  const command = rest[0] === "--" ? rest.slice(1) : rest;
  const root = repoRoot(process.cwd());
  const pre = precheck(root, id);
  if ("refuse" in pre) {
    console.error(pre.refuse);
    return 1;
  }
  console.log(`${id}, owner-only steps:`);
  for (const s of pre.steps) console.log(`  - ${s}`);
  if (command.length > 0) {
    console.log(`\nRunning: ${command.join(" ")}\n`);
    const r = Bun.spawnSync(command, { cwd: root, stdio: ["inherit", "inherit", "inherit"] });
    console.log(`\nIt exited with code ${r.exitCode}.`);
  }
  const answer = await ask(process.stdin, process.stdout);
  if (!answer) {
    console.error("\nowner: stopped; nothing was recorded");
    return 1;
  }
  const date = new Date().toLocaleDateString("en-CA");
  const hash = record(root, id, answer.passed, answer.note, date);
  console.log(
    `Recorded in contracts/${id}.md (commit ${hash.slice(0, 7)}): owner run ${answer.passed ? "passed" : "failed"}. The next session picks it up from here.`,
  );
  return 0;
}

if (import.meta.main) {
  process.on("SIGINT", () => {
    console.error("\nowner: stopped; nothing was recorded");
    process.exit(1);
  });
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (e) {
    console.error(`owner: ${(e as Error).message}`);
    process.exit(1);
  }
}
