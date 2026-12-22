// The checks that decide "done", shared by the Stop hook (stop-gate.ts) and
// `bun run done` (done.ts). `bun run check` runs the guards. If someone edits
// the check script in package.json so it no longer does, they run directly, so
// dropping one from it changes nothing. Each guard runs once either way: every
// process costs time at the end of every turn.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const GUARDS = ["check-features.ts", "next.ts --check", "check-brief.ts", "check-sizes.ts"];

/** Guards this check script doesn't certainly run. Only a plain `a && b && c` chain passes every failure on. */
export function missingGuards(checkScript: string | undefined): string[] {
  const script = checkScript ?? "";
  if (/[|;&#`$()<>\\\n]/.test(script.replaceAll("&&", ""))) return [...GUARDS];
  const steps = new Set(script.split("&&").map((s) => s.trim()));
  return GUARDS.filter((g) => !steps.has(`bun scripts/${g}`));
}

function checkScript(root: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts?: { check?: string } }).scripts?.check;
  } catch {
    return undefined;
  }
}

/** The end of the first failing check's output, or undefined when all pass. */
export function firstFailure(root: string): string | undefined {
  const direct = missingGuards(checkScript(root)).map((g) => {
    const [file, ...args] = g.split(" ");
    return ["bun", join(import.meta.dir, file!), ...args];
  });
  for (const cmd of [...direct, ["bun", "run", "check"]]) {
    const r = Bun.spawnSync(cmd, { cwd: root, stdout: "pipe", stderr: "pipe" });
    if (r.exitCode === 0) continue;
    return `${r.stdout.toString()}${r.stderr.toString()}`.trimEnd().split("\n").slice(-40).join("\n");
  }
  return undefined;
}
