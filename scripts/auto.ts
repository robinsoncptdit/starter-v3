#!/usr/bin/env bun
// Runs the project from one command, in your own terminal.
//
//   bun run auto                     build until something needs you
//   bun run auto --feature F-003     stop when that feature is finished
//   bun run auto --sessions 30       allow more than 10 sessions
//   bun run auto --budget 5          cap each session's estimated cost, in dollars
//   bun run auto --dry-run           say what it would start
//
// Claude can't clear its own context, so every logical break gets a new
// session instead: a new feature, a hand-off to the critic, and the way back.
// Each Build session is a /goal; each critic session is its usual prompt. That
// also keeps the critic independent, since it never saw the build.
//
// A session's own word and exit code decide nothing (a /goal that never ran
// still exits 0). After each one this reads git, the check and the router, and
// it stops for you when they don't show progress. Rerun it to carry on.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { dirtyFiles } from "./done";
import { firstFailure } from "./guards";
import { parseHandoff, type LineName } from "./handoff";
import { beforeLock, render } from "./next";
import { hasCommits, loadContract, loadContracts, loadFeatures, repoRoot } from "./repo";
import { route } from "./route";

const MAX_FAILED_REVIEWS = 3;
/** Files in the harness manifest that a project is meant to change. */
const PROJECT_OWNED = new Set([".gitattributes", "CLAUDE.md", "README.md", "init.sh", "package.json", "tsconfig.json"]);

interface Options {
  feature?: string;
  sessions: number;
  budget?: number;
  dryRun: boolean;
  quiet: boolean;
}

export function parseArgs(argv: string[]): Options | string {
  const o: Options = { sessions: 10, dryRun: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = argv[i + 1];
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--quiet") o.quiet = true;
    else if (a === "--feature") {
      if (!/^F-\d{3}$/.test(value ?? "")) return "--feature needs an id such as F-003";
      o.feature = value;
      i++;
    } else if (a === "--sessions") {
      o.sessions = Number(value);
      if (!Number.isInteger(o.sessions) || o.sessions < 1) return "--sessions needs a whole number, 1 or more";
      i++;
    } else if (a === "--budget") {
      o.budget = Number(value);
      if (!(o.budget > 0)) return "--budget needs a dollar amount";
      i++;
    } else return `unknown argument ${a}`;
  }
  return o;
}

type Now =
  | { kind: "interview" | "lock" | "refused" | "waiting" | "done"; line: string }
  | { kind: "build" | "critic"; id: string; line: string; key: string; label: string; prompt: string };

/** What the router says comes next, with the prompt for it. */
function look(root: string): Now {
  try {
    const promptsMd = readFileSync(join(root, "PROMPTS.md"), "utf8");
    const features = loadFeatures(root);
    const early = beforeLock(root, promptsMd, false);
    if (early) return { kind: early.prompt === undefined ? "lock" : "interview", line: early.stdout.split("\n")[0] || early.stderr.trim() };
    const d = route(features, loadContracts(root, features));
    const r = render(d, promptsMd, true);
    const line = r.stdout.split("\n---\n")[0]!.trim();
    if (r.code !== 0) return { kind: "refused", line: `${line}\n${r.stderr.trim()}`.trim() };
    if ("refuse" in d) return { kind: "refused", line: d.refuse };
    if (d.done) return { kind: "done", line };
    if (!d.next || r.prompt === undefined) return { kind: "waiting", line };
    const what = d.next.kind === "build" ? d.next.step : `critic ${d.next.stage} building`;
    return { kind: d.next.kind, id: d.next.id, line, key: `${d.next.id} ${what}`, label: `${d.next.id}: ${what}`, prompt: r.prompt };
  } catch (e) {
    return { kind: "refused", line: (e as Error).message };
  }
}

function git(root: string, ...args: string[]): string {
  return Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();
}

interface Ended {
  sessionId: string;
  said: string;
  cost: number;
  /** Set when the session couldn't run the way this needs. */
  broken?: string;
}

let child: ReturnType<typeof Bun.spawn> | undefined;

/** One fresh, unattended Claude Code session. */
async function session(root: string, now: Extract<Now, { prompt: string }>, o: Options): Promise<Ended> {
  const sessionId = crypto.randomUUID();
  const out: Ended = { sessionId, said: "", cost: 0 };
  const proc = Bun.spawn(
    [
      "claude", "-p", now.prompt,
      "--permission-mode", "auto",
      "--output-format", "stream-json", "--verbose",
      "--session-id", sessionId,
      "--name", now.label,
      ...(o.budget ? ["--max-budget-usd", String(o.budget)] : []),
    ],
    {
      cwd: root,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // An unattended run drops background agents after ten idle minutes. Give them an hour.
      env: { ...process.env, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "3600000" },
    },
  );
  child = proc;
  const abandon = (why: string) => {
    out.broken ??= why;
    proc.kill();
  };

  const events = (async () => {
    for await (const line of lines(proc.stdout)) {
      let e: Record<string, any>;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (e.type === "system" && e.subtype === "init" && e.permissionMode !== "auto") {
        abandon(`Claude Code started in ${e.permissionMode} mode, not auto mode, so it would be refused most commands. Run \`claude\` here and check that auto mode is available.`);
      } else if (e.type === "assistant" && !e.parent_tool_use_id) {
        for (const c of e.message?.content ?? []) {
          if (c.type === "text" && c.text.trim()) show(o, c.text);
          if (c.type === "tool_use" && /^(Agent|Task)$/.test(c.name)) show(o, `sends ${c.input?.subagent_type ?? "an agent"}: ${c.input?.description ?? ""}`);
        }
      } else if (e.type === "result") {
        // Background agents can start more turns, so keep the last one.
        if (typeof e.result === "string" && e.result.trim()) out.said = e.result.trim();
        if (typeof e.total_cost_usd === "number") out.cost = e.total_cost_usd;
      }
    }
  })();
  let errors = "";
  const complaints = (async () => {
    for await (const line of lines(proc.stderr)) {
      errors += `${line}\n`;
      if (/not trusted/i.test(line)) {
        abandon("Claude Code doesn't trust this folder yet, so the hooks wouldn't run. Run `claude` here once, accept the trust prompt, then try again.");
      }
    }
  })();
  await Promise.all([events, complaints]);
  await proc.exited;
  child = undefined;
  if (out.said === "") out.said = errors.trim().split("\n").slice(-5).join("\n");
  return out;
}

async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(chunk, { stream: true });
    const parts = rest.split("\n");
    rest = parts.pop()!;
    yield* parts;
  }
  if (rest) yield rest;
}

function show(o: Options, text: string): void {
  if (o.quiet) return;
  const first = text.trim().split("\n")[0]!;
  console.log(`  ${new Date().toTimeString().slice(0, 5)}  ${first.length > 140 ? `${first.slice(0, 137)}...` : first}`);
}

/** How many separate times this review came back with findings. */
function failedReviews(root: string, id: string, line: LineName): number {
  let count = 0;
  let last = "";
  for (const v of [...loadContract(root, id).history()].reverse()) {
    const p = parseHandoff(v.text);
    const s = "handoff" in p ? p.handoff[line] : undefined;
    const text = s?.kind === "findings" ? s.text : "";
    if (text !== "" && text !== last) count++;
    last = text;
  }
  return count;
}

function codeReviewClean(root: string, id: string): boolean {
  const p = parseHandoff(loadContract(root, id).text ?? "");
  return "handoff" in p && p.handoff["Code review"].kind === "none";
}

function firstFeaturePasses(root: string): boolean {
  return loadFeatures(root).find((f) => f.id === "F-001")?.passes === true;
}

/** Whether /run-skill-generator has recorded how to start the app. Only a person can start that command. */
function hasLaunchRecipe(root: string): boolean {
  const dir = join(root, ".claude/skills");
  return existsSync(dir) && readdirSync(dir).some((d) => d.startsWith("run-"));
}

/** Why the run can't go on after this session, or undefined when it can. */
function problem(root: string, before: string, now: Extract<Now, { prompt: string }>, ended: Ended, repeats: number): string | undefined {
  if (ended.broken) return ended.broken;
  if (/^\/goal can't run/.test(ended.said)) return ended.said;

  const dirty = dirtyFiles(root);
  if (dirty.length > 0) return `The session left work uncommitted: ${dirty.slice(0, 10).join(", ")}.`;

  const changed = git(root, "diff", "--name-only", "--no-renames", before, "HEAD").split("\n").filter(Boolean);
  if (now.kind === "critic") {
    const extra = changed.filter((f) => f !== `contracts/${now.id}.md`);
    if (extra.length > 0) return `The critic changed more than its contract: ${extra.join(", ")}. Review those commits.`;
  }
  const manifest = JSON.parse(readFileSync(join(root, "harness/manifest.json"), "utf8")) as { files: string[] };
  const guarded = new Set(["BRIEF.md", ...manifest.files.filter((f) => !PROJECT_OWNED.has(f))]);
  const touched = changed.filter((f) => guarded.has(f));
  if (touched.length > 0) return `The session changed files only you change: ${touched.join(", ")}. Review those commits.`;

  const failure = firstFailure(root);
  if (failure !== undefined) return `\`bun run check\` fails:\n${failure}`;

  const line = now.kind === "build" ? "Code review" : now.key.includes("before") ? "Contract review" : "Diff review";
  if (now.kind === "critic" || !codeReviewClean(root, now.id)) {
    if (failedReviews(root, now.id, line) >= MAX_FAILED_REVIEWS) {
      return `${now.id}'s ${line.toLowerCase()} has failed ${MAX_FAILED_REVIEWS} times. Read the findings in contracts/${now.id}.md before it goes round again.`;
    }
  }
  const next = look(root);
  if (!("key" in next) || next.key !== now.key) return undefined;
  // Same step again. Real work with more to do earns one more session.
  const real = changed.some((f) => f !== "PROGRESS.md" && f !== "DECISIONS.md");
  return real && repeats < 1 && now.kind === "build" ? undefined : `${now.label} is still the next step, so the session didn't finish it.`;
}

function takeLock(file: string): boolean {
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(file, "wx");
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch {
      const pid = Number(readFileSync(file, "utf8"));
      try {
        process.kill(pid, 0);
        return false;
      } catch (e) {
        if ((e as { code?: string }).code === "EPERM") return false;
        rmSync(file, { force: true });
      }
    }
  }
  return false;
}

/** The two steps before building need a person, so they happen in this terminal. */
async function withChuck(root: string, now: Now): Promise<string | undefined> {
  if (now.kind === "interview") {
    console.log("Opening the interview. Leave Claude Code with /exit when it's done.\n");
    await Bun.spawn(["claude", "/next"], { cwd: root, stdio: ["inherit", "inherit", "inherit"] }).exited;
    return look(root).kind === "interview" ? "BRIEF.md still isn't finished. Run this again to go on with the interview." : undefined;
  }
  console.log("BRIEF.md is finished. These are the features:\n");
  for (const f of loadFeatures(root)) console.log(`  ${f.id}  ${f.risk.padEnd(8)}  ${f.title}\n        ${f.outcome}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question("\nHave you read BRIEF.md and this list, and are they right? Lock and start building? (y/n) ");
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) return "The list stays unlocked. Change BRIEF.md or features.json, then run this again.";
  const file = join(root, "features.json");
  writeFileSync(file, readFileSync(file, "utf8").replace(/("locked"\s*:\s*)false/, "$1true"));
  const mine = ["BRIEF.md", "features.json", "CLAUDE.md", "DECISIONS.md", "PROGRESS.md"].filter((f) => existsSync(join(root, f)));
  Bun.spawnSync(["git", "add", "--", ...mine], { cwd: root });
  const c = Bun.spawnSync(["git", "commit", "-m", "Lock the feature list", "--", ...mine], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return c.exitCode === 0 ? undefined : `The lock wasn't committed:\n${c.stdout.toString()}${c.stderr.toString()}`.trim();
}

function tell(o: Options, text: string): void {
  if (o.quiet || !process.stdout.isTTY) return;
  process.stdout.write("\x07");
  if (process.platform !== "darwin") return;
  const words = text.split("\n")[0]!.slice(0, 180).replace(/["\\]/g, " ");
  Bun.spawnSync(["osascript", "-e", `display notification "${words}" with title "bun run auto"`], { stdout: "ignore", stderr: "ignore" });
}

async function run(root: string, o: Options): Promise<number> {
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true;
  const history: string[] = [];
  let cost = 0;
  let lastKey = "";
  let repeats = 0;
  let startedBeforeF001 = false;
  const stop = (code: number, why: string): number => {
    if (history.length > 0) {
      console.log(`\nSessions (${history.length}), about $${cost.toFixed(2)} at API prices:`);
      for (const h of history) console.log(`  ${h}`);
    }
    console.log(`\n${code === 0 ? "" : "Stopped. "}${why}`);
    if (startedBeforeF001 && firstFeaturePasses(root) && !hasLaunchRecipe(root)) {
      console.log("\nF-001 passes, so there's an app to start. To save each later session from working out how, open `claude` here and type /run-skill-generator once, then commit what it writes.");
    }
    tell(o, why);
    return code;
  };

  for (;;) {
    const now = look(root);
    if (o.feature && loadFeatures(root).find((f) => f.id === o.feature)?.passes) return stop(0, `${o.feature} is finished.`);
    if (now.kind === "interview" || now.kind === "lock") {
      if (o.dryRun) return stop(0, now.line);
      if (!terminal) return stop(1, `${now.line} Run this in your own terminal to do that here.`);
      const why = await withChuck(root, now);
      if (why) return stop(1, why);
      continue;
    }
    if (now.kind === "refused") return stop(1, now.line);
    if (now.kind === "waiting" || now.kind === "done") return stop(0, now.line);
    if (!("prompt" in now)) return stop(1, "The router gave no prompt.");
    if (o.feature && now.id !== o.feature) return stop(0, `${o.feature} can't go further on its own. ${now.line}`);
    if (o.dryRun) return stop(0, `Would start a fresh session. ${now.line}`);

    const dirty = dirtyFiles(root);
    if (dirty.length > 0) return stop(1, `Commit or put away your own changes first: ${dirty.slice(0, 10).join(", ")}.`);
    if (history.length >= o.sessions) return stop(1, `That's the limit of ${o.sessions} session(s). Run it again to carry on, or raise it with --sessions. ${now.line}`);

    repeats = now.key === lastKey ? repeats + 1 : 0;
    lastKey = now.key;
    const before = git(root, "rev-parse", "HEAD");
    startedBeforeF001 ||= !firstFeaturePasses(root);
    const started = Date.now();
    console.log(`\nFresh session ${history.length + 1}: ${now.label}`);
    const ended = await session(root, now, o);
    cost += ended.cost;
    history.push(`${now.label}, ${Math.max(1, Math.round((Date.now() - started) / 60_000))} min, claude --resume ${ended.sessionId}`);
    const why = problem(root, before, now, ended, repeats);
    if (why) return stop(1, ended.broken || why === ended.said ? why : `${why}\n\nIts last words:\n${ended.said}`);
  }
}

async function main(argv: string[]): Promise<number> {
  const o = parseArgs(argv);
  if (typeof o === "string") {
    console.error(`auto: ${o}`);
    return 1;
  }
  if (process.env.CLAUDECODE) {
    console.error("auto: refused inside Claude Code. Chuck runs this in his own terminal.");
    return 1;
  }
  let root: string;
  try {
    root = repoRoot(process.cwd());
    if (!hasCommits(root)) throw new Error("the repository has no commits yet");
  } catch (e) {
    console.error(`auto: ${(e as Error).message}`);
    return 1;
  }
  if (!Bun.which("claude")) {
    console.error("auto: the claude command isn't on PATH");
    return 1;
  }
  const lock = resolve(root, git(root, "rev-parse", "--git-path", "harness-auto.lock"));
  if (!takeLock(lock)) {
    console.error("auto: another run is already running in this project");
    return 1;
  }
  const release = () => rmSync(lock, { force: true });
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
    process.on(signal, () => {
      child?.kill();
      release();
      console.log("\nStopped by you. Check `git status`, then run it again to carry on.");
      process.exit(code);
    });
  }
  // Keep a Mac awake while this runs. Closing the lid still puts it to sleep.
  if (process.platform === "darwin" && !o.dryRun) Bun.spawn(["caffeinate", "-i", "-w", String(process.pid)], { stdio: ["ignore", "ignore", "ignore"] }).unref();
  try {
    return await run(root, o);
  } finally {
    release();
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
