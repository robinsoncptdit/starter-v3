#!/usr/bin/env bun
// Stands in for the `claude` command in auto.test.ts. It plays a session that
// does what its prompt asks, or misbehaves the way FAKE says, and prints the
// events the real command prints with --output-format stream-json.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setLine } from "../../../scripts/handoff";

const argv = process.argv.slice(2);
const flag = (name: string) => argv[argv.indexOf(name) + 1] ?? "";
const prompt = flag("-p");
const mode = process.env.FAKE ?? "";
const log = process.env.FAKE_LOG!;
appendFileSync(log, `${JSON.stringify({ prompt, argv, wait: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS })}\n`);

// `claude "/next"` opens the interview in the terminal.
if (argv[0] === "/next") {
  writeFileSync("BRIEF.md", process.env.FAKE_BRIEF!);
  process.exit(0);
}

const emit = (o: object) => console.log(JSON.stringify(o));
const say = (text: string) => emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text }] } });
const finish = (result: string): never => {
  emit({ type: "result", subtype: "success", is_error: false, result, total_cost_usd: 0.5, permission_denials: [] });
  process.exit(0);
};
const commit = (msg: string) => {
  Bun.spawnSync(["git", "add", "-A"]);
  Bun.spawnSync(["git", "commit", "-q", "-m", msg]);
};

if (mode === "untrusted") console.error("This folder is not trusted, so these settings in its .claude files are ignored: hooks");
emit({ type: "system", subtype: "init", permissionMode: mode === "manual" ? "default" : "auto", session_id: flag("--session-id") });
if (mode === "untrusted" || mode === "manual") {
  await Bun.sleep(150_000);
  finish("should have been stopped");
}
if (mode === "goal-refused") finish("/goal can't run yet: hooks are off.");

const id = /F-\d{3}/.exec(prompt)![0];
mkdirSync("contracts", { recursive: true });
const file = join("contracts", `${id}.md`);
const list = JSON.parse(readFileSync("features.json", "utf8")) as { features: { id: string; outcome: string; risk: string; verify: string[]; passes: boolean; checks: string[] }[] };
const f = list.features.find((x) => x.id === id)!;
const set = (line: "Contract review" | "Built" | "Code review" | "Diff review", value: string) =>
  writeFileSync(file, setLine(readFileSync(file, "utf8"), line, value));

if (prompt.startsWith("You're reviewing")) {
  const before = prompt.includes("Is the contract complete?");
  const line = before ? "Contract review" : "Diff review";
  const fails = mode === "critic-always-fails";
  set(line, fails ? `2026-12-22, fails.\n  1. finding ${readFileSync(log, "utf8").split("\n").length}` : "2026-12-22, none");
  if (mode === "critic-edits-code") writeFileSync("src.ts", "// touched\n");
  commit(`${id}: ${before ? "contract" : "diff"} review, ${fails ? "fails" : "none"}`);
  finish("reviewed");
}

say(`Working on ${id}.\nMore detail.`);
if (mode === "stuck") {
  writeFileSync("DECISIONS.md", "# Decisions\n\n| ID |\n|---|\n| who pays? |\n");
  commit("question");
  finish("BRIEF.md says no fees. Chuck has to decide.");
}
if (mode === "dirty") {
  writeFileSync("half-done.ts", "");
  finish("ran out of turns");
}
if (mode === "edits-brief") writeFileSync("BRIEF.md", "changed\n");

const high = f.risk === "high";
const owner = f.verify.some((v) => v.startsWith("Owner only"));
if (!existsSync(file)) {
  const na = high ? "" : " n/a";
  writeFileSync(file, `# ${id}\n\n## Outcome\n\n${f.outcome}\n\n## Hand-off\n\n- Contract review:${na}\n- Built:\n- Code review:\n- Diff review:${na}\n- Owner run:${owner ? "" : " n/a"}\n`);
  commit(`${id}: contract`);
  if (high) finish("contract written");
}
const text = readFileSync(file, "utf8");
if (/Contract review: \d.*fails/.test(text)) {
  set("Contract review", "");
  writeFileSync(file, readFileSync(file, "utf8").replace("## Hand-off", `## Approach\n\nRevised after ${text.length}.\n\n## Hand-off`));
  commit(`${id}: revised`);
  finish("revised");
}
if (/- Built:\s*\n/.test(text)) {
  set("Built", "2026-12-22");
  commit(`${id}: built`);
}
if (/- Code review:(\s*\n| .*fails)/.test(readFileSync(file, "utf8"))) {
  // One session: review, fix, review again. The one that never settles leaves its findings for the next session.
  const reviews = Bun.spawnSync(["git", "log", "--oneline", "--grep", "code review, fails"]).stdout.toString().split("\n").length;
  if (/Code review: .*fails/.test(readFileSync(file, "utf8"))) {
    set("Code review", "");
    writeFileSync("fix.ts", `// fix ${reviews}\n`);
    commit(`${id}: fixed`);
  }
  if (mode === "review-finds-bug" || mode === "review-always-fails") {
    set("Code review", `2026-12-22, fails.\n  1. finding ${reviews}`);
    commit(`${id}: code review, fails`);
    if (mode === "review-always-fails") finish("still failing");
    set("Code review", "");
    commit(`${id}: fixed`);
  }
  set("Code review", "2026-12-22, none");
  commit(`${id}: code review, none`);
  if (high || owner) finish("built and reviewed");
}
f.passes = true;
f.checks = ["tests/a.test.ts"];
writeFileSync("features.json", JSON.stringify(list, null, 2));
commit(`${id}: passes`);
finish("finished");
