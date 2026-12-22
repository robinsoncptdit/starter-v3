#!/usr/bin/env bun
// Stop hook. Claude can't end a turn while `bun run check` fails.
//
// It blocks a failing stop MAX_BLOCKS times in a row, then lets the turn end,
// so a check that can't pass never traps the session. It keeps its own count:
// stop_hook_active is true whenever any Stop hook continued the turn, and
// /goal is one, so reading that flag as "already tried" would switch the gate
// off for most of a goal run.
//
// While agents or a workflow run in the background, the turn is paused, not
// over, and half-built work is expected to fail. The gate waits; Claude's turn
// starts again when they finish, and the stop after that is checked.
//
// When the turn may end, it shows what happens next as a systemMessage.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { firstFailure } from "./guards";

const MAX_BLOCKS = 2;
const WAIT_FOR = new Set(["subagent", "workflow"]);

interface StopInput {
  session_id?: unknown;
  stop_hook_active?: unknown;
  background_tasks?: unknown;
}

const root = join(import.meta.dir, "..");

function say(systemMessage: string): void {
  console.log(JSON.stringify({ systemMessage }));
}

function running(input: StopInput): number {
  if (!Array.isArray(input.background_tasks)) return 0;
  return input.background_tasks.filter((t: { type?: unknown } | null) => WAIT_FOR.has(String(t?.type))).length;
}

/** One small file per session inside .git, so nothing shows up in the working tree. */
function countFile(input: StopInput): string | undefined {
  const r = Bun.spawnSync(["git", "rev-parse", "--git-path", "harness-stop-gate"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const dir = r.stdout.toString().trim();
  if (r.exitCode !== 0 || dir === "") return undefined;
  const session = String(input.session_id ?? "none").replace(/[^\w-]/g, "_").slice(0, 80);
  return join(resolve(root, dir), session);
}

function readCount(file: string | undefined): number | undefined {
  if (!file) return undefined;
  try {
    const n = Number(readFileSync(file, "utf8"));
    return Number.isInteger(n) && n >= 0 ? n : 0;
  } catch (e) {
    // No file yet means no blocks. Anything else means the count can't be kept.
    return (e as { code?: string }).code === "ENOENT" ? 0 : undefined;
  }
}

function writeCount(file: string | undefined, n: number): void {
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, String(n));
  } catch {
    // readCount reports it on the next stop.
  }
}

function clearCount(file: string | undefined): void {
  if (!file) return;
  try {
    rmSync(file, { force: true });
  } catch {
    // Nothing was written there.
  }
}

async function main(): Promise<number> {
  let input: StopInput = {};
  try {
    input = (JSON.parse(await Bun.stdin.text()) as StopInput | null) ?? {};
  } catch {
    // No or malformed input: treat as a first attempt.
  }

  const waiting = running(input);
  if (waiting > 0) {
    say(`Stop gate: ${waiting} background agent${waiting === 1 ? " is" : "s are"} still running. The check runs when the work is back.`);
    return 0;
  }

  const file = countFile(input);
  const continued = input.stop_hook_active === true;
  const failure = firstFailure(root);
  if (failure !== undefined) {
    // With no way to count, fall back to one block per turn.
    const blocks = continued ? (readCount(file) ?? MAX_BLOCKS) : 0;
    if (blocks < MAX_BLOCKS) {
      writeCount(file, blocks + 1);
      console.error(
        "`bun run check` fails. Fix it before stopping. If it cannot pass this session, say so plainly in your reply and in PROGRESS.md, with the failing command.\n\n" +
          failure,
      );
      return 2;
    }
    clearCount(file);
    say(`\`bun run check\` still fails after ${MAX_BLOCKS} tries. The turn was allowed to end; the work isn't done.`);
    return 0;
  }
  clearCount(file);

  // The next step, for the person watching. A refusal is shown as it is.
  const next = Bun.spawnSync(["bun", join(import.meta.dir, "next.ts"), "--brief"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const message = `${next.stdout.toString()}${next.stderr.toString()}`.trim();
  if (message !== "") say(message);
  return 0;
}

process.exit(await main());
