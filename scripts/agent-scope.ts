#!/usr/bin/env bun
// PreToolUse hook. Keeps the harness's agents (.claude/agents/) in their lane:
//
//   test-writer     writes under tests/ only
//   module-builder  can't touch tests, contracts, the harness or the records
//   scout, verifier edit nothing
//
// None of them changes git; the main session commits. The main session and
// any other agent pass straight through. This stops drift, not intent: a shell
// command can still write a file.

import { realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

export const AGENTS = ["scout", "test-writer", "module-builder", "verifier"] as const;
type Agent = (typeof AGENTS)[number];

interface ToolCall {
  agent_type?: unknown;
  tool_name?: unknown;
  tool_input?: { file_path?: unknown; notebook_path?: unknown; command?: unknown };
}

const BUILDER_OFF_LIMITS = /^(tests|contracts|harness|docs|optional|\.claude|\.githooks|\.github)(\/|$)|^[^/]+\.(md|json|jsonc|sh|lock|toml)$/;
const GIT_CHANGES =
  /(?:^|[\s;&|(])git(?:\s+-[cC]\s+\S+|\s+-\S+)*\s+(?:add|am|apply|checkout|cherry-pick|clean|commit|merge|mv|pull|push|rebase|reset|restore|revert|rm|stash|switch|update-ref|worktree)(?![\w-])/;

/** The real path, for a file that may not exist yet. */
function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    const up = dirname(p);
    return up === p ? p : join(real(up), basename(p));
  }
}

/** Why this call is refused, or undefined when it's fine. */
export function refusal(call: ToolCall, root: string): string | undefined {
  const agent = call.agent_type as Agent;
  if (!AGENTS.includes(agent)) return undefined;

  if (call.tool_name === "Bash") {
    const command = String(call.tool_input?.command ?? "");
    return GIT_CHANGES.test(command) ? `${agent} can't change git. Report your files; the main session commits them.` : undefined;
  }

  const file = call.tool_input?.file_path ?? call.tool_input?.notebook_path;
  if (typeof file !== "string") return undefined;
  const rel = relative(real(root), real(resolve(root, file))).replaceAll("\\", "/");
  if (rel === "" || rel.startsWith("../") || rel === ".." || rel.startsWith("/")) return `${agent} can't edit ${file}: it's outside the project.`;
  // macOS ignores letter case, so Tests/ is tests/.
  const p = rel.toLowerCase();
  if (agent === "test-writer") {
    return p.startsWith("tests/") ? undefined : `test-writer writes under tests/ only, not ${rel}. Report what you need instead.`;
  }
  if (agent === "module-builder") {
    return BUILDER_OFF_LIMITS.test(p)
      ? `module-builder can't edit ${rel}. If a test or the contract is wrong, stop and report it with the evidence.`
      : undefined;
  }
  return `${agent} doesn't edit files. Report what you found.`;
}

if (import.meta.main) {
  let why: string | undefined;
  try {
    why = refusal(JSON.parse(await Bun.stdin.text()) as ToolCall, join(import.meta.dir, ".."));
  } catch {
    // Input it can't read says nothing about which agent this is; never block the main session on it.
  }
  if (why) {
    console.error(why);
    process.exit(2);
  }
}
