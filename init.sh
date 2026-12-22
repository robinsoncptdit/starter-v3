#!/usr/bin/env bash
# Takes a fresh clone to a passing check. Re-runnable. Every session starts here.
set -euo pipefail
cd "$(dirname "$0")"

command -v bun >/dev/null || { echo "init: bun is not on PATH" >&2; exit 1; }
git rev-parse --git-dir >/dev/null 2>&1 || { echo "init: not a git repository; run git init first" >&2; exit 1; }

git config core.hooksPath .githooks
bun install

# Project setup goes here as features need it: containers, seed data,
# a .env copied from .env.example. Keep each step re-runnable.

# The harness's own tests start hundreds of processes, so they run here only
# when the harness or bun has changed since they last passed on this machine.
# Pre-commit runs them too, when a harness file is staged.
harness_files=(harness scripts .githooks .claude/agents .claude/skills .claude/settings.json contracts/_TEMPLATE.md PROMPTS.md package.json tsconfig.json init.sh)
harness_state() {
  bun --version
  git ls-files --cached --others --exclude-standard -- "${harness_files[@]}" | sort -u | while IFS= read -r f; do
    if [ -f "$f" ]; then
      printf '%s ' "$f"
      git hash-object -- "$f"
    fi
  done
}
harness_now="$(harness_state | git hash-object --stdin)"
harness_passed="$(git rev-parse --git-path harness-tested)"
if [ "$(cat "$harness_passed" 2>/dev/null || true)" != "$harness_now" ]; then
  bun run harness:test
  printf '%s' "$harness_now" > "$harness_passed"
fi
bun run check
