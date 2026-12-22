# starter-v2

A starting kit for running a project through the gauntlet with Claude Code. It gives you:

- a one-page brief;
- a feature list the builder can't rewrite;
- a short contract for each feature, written when that feature starts;
- one check command that defines "done", enforced from the first commit;
- a `/goal` that runs a build session until a command says it's done;
- four small agents that split up work inside a session, each kept in its lane.

Copy it to start a new project. Don't build inside this folder.

## Start a project

1. Export the committed template into a new folder. Replace `<project>` with your project's name. Exporting, rather than `cp -R`, leaves out the template's own `.git` and stamps the copy with the commit it came from.

   ```
   mkdir ~/Projects/<project>
   ```

   ```
   git -C ~/starter-v2 archive HEAD | tar -x -C ~/Projects/<project>
   ```

   ```
   git -C ~/Projects/<project> init
   ```

2. In the copy, run `./init.sh`. It installs the dependencies, points git at `.githooks/`, and runs the harness tests and `bun run check`. Both must pass before anything else happens.
3. Make the first commit.
4. **Interview session.** Open Claude Code in the copy and paste the "Interview" prompt from `PROMPTS.md`. Claude asks questions until it can write `BRIEF.md` and `features.json`.
5. Read both files. When the feature list is right, set `"locked": true` in `features.json` and commit.
6. **Build sessions.** Each one is a fresh session and does one feature. Run one of these in your terminal and paste what it prints:
   - `bun run next --copy` to work alongside it;
   - `bun run next --goal --copy` to let it run on its own. Use auto mode.

You don't need `/init`. `CLAUDE.md` is already written. Fill in its `<placeholders>` during the interview.

## A build session

`bun run next` reads `features.json`, the contract's Hand-off lines and git, then names one step. The session does it, asks again, and carries on while the answer is the same feature and a Build step.

| Step | What happens | Agents |
|---|---|---|
| write-contract | Read the code the feature touches, then write the contract. | `scout`, one per area |
| build | Tests first, then code. Alone, or side by side when the contract lists modules. | `test-writer` and `module-builder`, one per module |
| build, verify | Follow the `verify` steps against the running app. | `verifier` |
| finish | Record the proof files and set `passes`. | none |

### `/goal`

`bun run next --goal` prints the Build prompt as a goal for the feature that's next. `/goal` keeps Claude working until a small model, reading only the conversation, agrees the condition is met. So the condition is one line of command output: `bun run done <id>` starting with `done:`. That command passes only when:

- the check passes;
- everything is committed;
- the feature passes, or waits on the critic or on you.

It never carries a session past a critic step, an owner run or into the next feature. It stops after 20 turns.

### Fan-out and module contracts

Agents work at the same time in the same folder, so the contract has to say who owns what. When a feature splits into two to five parts, its Modules section lists:

- the shared types file, which no module owns;
- each module's files and test files;
- the exact types, errors and rules between modules, as code.

`bun run modules <id>` reads it and answers `fan out` or `build alone`. It refuses a split where two modules own the same file or share a test. The order is: types and stubs, commit, tests in parallel, commit, modules in parallel, then the session itself joins them up.

Most features should build alone. Fan out when the parts share little code and the types between them are clear. It costs more tokens.

## The files

| File | What it holds | Who changes it |
|---|---|---|
| `BRIEF.md` | The problem, who it's for, what done looks like, and what's out of scope. One page. No technology choices unless they're given constraints. | Interview session, then you |
| `features.json` | Every feature, with the change a user would see, how to verify it, its proof files, its risk and its `passes` flag. | Interview session drafts it. Once locked, builders flip `passes` only. |
| `contracts/F-xxx.md` | Technical detail for one feature. Its Modules section says who owns which file. Its Hand-off section records where the feature stands. | The builder, at the start of the feature |
| `PROGRESS.md` | Where things stand now. Rewritten each session, at most 20 lines. History is `git log`. | Every session |
| `DECISIONS.md` | Decisions the code and the brief don't show yet. At most 15 rows. | Any session |
| `CLAUDE.md` | Commands, the session loop, boundaries and what enforces each, and corrections. Under 100 lines. | You |
| `PROMPTS.md` | The interview, build, goal, critic and scaffolding-review prompts. | You |
| `.claude/agents/` | The four agents. | You |
| `init.sh` | Takes a fresh clone to a passing check. | The builder, whenever setup changes |

## How "done" is enforced

`bun run check` runs the typecheck, the project's tests, the feature guard (`scripts/check-features.ts`), the hand-off check (`scripts/next.ts --check`, which also reads each contract's Modules table) and the size check (`scripts/check-sizes.ts`). These run it:

- **The Stop hook** (`scripts/stop-gate.ts`). It sends Claude back to work when the check fails. After two blocks in a row it lets the turn end and says on your screen that the check still fails. It also runs the guards directly, so editing the `check` script in `package.json` can't drop them. When the turn may end, it shows the next step.
- **`bun run done <id>`**, which a goal run needs to finish.
- **You**, before you accept anything.

The pre-commit hook (`.githooks/pre-commit`) runs the feature guard on the staged list, then the harness's own tests. Those live in `harness/tests/` and stay out of the check, so the end of every turn runs only the project's tests and the guards.

Two things the Stop hook handles on purpose:

- **Goal runs.** `/goal` is a Stop hook too. Claude Code then marks every later stop as already continued, and a gate that trusts that mark stops checking. This one keeps its own count, in `.git/harness-stop-gate/`.
- **Agents in the background.** While they work, the turn is paused and half the tests are meant to fail. The gate waits, and checks when they're back.

Once `features.json` is locked, the guard refuses:

- any change other than a `passes` flag, or proof files added as it flips;
- a removed or added feature;
- `passes: true` on a feature whose proof files don't exist, or whose dependencies aren't passing yet.

### What keeps agents in their lane

`scripts/agent-scope.ts` runs before every edit and shell command. For the four agents it refuses:

- an edit outside `tests/` by `test-writer`;
- an edit to tests, contracts, the harness or the project's records by `module-builder`;
- any edit by `scout` or `verifier`;
- any git command that changes something.

Agents don't get worktrees. The settings' Edit rules point at the main folder, so they may not cover a worktree's copy of the harness.

### Changing the feature list after it's locked

Do this from your own terminal, not from Claude.

1. Set `"locked": false` in `features.json`, then run this in the project folder:

   ```
   FEATURES_UNLOCK=1 git commit -am "Unlock features for rescoping"
   ```

2. Run a scoping session.
3. Set `"locked": true` and commit again.

### What this doesn't stop

The settings deny Claude the obvious ways around: the unlock variable, `--no-verify`, `git -c`, the hooks path, and edits to the harness, the hooks, the agents or the settings.

This guards against drift, not against someone determined to defeat it. Rules match command text, so an agent that tried hard enough could still write a file through a shell command, weaken a test, or change `package.json`, `tsconfig.json` or a `bunfig.toml`. Those files stay open because a project needs them. Review changes to them in every diff. For a guard the agent can't reach, turn on the CI below.

## Risk tiers

Each feature is `"risk": "standard"` or `"risk": "high"`.

- **standard:** the builder works against the check. No critic.
- **high:** a separate critic session, which hasn't seen the build, reviews the contract before coding and the diff after.

Mark a feature high when a mistake loses data, leaks it, touches money or auth, or reaches a live system.

Two rules keep critic rounds from running on:

- **Severity.** A finding fails a review only if it breaks the outcome, loses or leaks data, or leaves a proof that doesn't prove what it claims. Other real findings go in the contract as "Notes for the next session".
- **Round cap.** When the same review has failed twice, the build session stops patching, writes a "Stuck" section in the contract, and changes approach.

Both are prose only. If a session ignores either one, add it to the hand-off check.

The critic is always its own session, never an agent of the build session. The builder would write its reviewer's brief. Inside a critic session, `verifier` agents can check proofs. They report and the critic judges.

## Hand-offs

A build session carries one feature through its Build steps and stops when `bun run next` names anything else: a critic step, a step waiting on you, or another feature. Every build session ends its reply with that output. To move on, run `/clear` and paste it.

A step only you can run, such as a check against a live system, starts with "Owner only" in `features.json`. When you've done it, run `bun run owner <id>` in your own terminal. It asks whether it passed, writes the result into the contract and commits it. It refuses inside Claude Code and without a terminal. That stops a session that follows its rules, but nothing stops a hand edit of the line. Chuck accepted that on 2026-12-09 rather than require signed commits.

`bun run check` fails when the Hand-off lines contradict each other, so a slip gets fixed by the session that made it.

## Taking template updates

A copy doesn't follow the template on its own. `git archive` writes the template commit into `harness/VERSION`, and `harness/manifest.json` lists the harness's own files. In the copy, run:

```
bun run harness:diff
```

It lists what the template changed since, what both sides changed (merge those by hand), and what only the copy changed. It reads `~/starter-v2` unless you name another folder, counts only committed template changes, and changes nothing. A project made from the older starter-template needs its files moved over by hand.

## Optional: CI the agent can't reach

On GitHub, two workflows in `optional/ci/github/` move the guard out of the agent's reach:

- **`guard.yml`** runs the base branch's copy of the guard over a pull request's files. It never runs the pull request's code. It fails if the feature list changes anything it shouldn't, or if the guard, the hooks, the agents, the settings or the workflows differ from the base branch.
- **`check.yml`** runs typecheck and tests from the committed lockfile, with a read-only token and no secrets.

To turn it on:

1. Copy both files into `.github/workflows/`, then commit to `main`. Do this yourself; the settings deny Claude edits there.
2. Protect `main` on GitHub: require a pull request, require the `guard` and `check` status checks, and don't allow bypassing.
3. Create a label named `guard-change`.

A pull request that changes a protected file fails `guard` until a person reviews it and adds `guard-change`. The label approves only what you saw when you added it. After new commits, remove it, review, and add it again. Anyone who can label pull requests can add it, so limit who has triage access.

The workflows assume the default branch is `main` and bun 1.4.4. The action versions are pinned by commit.

## Scaffolding and safety limits

Some of this kit makes up for what the model can't yet do reliably: one feature per session, contracts, critic rounds, fan-out, a separate verifier. At every new model release, run the "Scaffolding review" prompt and cut what no longer earns its cost.

The boundaries in `CLAUDE.md` are different. They protect data and people, and they never get cut because a model got better.

## What changed from starter-template

Built 2026-12-22 from starter-template at `d656609`, plus its uncommitted December 18 review limits.

- The Stop hook keeps checking during a goal run and waits for background agents.
- New commands: `bun run done`, `bun run modules`, `bun run next --goal`.
- New agents, the scope hook, and the Modules section in contracts.
- The harness tests no longer need a git identity on the machine or macOS's `script`. Both would have failed the first CI run.
- `.gitignore` covers `STATUS.md`, Obsidian and local settings, so `bun run done` can ask for a clean tree.
- The old design notes under `docs/` stayed behind.

## Proven, and not yet

**Proven live in starter-template and people-inventory, December 2026.** These parts carried over unchanged:

- the SessionStart hook prints the next step, and a Stop hook message reaches the screen;
- a failing check sends Claude back to work;
- Bash deny rules fire, and Edit deny rules load;
- the Interview prompt, and the Build and Critic prompts in their earlier form.

**Tested by script only.** The harness suite covers all of these. None has run in a live Claude Code session yet:

- the Stop hook during a real `/goal` run, and with real background agents;
- the `/goal` prompt, and whether the checking model reads `bun run done` the way it should;
- the four agents, the scope hook, and a full fan-out;
- the `Agent(isolation:worktree)` deny rule.

**Never run anywhere:** the CI workflows, `bun run owner` in a live project, and an Edit or Read deny rule refusing something.

Try them in this order in a small project: one standard feature with `--goal`, then one feature with two modules. Move each item up when you've seen it work.

## Why it's shaped this way

- Interview first, build from the spec in a fresh session, and give Claude a check to run: [Claude Code best practices](https://code.claude.com/docs/en/best-practices).
- One feature at a time, a JSON list where only `passes` changes, an init script and a progress file: [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents).
- Specs stay at the product level, evaluators are separate, and harness parts go stale: [Harness design for long-running application development](https://www.anthropic.com/engineering/harness-design-long-running-apps).
- How [`/goal`](https://code.claude.com/docs/en/goal), [hooks](https://code.claude.com/docs/en/hooks) and [subagents](https://code.claude.com/docs/en/sub-agents) behave.
