#!/usr/bin/env bun
// Reads a contract's Modules section and says whether agents can build the
// feature side by side.
//
//   bun run modules F-003
//
// Agents share one checkout, so two of them must never own the same file. The
// hand-off check also runs readModules, so a bad table fails `bun run check`.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isCheckPath } from "./check-features";
import { repoRoot } from "./repo";

/** Past this, the feature is too big for one session. */
export const MAX_MODULES = 5;

export interface Module {
  name: string;
  owns: string[];
  tests: string[];
}

export type Modules = { kind: "alone" } | { kind: "modules"; shared: string; modules: Module[] } | { kind: "invalid"; errors: string[] };

/** Files no module may own: the tests, the contracts, the harness and the project's records. */
const RESERVED = /^(tests|contracts|harness|\.claude|\.githooks|\.github|optional)(\/|$)|^[^/]+\.(md|json|sh|lock)$/i;

function section(md: string): string | undefined {
  const text = md.replaceAll("\r\n", "\n").replace(/<!--[\s\S]*?-->/g, "");
  const m = /^## Modules[^\n]*\n/m.exec(text);
  if (!m) return undefined;
  const rest = text.slice(m.index + m[0].length);
  const end = /^## /m.exec(rest);
  return rest.slice(0, end?.index);
}

const paths = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());

/** True when `a` is `b`, or is inside folder `b`. Ignores case, as macOS does. */
function within(a: string, b: string): boolean {
  const x = a.toLowerCase().replace(/\/$/, "");
  const y = b.toLowerCase().replace(/\/$/, "");
  return x === y || x.startsWith(`${y}/`);
}

export function readModules(contractMd: string): Modules {
  const body = section(contractMd)?.trim();
  if (body === undefined || body === "" || /^n\/a\b/i.test(body)) return { kind: "alone" };

  const errors: string[] = [];
  const shared = paths(/^Shared types:(.*)$/m.exec(body)?.[1] ?? "")[0];
  if (!shared) errors.push("add a \"Shared types: `path`\" line; no module owns that file");
  if (!/^```\w*\n[\s\S]*?\S[\s\S]*?^```/m.test(body)) errors.push("add a code block with the exact types, errors and rules between modules");

  const rows = body.split("\n").filter((l) => l.trimStart().startsWith("|")).slice(2);
  const modules: Module[] = rows.map((l) => {
    const cells = l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    return { name: (cells[0] ?? "").replaceAll("`", ""), owns: paths(cells[1] ?? ""), tests: paths(cells[2] ?? "") };
  });
  if (modules.length < 2) errors.push("list at least two modules, or write n/a and build alone");
  if (modules.length > MAX_MODULES) errors.push(`${modules.length} modules is over ${MAX_MODULES}; split the feature instead`);

  const names = new Set<string>();
  const testOwner = new Map<string, string>();
  modules.forEach((m, i) => {
    if (m.name === "") errors.push(`row ${i + 1} has no module name`);
    if (names.has(m.name)) errors.push(`${m.name} appears twice`);
    names.add(m.name);
    if (m.owns.length === 0) errors.push(`${m.name} owns no file; put each path in backticks`);
    if (m.tests.length === 0) errors.push(`${m.name} has no test file; put each path in backticks`);
    for (const p of m.owns) {
      if (p.startsWith("/") || p.split("/").includes("..")) errors.push(`${m.name}: ${p} must be a path inside the project`);
      else if (RESERVED.test(p)) errors.push(`${m.name} can't own ${p}`);
      else if (shared && (within(shared, p) || within(p, shared))) errors.push(`${m.name}: ${p} covers the shared types, ${shared}`);
      for (const other of modules.slice(0, i)) {
        for (const q of other.owns) {
          if (within(p, q)) errors.push(`${other.name} and ${m.name} both own ${p}`);
          else if (within(q, p)) errors.push(`${other.name} and ${m.name} both own ${q}`);
        }
      }
    }
    for (const t of m.tests) {
      if (!isCheckPath(t)) errors.push(`${m.name}: ${t} must be a tests/**/*.test.ts path`);
      const other = testOwner.get(t.toLowerCase());
      if (other !== undefined) errors.push(`${other} and ${m.name} share ${t}`);
      testOwner.set(t.toLowerCase(), m.name);
    }
  });
  return errors.length > 0 ? { kind: "invalid", errors } : { kind: "modules", shared: shared!, modules };
}

function main(argv: string[]): number {
  const id = argv[0];
  if (argv.length !== 1 || !/^F-\d{3}$/.test(id ?? "")) {
    console.error("modules: usage: bun run modules F-003");
    return 1;
  }
  let file: string;
  try {
    file = join(repoRoot(process.cwd()), `contracts/${id}.md`);
  } catch (e) {
    console.error(`modules: ${(e as Error).message}`);
    return 1;
  }
  if (!existsSync(file)) {
    console.error(`modules: contracts/${id}.md doesn't exist yet`);
    return 1;
  }
  const r = readModules(readFileSync(file, "utf8"));
  if (r.kind === "alone") {
    console.log(`build alone: ${id} has no Modules table.`);
    return 0;
  }
  if (r.kind === "invalid") {
    console.error(`modules: ${id}: ${r.errors.length} problem(s)`);
    for (const e of r.errors) console.error(`  - ${e}`);
    return 1;
  }
  console.log(`fan out: ${id}, ${r.modules.length} modules. Shared types: ${r.shared}`);
  for (const m of r.modules) console.log(`  - ${m.name}: owns ${m.owns.join(", ")}; tests ${m.tests.join(", ")}`);
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
