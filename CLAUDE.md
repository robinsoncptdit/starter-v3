# CLAUDE.md: <project>

<One sentence on what this project is and who it serves.> The product is described in `BRIEF.md`.

## Every session

Agents skip this list and do only what they were given.

1. Run `./init.sh`. If it fails, fixing it is this session's work.
2. Read `PROGRESS.md`.
3. Run `bun run next --brief` and do the step it names, for the feature it names. `PROMPTS.md` ("Build") gives the steps. `/next` has already done this when Chuck typed it.
4. Before you stop, rewrite `PROGRESS.md`, commit, and run `bun run done <id>`. If it says not done, say plainly why.

## Commands

- `./init.sh`: takes a fresh clone to a passing check.
- `bun run check`: typecheck, tests, the feature guard, the hand-off check and the size check. This is the definition of done.
- `bun test`: every test, the harness's included. `bun run harness:test`: the harness's own tests (`harness/tests/`), which `./init.sh` and pre-commit run; the check leaves them out.
- `bun run typecheck`: strict TypeScript only.
- `bun run auto`: Chuck only, in his own terminal. Runs the project, with a fresh session for each feature and each review.
- `/next`: Chuck types it to start a session. It loads the prompt `bun run next` picks.
- `bun run next`: what happens next, and its prompt. `--brief` prints only the decision lines (use it mid-session); `--goal` prints a Build step as a `/goal`; `--copy` also copies the prompt.
- `bun run done <id>`: whether this session is finished with a feature, and what's left if not.
- `bun run modules <id>`: whether agents can build the feature side by side, and what each one gets.
- `bun run owner <id>`: Chuck only, in his own terminal. Records the result of a feature's owner-only verify steps.
- `bun run harness:diff`: how this copy's harness files differ from the template's (README, "Taking template updates").
- <add commands here as the project creates them, never before>

## Files

- `BRIEF.md`: what we're building and why. Read it before you write a contract; Out of scope and Given constraints bind every feature. Finished before the list is locked.
- `features.json`: the feature list. Once `"locked": true`, change only `passes`.
- `contracts/F-xxx.md`: write it at the start of a feature, from `contracts/_TEMPLATE.md`. Its Modules section says who owns which file.
- `.claude/agents/`: `scout`, `test-writer`, `module-builder` and `verifier`. `PROMPTS.md` says when to send each.
- `.claude/skills/run-*/`: how to start the app, once Chuck has run `/run-skill-generator`. Follow it.
- `PROGRESS.md`: current state. Rewrite it; don't append. At most 20 lines and 2,000 characters; each field says where overflow goes.
- `DECISIONS.md`: decisions still open or not yet written anywhere else. Read it before you write a contract. At most 15 rows. When a decision settles, move it into the brief or a contract and delete the row.

## Boundaries

Each rule names what enforces it. A rule enforced by prose only says so, and gets a hook as soon as it's broken once.

| Rule | Enforced by |
|---|---|
| Never push, deploy or publish. | `.claude/settings.json` deny |
| Once locked, `features.json` changes only in `passes`. | `scripts/check-features.ts` via check, pre-commit and the Stop hook |
| Never edit the guard, the harness's scripts, tests and agents, the git hooks or the settings. | `.claude/settings.json` deny (Edit rules; a Bash command can still write a file) |
| Hand-off lines in contracts are readable and consistent. | `scripts/next.ts --check` via check and the Stop hook, which also runs it directly |
| `PROGRESS.md`, `DECISIONS.md` and `CLAUDE.md` stay within their caps (20 lines, 15 rows, 99 lines), and `BRIEF.md` within 80 lines. | `scripts/check-sizes.ts` via check and the Stop hook, which also runs it directly |
| A turn doesn't end while the check fails, `/goal` runs included. Two blocks in a row, then it's let through and says so on screen. | `scripts/stop-gate.ts` |
| Agents share one checkout: no worktrees, and only the main session changes git. | `.claude/settings.json` deny; `scripts/agent-scope.ts` |
| `test-writer` writes under `tests/` only. `module-builder` never touches tests, contracts or the harness. | `scripts/agent-scope.ts` (edit tools; a Bash command can still write a file) |
| The feature list isn't locked while `BRIEF.md` has a placeholder, an empty section or an open question. | `scripts/check-brief.ts` via check, pre-commit and the Stop hook |
| A contract's Outcome is the feature's, word for word. | `scripts/next.ts --check` |
| A feature stays inside the brief's Out of scope and Given constraints. | prose only (`PROMPTS.md`, "Build" and "Critic"); a critic checks it on high-risk features |
| No feature passes without a clean Code review line, and a fix for the critic or an owner run needs a new one. | `scripts/route.ts` via the router and the hand-off check. That `/code-review` really ran is prose only (`PROMPTS.md`, "Build") |
| Claude never starts `/verify`. It doesn't know which steps are owner-only; the `verifier` agent does. | `.claude/settings.json` (`skillOverrides`) |
| `/security-review` runs before a push. | prose only (README, "Before you push"); `bun run next` says so once every feature passes |
| No two modules own the same file. | `scripts/modules.ts` via the hand-off check. Staying inside your own module's files is prose only |
| The critic never runs as an agent of the session that built the feature. | `scripts/auto.ts` gives it its own session. By hand, prose only (`PROMPTS.md`, "Build") |
| Claude never starts `bun run auto`. | `.claude/settings.json` deny; `scripts/auto.ts` refuses with CLAUDECODE set |
| Claude never runs an owner-only verify step or records its result. | prose only. `scripts/owner.ts` refuses without a terminal or with CLAUDECODE set, which stops a session following its rules but can be got around; nothing stops a hand edit of the Owner run line. Chuck accepted this as a deterrent on 2026-12-09; signed commits aren't planned |
| Secrets live outside the repo and are never printed. | prose only: <replace with a hook> |
| <project safety rule, e.g. no writes to a live system> | <hook, permission or "prose only"> |
| A critic fails a review only for a broken outcome, a crossed line in the brief, lost or leaked data, or a proof that doesn't prove. Other findings are notes. | prose only (`PROMPTS.md`, "Critic") |
| After two failed reviews of the same kind, write a "Stuck" section before the next fix. | prose only (`PROMPTS.md`, "Build"); counted from critic commit messages |
| Harness tests pass in a copy whose own files are filled in, not only in the template. | `harness/tests/copy-isolation.test.ts` via `bun run harness:test` (init.sh) |

## Corrections

Add a line here when Claude has needed the same correction twice. If a line needs emphasis to be followed, move it into a hook.
