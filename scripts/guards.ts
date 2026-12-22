// The checks that decide "done", shared by the Stop hook (stop-gate.ts) and
// `bun run done` (done.ts). The guards run directly as well as through
// `bun run check`, so editing the check script in package.json can't drop them.

import { join } from "node:path";

const RUNS = [
  ["bun", join(import.meta.dir, "check-features.ts")],
  ["bun", join(import.meta.dir, "next.ts"), "--check"],
  ["bun", join(import.meta.dir, "check-brief.ts")],
  ["bun", join(import.meta.dir, "check-sizes.ts")],
  ["bun", "run", "check"],
];

/** The end of the first failing check's output, or undefined when all pass. */
export function firstFailure(root: string): string | undefined {
  for (const cmd of RUNS) {
    const r = Bun.spawnSync(cmd, { cwd: root, stdout: "pipe", stderr: "pipe" });
    if (r.exitCode === 0) continue;
    return `${r.stdout.toString()}${r.stderr.toString()}`.trimEnd().split("\n").slice(-40).join("\n");
  }
  return undefined;
}
