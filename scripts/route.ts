// Decides what happens next from features.json, the contracts' Hand-off
// lines and git history. Pure: the caller loads the files (scripts/repo.ts).

import type { Feature } from "./check-features";
import { bodyWithoutHandoff, fitErrors, OWNER_PREFIX, parseHandoff, type Handoff } from "./handoff";

export interface Version {
  commit: string;
  text: string;
}

export interface ContractSnapshot {
  exists: boolean;
  /** Uncommitted or untracked changes to the contract file. */
  dirty: boolean;
  /** Working-tree text, when the file exists. */
  text?: string;
  /** The last committed version, when there is one. */
  head?: Version;
  /** Committed history of the file, newest first (head included). Loaded on first call: only a line holding
   *  findings, or the feature the router decides on, needs it. */
  history: () => Version[];
  /** Parent of the oldest version's commit; undefined when that commit is the root. */
  parentOfFirst?: string;
}

export const BUILD_STEPS = ["write-contract", "revise-contract", "build", "fix-diff", "fix-owner", "finish"] as const;
export type BuildStep = (typeof BUILD_STEPS)[number];

export type Next =
  | { kind: "build"; id: string; step: BuildStep }
  | { kind: "critic"; id: string; stage: "before" | "after"; since: string };

export interface Waiting {
  id: string;
  steps: string[];
}

export type Decision = { waiting: Waiting[]; next?: Next; done?: true } | { refuse: string; waiting?: Waiting[] };

export function ownerSteps(f: Feature): string[] {
  return f.verify.filter((v) => v.startsWith(OWNER_PREFIX));
}

/** The commit where Contract review first read "none", oldest first. */
function firstReviewedCommit(versions: Version[]): string | undefined {
  for (const v of [...versions].reverse()) {
    const p = parseHandoff(v.text);
    if ("handoff" in p && p.handoff["Contract review"].kind === "none") return v.commit;
  }
  return undefined;
}

export type Step = { next: Next } | { wait: Waiting } | { refuse: string };

/** One feature's own next step, whatever else is ready. */
export function stepFor(f: Feature, c: ContractSnapshot | undefined): Step {
  const id = f.id;
  if (!c?.exists) return { next: { kind: "build", id, step: "write-contract" } };
  if (c.dirty) return { refuse: `${id}: contracts/${id}.md has uncommitted changes; commit or discard them first` };
  const parsed = parseHandoff(c.text ?? "");
  if ("error" in parsed) return { refuse: `${id}: ${parsed.error}` };
  const h: Handoff = parsed.handoff;
  const owner = ownerSteps(f);
  const misfit = fitErrors(h, f.risk, owner.length > 0);
  if (misfit.length > 0) return { refuse: `${id}: ${misfit[0]}` };

  const high = f.risk === "high";
  if (high && h["Contract review"].kind === "empty") {
    if (c.parentOfFirst === undefined) {
      return { refuse: `${id}: the contract was added in the repo's first commit; there is no earlier commit to diff from` };
    }
    return { next: { kind: "critic", id, stage: "before", since: c.parentOfFirst } };
  }
  if (h["Contract review"].kind === "findings") return { next: { kind: "build", id, step: "revise-contract" } };
  if (h.Built.kind === "empty") return { next: { kind: "build", id, step: "build" } };
  if (high && h["Diff review"].kind === "empty") {
    const since = firstReviewedCommit(c.history());
    if (since === undefined) return { refuse: `${id}: no commit of contracts/${id}.md records a contract review of "none"` };
    return { next: { kind: "critic", id, stage: "after", since } };
  }
  if (h["Diff review"].kind === "findings") return { next: { kind: "build", id, step: "fix-diff" } };
  if (owner.length > 0 && h["Owner run"].kind === "empty") return { wait: { id, steps: owner } };
  if (h["Owner run"].kind === "failed") return { next: { kind: "build", id, step: "fix-owner" } };
  return { next: { kind: "build", id, step: "finish" } };
}

export function route(features: Feature[], contracts: Map<string, ContractSnapshot>): Decision {
  const passing = new Set(features.filter((f) => f.passes).map((f) => f.id));
  if (passing.size === features.length) return { waiting: [], done: true };
  const waiting: Waiting[] = [];
  const ready = features
    .filter((f) => !f.passes && f.depends_on.every((d) => passing.has(d)))
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const f of ready) {
    const s = stepFor(f, contracts.get(f.id));
    if ("refuse" in s) return waiting.length > 0 ? { refuse: s.refuse, waiting } : s;
    if ("wait" in s) {
      waiting.push(s.wait);
      continue;
    }
    return { waiting, next: s.next };
  }
  return { waiting };
}

const FINDING_LINES = ["Contract review", "Diff review", "Owner run"] as const;

function holdsFindings(h: Handoff, name: (typeof FINDING_LINES)[number]): boolean {
  const k = h[name].kind;
  return k === "findings" || k === "failed";
}

function lineText(text: string, name: string): string | undefined {
  const p = parseHandoff(text);
  if ("error" in p) return undefined;
  return JSON.stringify(p.handoff[name as keyof Handoff]);
}

/**
 * States that are wrong at any moment. Reads committed contracts only, so a
 * contract being written mid-session never trips them between turns.
 */
export function consistency(features: Feature[], contracts: Map<string, ContractSnapshot>): string[] {
  const errors: string[] = [];
  for (const f of [...features].sort((a, b) => a.id.localeCompare(b.id))) {
    const c = contracts.get(f.id);
    if (!c?.exists) {
      if (f.passes) errors.push(`${f.id}: passes but has no contract`);
      continue;
    }
    const head = c.head;
    if (!head) continue;
    const parsed = parseHandoff(head.text);
    if ("error" in parsed) {
      const legacy = /^## Critic review/m.test(head.text);
      if (!(f.passes && legacy)) errors.push(`${f.id}: ${parsed.error}`);
      continue;
    }
    const h = parsed.handoff;
    const owner = ownerSteps(f);
    for (const e of fitErrors(h, f.risk, owner.length > 0)) errors.push(`${f.id}: ${e}`);

    for (const name of FINDING_LINES) {
      if (!holdsFindings(h, name)) continue;
      const value = lineText(head.text, name);
      let writtenAt = head;
      for (const v of c.history().slice(1)) {
        if (lineText(v.text, name) !== value) break;
        writtenAt = v;
      }
      if (bodyWithoutHandoff(writtenAt.text) !== bodyWithoutHandoff(head.text)) {
        errors.push(`${f.id}: the contract changed after the ${name} findings were written, but the line still holds them; clear it`);
      }
    }

    if (f.passes) {
      if (f.risk === "high" && h["Diff review"].kind !== "none") errors.push(`${f.id}: passes but its diff review isn't "none"`);
      if (owner.length > 0 && h["Owner run"].kind !== "passed") {
        errors.push(`${f.id}: passes but Chuck's owner run isn't recorded as passed`);
      }
    }
  }
  return errors;
}
