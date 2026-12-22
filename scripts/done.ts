#!/usr/bin/env bun
// Says whether this session is finished with a feature, in one line.
//
//   bun run done F-003
//
// Done means the check passes, everything is committed, and the feature has no
// Build step left: it passes, or it waits on the critic or on Chuck. A /goal
// run is judged from the conversation alone, so this prints the proof there.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { firstFailure } from "./guards";
import { hasCommits, loadContract, loadFeatures, repoRoot } from "./repo";
import { stepFor } from "./route";

export function dirtyFiles(root: string): string[] {
  const r = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=all"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return r.stdout.toString().split("\n").filter(Boolean).map((l) => l.slice(3));
}

export function assess(root: string, id: string): { done: string } | { reasons: string[] } {
  const f = loadFeatures(root).find((x) => x.id === id);
  if (!f) return { reasons: [`${id} is not in features.json`] };
  const reasons: string[] = [];
  let state = "passes";

  if (!f.passes) {
    const step = stepFor(f, loadContract(root, id));
    if ("refuse" in step) reasons.push(step.refuse);
    else if ("wait" in step) state = `waiting on Chuck's owner run (\`bun run owner ${id}\`)`;
    else if (step.next.kind === "critic") state = "waiting on the critic, in a fresh session";
    else reasons.push(`the Build step "${step.next.step}" is still to do`);
  } else if (!existsSync(join(root, `contracts/${id}.md`))) {
    reasons.push(`contracts/${id}.md doesn't exist`);
  }

  const dirty = dirtyFiles(root);
  if (dirty.length > 0) {
    reasons.push(`uncommitted: ${dirty.slice(0, 10).join(", ")}${dirty.length > 10 ? ` and ${dirty.length - 10} more` : ""}`);
  }
  const failure = firstFailure(root);
  if (failure !== undefined) reasons.push(`the check fails:\n${failure}`);
  return reasons.length > 0 ? { reasons } : { done: state };
}

function main(argv: string[]): number {
  const id = argv[0];
  if (argv.length !== 1 || !/^F-\d{3}$/.test(id ?? "")) {
    console.error("done: usage: bun run done F-003");
    return 1;
  }
  try {
    const root = repoRoot(process.cwd());
    if (!hasCommits(root)) throw new Error("the repository has no commits yet");
    const r = assess(root, id!);
    if ("done" in r) {
      console.log(`done: ${id}, ${r.done}. The check passes and everything is committed.`);
      return 0;
    }
    console.log(`not done: ${id}`);
    for (const reason of r.reasons) console.log(`  - ${reason}`);
    return 1;
  } catch (e) {
    console.error(`done: ${(e as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
