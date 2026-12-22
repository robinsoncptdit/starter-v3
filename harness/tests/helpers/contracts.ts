// In-memory features and contract snapshots for router tests.

import type { Feature } from "../../../scripts/check-features";
import type { LineName } from "../../../scripts/handoff";
import type { ContractSnapshot } from "../../../scripts/route";

export function feature(id: string, over: Partial<Feature> = {}): Feature {
  return {
    id,
    title: id,
    outcome: "It works.",
    verify: ["Run it."],
    checks: [],
    risk: "high",
    depends_on: [],
    passes: false,
    ...over,
  };
}

export function contractText(lines: Partial<Record<LineName, string>> = {}, body = "It works."): string {
  const v = (n: LineName) => (lines[n] === undefined ? "" : ` ${lines[n]}`);
  return (
    `# contract\n\n## Outcome\n\n${body}\n\n## Hand-off\n\n` +
    `- Contract review:${v("Contract review")}\n- Built:${v("Built")}\n` +
    `- Code review:${v("Code review")}\n- Diff review:${v("Diff review")}\n- Owner run:${v("Owner run")}\n`
  );
}

/** A committed contract whose history is `texts`, oldest first. */
export function snap(texts: string[], over: Partial<ContractSnapshot> = {}): ContractSnapshot {
  const versions = texts.map((text, i) => ({ commit: `c${i}`, text })).reverse();
  return { exists: true, dirty: false, text: texts.at(-1), head: versions[0], history: () => versions, parentOfFirst: "p0", ...over };
}

