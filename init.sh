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

# The harness's own tests run here and in pre-commit, not at every stop.
bun run harness:test
bun run check
