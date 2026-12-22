// Reads a contract's "Hand-off" section: five lines that record where a
// feature stands between sessions. The router and the consistency checks
// route on these lines only, never on prose elsewhere.

export type LineName = "Contract review" | "Built" | "Code review" | "Diff review" | "Owner run";
export const LINE_NAMES: readonly LineName[] = ["Contract review", "Built", "Code review", "Diff review", "Owner run"];

export type LineState =
  | { kind: "empty" }
  | { kind: "na" }
  | { kind: "none"; date: string }
  | { kind: "findings"; date: string; text: string }
  | { kind: "built"; date: string }
  | { kind: "passed"; date: string; note: string }
  | { kind: "failed"; date: string; note: string };

export type Handoff = Record<LineName, LineState>;

/** A verify step in features.json that only the owner runs starts with this. */
export const OWNER_PREFIX = "Owner only";

const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
const HEADING = /^## Hand-off[^\n]*\n/m;
const LINE_START = new RegExp(`^- (${LINE_NAMES.join("|")}):`, "gm");

function normalize(md: string): string {
  return md.replaceAll("\r\n", "\n");
}

/** Where the Hand-off section's body starts and ends in normalized text. */
function sectionBounds(md: string): { start: number; end: number } | undefined {
  const m = HEADING.exec(md);
  if (!m) return undefined;
  const start = m.index + m[0].length;
  const next = /^## /m.exec(md.slice(start));
  return { start, end: next ? start + next.index : md.length };
}

interface RawLine {
  name: LineName;
  valueStart: number; // offset of the value (after the colon) in the section
  valueEnd: number;
}

function rawLines(section: string): RawLine[] {
  const starts: { name: LineName; at: number; valueStart: number }[] = [];
  for (const m of section.matchAll(LINE_START)) {
    starts.push({ name: m[1] as LineName, at: m.index, valueStart: m.index + m[0].length });
  }
  return starts.map((s, i) => ({
    name: s.name,
    valueStart: s.valueStart,
    valueEnd: i + 1 < starts.length ? starts[i + 1]!.at : section.length,
  }));
}

function classify(name: LineName, raw: string): LineState | undefined {
  const value = raw.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (value === "") return { kind: "empty" };
  const first = value.split("\n")[0]!.trim();
  if (/^n\/a$/i.test(first)) return name === "Built" || name === "Code review" ? undefined : { kind: "na" };
  const dated = new RegExp(`^(${DATE})\\b`).exec(first);
  if (!dated) return undefined;
  const date = dated[1]!;
  if (name === "Built") return first === date ? { kind: "built", date } : undefined;
  if (name === "Owner run") {
    const m = new RegExp(`^${DATE}, (passed|failed)\\b,?\\s*(.*)$`).exec(first);
    if (!m) return undefined;
    return { kind: m[1] as "passed" | "failed", date, note: m[2]!.trim() };
  }
  if (new RegExp(`^${DATE}, none\\.?$`, "i").test(first)) return { kind: "none", date };
  // Findings only in the form the Critic prompt asks for; anything else is unreadable, never a guess.
  if (new RegExp(`^${DATE}, fails\\b`, "i").test(first)) return { kind: "findings", date, text: value };
  return undefined;
}

export function parseHandoff(contractMd: string): { handoff: Handoff } | { error: string } {
  const md = normalize(contractMd);
  const bounds = sectionBounds(md);
  if (!bounds) {
    if (/^## Critic review/m.test(md)) {
      return { error: "old Critic review section; convert it to Hand-off (contracts/_TEMPLATE.md)" };
    }
    return { error: "no Hand-off section (contracts/_TEMPLATE.md has one)" };
  }
  const section = md.slice(bounds.start, bounds.end);
  const found = rawLines(section);
  const out: Partial<Handoff> = {};
  for (const name of LINE_NAMES) {
    const matches = found.filter((l) => l.name === name);
    if (matches.length === 0) return { error: `${name} line is missing from Hand-off` };
    if (matches.length > 1) return { error: `${name} line appears ${matches.length} times in Hand-off` };
    const l = matches[0]!;
    const raw = section.slice(l.valueStart, l.valueEnd);
    const state = classify(name, raw);
    if (!state) return { error: `${name} line can't be read: ${raw.trim().split("\n")[0]!.slice(0, 60)}` };
    out[name] = state;
  }
  return { handoff: out as Handoff };
}

/** Problems with lines that don't fit the feature's risk and owner steps. */
export function fitErrors(h: Handoff, risk: "standard" | "high", hasOwnerSteps: boolean): string[] {
  const errors: string[] = [];
  for (const name of ["Contract review", "Diff review"] as const) {
    const na = h[name].kind === "na";
    if (risk === "standard" && !na) errors.push(`${name} must be n/a on a standard-risk feature`);
    if (risk === "high" && na) errors.push(`${name} can't be n/a on a high-risk feature`);
  }
  const ownerNa = h["Owner run"].kind === "na";
  if (hasOwnerSteps && ownerNa) errors.push(`Owner run can't be n/a: a verify step starts "${OWNER_PREFIX}"`);
  if (!hasOwnerSteps && !ownerNa) errors.push(`Owner run must be n/a: no verify step starts "${OWNER_PREFIX}"`);
  return errors;
}

/** Sections a session adds while findings still stand. They change nothing the contract promises. */
const SIDE_SECTIONS = /^## (?:Notes for the next session|Stuck)\b[^\n]*\n(?:(?!## )[^\n]*(?:\n|$))*/gm;

/** What the contract promises: everything but the Hand-off body and the side sections. For comparing versions. */
export function bodyWithoutHandoff(contractMd: string): string {
  const md = normalize(contractMd);
  const b = sectionBounds(md);
  return (b ? md.slice(0, b.start) + md.slice(b.end) : md).replace(SIDE_SECTIONS, "").trimEnd();
}

/** Replace one Hand-off line's value (and anything continuing it). Keeps the rest byte for byte, line endings included. */
export function setLine(contractMd: string, line: LineName, value: string): string {
  // Works on the raw text: the patterns tolerate a CR before each LF, so a
  // file with mixed endings keeps every other line exactly as it was.
  const b = sectionBounds(contractMd);
  if (!b) throw new Error("no Hand-off section");
  const section = contractMd.slice(b.start, b.end);
  const l = rawLines(section).find((r) => r.name === line);
  if (!l) throw new Error(`${line} line is missing from Hand-off`);
  const old = section.slice(l.valueStart, l.valueEnd);
  // Keep the line ending and the blank lines that separate this line from whatever follows.
  const trailing = /(?:\r?\n)*$/.exec(old)![0] || "\n";
  const replaced = (value === "" ? "" : ` ${value}`) + trailing;
  return contractMd.slice(0, b.start + l.valueStart) + replaced + contractMd.slice(b.start + l.valueEnd);
}

const words = (s: string) => s.replace(/<!--[\s\S]*?-->/g, " ").replace(/\s+/g, " ").trim();

/** The contract's Outcome must be the feature's, word for word. Line breaks don't count. */
export function outcomeError(contractMd: string, outcome: string): string | undefined {
  const md = normalize(contractMd);
  const m = /^## Outcome[^\n]*\n/m.exec(md);
  if (!m) return "the contract has no Outcome section; copy it from features.json, word for word";
  const rest = md.slice(m.index + m[0].length);
  const mine = words(rest.slice(0, /^## /m.exec(rest)?.index));
  if (mine === words(outcome)) return undefined;
  const short = (s: string) => (s.length > 160 ? `${s.slice(0, 157)}...` : s);
  return `the contract's Outcome doesn't match features.json. Contract: "${short(mine)}" features.json: "${short(words(outcome))}"`;
}
