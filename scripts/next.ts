#!/usr/bin/env bun
// Says what happens next and prints the prompt to paste into a fresh session.
//
//   bun run next            the decision, then the prompt
//   bun run next --copy     also copy the prompt to the clipboard (pbcopy)
//   bun run next --goal     a Build step as a /goal that runs until `bun run done` says so
//   bun run next --session  the same, for the /next skill: a refusal is printed, never an error
//   bun run next --brief    the decision lines only, no prompt (for use mid-session)
//   bun run next --check    the hand-off consistency check (part of `bun run check`)
//
// Routes on features.json, the contracts' Hand-off lines and git only.
// PROGRESS.md is for people and is never read here.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { briefErrors } from "./check-brief";
import type { Feature } from "./check-features";
import { outcomeError } from "./handoff";
import { readModules } from "./modules";
import { extractPrompt, fillCritic, fillGoal } from "./prompts";
import { hasCommits, loadContracts, loadFeatures, printableBase, repoRoot } from "./repo";
import { consistency, route, type Decision } from "./route";

export interface Rendered {
  stdout: string;
  stderr: string;
  code: 0 | 1;
  /** The prompt alone, for --copy. */
  prompt?: string;
}

export function render(d: Decision, promptsMd: string, goal = false): Rendered {
  const waitingLines = (d.waiting ?? []).map(
    (w) =>
      `Waiting on you: ${w.id} owner run. Steps: ${w.steps.join(" / ")}. When you've done it, run \`bun run owner ${w.id}\` in your own terminal.`,
  );
  if ("refuse" in d) {
    const out = waitingLines.length > 0 ? `${waitingLines.join("\n")}\n` : "";
    return { stdout: out, stderr: `next: ${d.refuse}\n`, code: 1 };
  }
  if (d.done) {
    const push = 'Before you push, type /security-review in a Claude Code session here (README, "Before you push").';
    return { stdout: `All features pass.\n${push}\n`, stderr: "", code: 0 };
  }
  const lines = waitingLines;
  if (!d.next) {
    if (lines.length === 0) lines.push("No feature is ready: each one that fails depends on one that doesn't pass yet.");
    return { stdout: `${lines.join("\n")}\n`, stderr: "", code: 0 };
  }
  const n = d.next;
  let prompt: string;
  let note = "";
  try {
    if (n.kind === "build") {
      const commits = n.since === undefined ? "" : ` Commits: ${printableBase(n.since)}..HEAD.`;
      lines.push(`Next: Build, ${n.step}. ${n.id}.${commits} Fresh session.`);
      prompt = goal ? fillGoal(extractPrompt(promptsMd, "Goal"), n.id, n.step) : extractPrompt(promptsMd, "Build");
    } else {
      const stage = n.stage === "before" ? "before building" : "after building";
      lines.push(`Next: Critic, ${stage}. ${n.id}. Fresh session that didn't write it.`);
      prompt = fillCritic(extractPrompt(promptsMd, "Critic"), n.id, printableBase(n.since), n.stage);
      if (goal) note = "next: a critic step needs judgment, not a goal; this is its usual prompt\n";
    }
  } catch (e) {
    return { stdout: "", stderr: `next: ${(e as Error).message}\n`, code: 1 };
  }
  return { stdout: `${lines.join("\n")}\n---\n${prompt}`, stderr: note, code: 0, prompt };
}

/** Before the list is locked: finish the interview, then Chuck locks it. A project without a brief skips this. */
export function beforeLock(root: string, promptsMd: string, goal: boolean): Rendered | undefined {
  const raw = JSON.parse(readFileSync(join(root, "features.json"), "utf8")) as { locked: boolean };
  const brief = join(root, "BRIEF.md");
  if (raw.locked || !existsSync(brief)) return undefined;
  if (briefErrors(readFileSync(brief, "utf8")).length === 0) {
    const line = 'Waiting on you: read BRIEF.md and features.json. When the list is right, set "locked": true in features.json and commit.';
    return { stdout: `${line}\n`, stderr: "", code: 0 };
  }
  let prompt: string;
  try {
    prompt = extractPrompt(promptsMd, "Interview");
  } catch (e) {
    return { stdout: "", stderr: `next: ${(e as Error).message}\n`, code: 1 };
  }
  const note = goal ? "next: an interview needs you, not a goal; this is its usual prompt\n" : "";
  return { stdout: `Next: Interview. BRIEF.md isn't finished.\n---\n${prompt}`, stderr: note, code: 0, prompt };
}

function check(root: string): number {
  if (!hasCommits(root)) return 0;
  let features: Feature[];
  try {
    features = loadFeatures(root);
  } catch (e) {
    console.error(`hand-off check: ${(e as Error).message}`);
    return 1;
  }
  const contracts = loadContracts(root, features);
  const errors = consistency(features, contracts);
  for (const f of features) {
    const head = contracts.get(f.id)?.exists ? contracts.get(f.id)?.head : undefined;
    // A passing contract from before the Hand-off section is history; consistency() lets it stand too.
    if (!head || (f.passes && /^## Critic review/m.test(head.text))) continue;
    const outcome = outcomeError(head.text, f.outcome);
    if (outcome) errors.push(`${f.id}: ${outcome}`);
    const m = f.passes ? undefined : readModules(head.text);
    if (m?.kind === "invalid") errors.push(...m.errors.map((e) => `${f.id}: Modules: ${e}`));
  }
  if (errors.length === 0) return 0;
  console.error(`hand-off check: ${errors.length} problem(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  return 1;
}

function main(argv: string[]): number {
  if (!argv.includes("--session")) return answer(argv);
  // A skill whose command fails never loads, so print the refusal for the session to deal with.
  const r = Bun.spawnSync(["bun", import.meta.path, ...argv.filter((a) => a !== "--session")], { stdout: "pipe", stderr: "pipe" });
  process.stdout.write(`${r.stdout.toString()}${r.stderr.toString()}`);
  if (r.exitCode !== 0) {
    console.log("\nThe router refused. Quote that line to Chuck and stop, unless PROMPTS.md (\"Build\") says you may fix it.");
  }
  return 0;
}

function answer(argv: string[]): number {
  const unknown = argv.filter((a) => a !== "--copy" && a !== "--check" && a !== "--brief" && a !== "--goal" && a !== "--session");
  if (unknown.length > 0) {
    console.error(`next: unknown argument ${unknown[0]}`);
    return 1;
  }
  let root: string;
  try {
    root = repoRoot(process.cwd());
  } catch (e) {
    console.error(`next: ${(e as Error).message}`);
    return 1;
  }
  if (argv.includes("--check")) return check(root);

  if (!hasCommits(root)) {
    console.error("next: the repository has no commits yet");
    return 1;
  }
  let features: Feature[];
  let promptsMd: string;
  try {
    features = loadFeatures(root);
    promptsMd = readFileSync(join(root, "PROMPTS.md"), "utf8");
  } catch (e) {
    console.error(`next: ${(e as Error).message}`);
    return 1;
  }
  const goal = argv.includes("--goal");
  const r = beforeLock(root, promptsMd, goal) ?? render(route(features, loadContracts(root, features)), promptsMd, goal);
  // --brief keeps a session's context small: the decision lines without the prompt.
  process.stdout.write(argv.includes("--brief") && r.prompt !== undefined ? r.stdout.slice(0, r.stdout.indexOf("\n---\n") + 1) : r.stdout);
  process.stderr.write(r.stderr);
  if (r.code === 0 && r.prompt !== undefined && argv.includes("--copy")) {
    const c = Bun.spawnSync(["pbcopy"], { stdin: new TextEncoder().encode(r.prompt) });
    console.error(c.exitCode === 0 ? "(copied to the clipboard)" : "next: pbcopy failed; copy the prompt above by hand");
  }
  return r.code;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
