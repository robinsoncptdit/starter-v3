# starter-v3

A starting kit for running a project through the gauntlet with Claude Code. It gives you:

- a one-page brief that every contract is held to;
- a feature list the builder can't rewrite;
- a short contract for each feature, written when that feature starts;
- a code review of every feature, by a reviewer that never saw the build;
- one check command that defines "done", enforced from the first commit;
- one command, `bun run auto`, that runs the whole thing and starts a fresh session at each break;
- four small agents that split up work inside a session, each kept in its lane.

Copy it to start a new project. Don't build inside this folder.

## Start a project

1. Export the committed template into a new folder. Replace `<project>` with your project's name. Exporting, rather than `cp -R`, leaves out the template's own `.git` and stamps the copy with the commit it came from.

   ```
   mkdir ~/Projects/<project>
   ```

   ```
   git -C ~/starter-v3 archive HEAD | tar -x -C ~/Projects/<project>
   ```

   ```
   git -C ~/Projects/<project> init
   ```

2. In the copy, run `./init.sh`. It installs the dependencies, points git at `.githooks/`, and runs the harness tests and `bun run check`. The harness tests can take a few minutes on a Mac. Later runs skip them until the harness or bun changes. Both must pass before anything else happens.
3. Make the first commit.
4. Run `claude` once in the project folder, accept the trust prompt, and leave with `/exit`. Hooks don't run until you do.
5. Run this in your terminal, and rerun it whenever it stops for you:

   ```
   bun run auto
   ```

   It opens the interview, asks you to lock the feature list, then builds.

You don't need `/init`. `CLAUDE.md` is already written. Fill in its `<placeholders>` during the interview.

## `bun run auto`

One command runs the project. Claude can't clear its own context, so this starts a new session at every logical break:

| Break | Why it's a fresh session |
|---|---|
| Interview to first build | The build starts from the files, not the conversation. |
| One feature to the next | The last feature's detail doesn't carry over. |
| Builder to critic | The critic never saw the build. |
| Critic back to builder | The builder works from the written findings. |

Within one standard feature there's no break: the contract, the build, the code review and the finish happen in one session. The code review still gets its own context, because `/code-review` runs as a separate agent. Each build session is a `/goal`. Each critic session is its usual prompt.

After every session it checks git, the check and the router itself. It doesn't take the session's word. It stops and tells you why when:

- a step is yours: the interview, the lock, or an owner run (after it builds what else it can);
- a session made no progress, for example because it hit a decision only you can make;
- work is uncommitted, or the check fails;
- a session changed `BRIEF.md` or the harness, or a critic changed more than its contract;
- the same review has failed three times, the code review included;
- Claude Code didn't start in auto mode, doesn't trust the folder, or couldn't run `/goal`;
- it reaches 10 sessions.

Each session is listed at the end with a `claude --resume` command, so you can open it and see what happened. Everything lives in git and the contracts, so you can stop with Ctrl+C and rerun it. If Ctrl+C leaves changes behind, look at `git status` first.

| Option | What it does |
|---|---|
| `--feature F-003` | Stops when that feature is finished |
| `--sessions 30` | Allows more than 10 sessions in one run |
| `--budget 5` | Stops a session near that estimated cost in dollars |
| `--dry-run` | Says what it would start |

It runs in auto mode: Claude Code's classifier reviews commands instead of you. Nothing is pushed, but commits pile up while you're away, so read them. It uses your plan's limits, and a long run can use a lot of them. It refuses to start inside Claude Code, so a session can't start more sessions.

### By hand

To sit with a session instead, type `/clear`, then `/next`. For one unattended step, run `bun run next --goal --copy`, then `/clear` and paste.

## A build session

`bun run next` reads `features.json`, the contract's Hand-off lines and git, then names one step. The session does it, asks again, and carries on while the answer is the same feature and a Build step.

| Step | What happens | Agents |
|---|---|---|
| write-contract | Read the brief, the open decisions and the code the feature touches, then write the contract. Stop if the feature crosses the brief. | `scout`, only when the code spans several areas |
| build | Tests first, then code. Alone, or side by side when the contract lists modules. | `test-writer` and `module-builder`, one per module |
| build, simplify | After a fan-out only: `/simplify` merges what separate builders wrote twice. | four of its own |
| build, verify | Follow the `verify` steps against the running app. | `verifier` |
| code-review | `/code-review` reads the feature's commits for bugs. A bug sends the feature to fix-code, then round again. | one of its own |
| finish | Record the proof files and set `passes`. | none |

### The code review

The router names the commits to review: everything since the contract was added, or since the last clean review. The build session starts `/code-review` on them. Claude Code runs it as a separate agent that sees the commits and `CLAUDE.md`, not the conversation, so the builder can't brief its own reviewer.

- An Important bug or a security problem fails the review. Smaller ones go in the contract's notes.
- The builder may overrule a finding only by writing the evidence in those notes. Read them.
- A fix for the critic or for your owner run needs a new review, of the fix alone.
- It looks for bugs. It doesn't check the change against the contract. The verifier does that on every feature, and the critic on high-risk ones.

### How to start the app

After F-001 passes, open `claude` in the project and type `/run-skill-generator`. Claude can't start that one itself. It works out how to build and start your app, and writes that to `.claude/skills/run-<name>/`. Read it, make sure it doesn't touch a live system, and commit it. The verifier follows it from then on. Skip it if one plain command starts your app.

### `/goal`

`bun run next --goal` prints a one-line goal for the feature that's next. It points Claude at the Build prompt. `/goal` keeps Claude working until a small model, reading only the conversation, agrees the condition is met. So the condition is one line of command output: `bun run done <id>` starting with `done:`. That command passes only when:

- the check passes;
- everything is committed;
- the feature passes, or waits on the critic or on you.

It never carries a session past a critic step, an owner run or into the next feature. It stops after 30 turns. Each agent that reports back uses one.

### Fan-out and module contracts

Agents work at the same time in the same folder, so the contract has to say who owns what. When a feature splits into two to five parts, its Modules section lists:

- the shared types file, which no module owns;
- each module's files and test files;
- the exact types, errors and rules between modules, as code.

`bun run modules <id>` reads it and answers `fan out` or `build alone`. It refuses a split where two modules own the same file or share a test. The order is: types and stubs, commit, tests in parallel, commit, modules in parallel, then the session itself joins them up.

Most features should build alone. Fan out when the parts share little code and the types between them are clear. It costs more tokens.

## The files

Every file a project keeps has someone who reads it at the step where it matters. If a file loses its reader, delete the file.

| File | What it holds | Who reads it, and when | Who changes it | What checks it |
|---|---|---|---|---|
| `BRIEF.md` | The problem, who it's for, what done looks like, what's out of scope, and constraints already decided. One page. | A build session before it writes a contract. The critic, in both reviews. | Interview session, then you | Finished before the list is locked: no placeholders, no empty sections, no open questions. At most 80 lines. |
| `features.json` | Every feature: the outcome a user would see, how to verify it, its proof files, its risk and its `passes` flag. | `bun run next` and `bun run done`, every time. Every build and critic session. | Interview session drafts it. Once locked, builders only flip `passes` and add proof files. | The feature guard, at every turn's end and every commit |
| `contracts/F-xxx.md` | Technical detail for one feature, who owns which file, and where it stands. | `bun run next`, `bun run done`, every build step after the first, the agents, the critic. | The builder writes it. The critic and you fill in Hand-off lines. | Its Outcome matches `features.json`. Hand-off lines agree with each other. No two modules own one file. |
| `PROGRESS.md` | Where things stand now, for people. History is `git log`. | You, and each build session as it starts. | Every session rewrites it | At most 20 lines |
| `DECISIONS.md` | Decisions still open, or not written anywhere else yet. | A build session before it writes a contract. | Any session. A settled row moves into the brief or a contract. | At most 15 rows |
| `CLAUDE.md` | Commands, the session loop, boundaries and what enforces each, and corrections. | Claude Code loads it into every session and agent. | You | Under 100 lines |
| `PROMPTS.md` | The interview, build, goal, critic and scaffolding-review prompts. | `bun run next`, which `/next` runs. A goal run reads it directly. | You | The harness tests |

These run the harness. You rarely open them:

| File | What it's for |
|---|---|
| `contracts/_TEMPLATE.md` | The blank contract a builder copies. |
| `.claude/agents/*.md` | The four agents. Claude Code loads each one's description, and the rest when it's sent. |
| `.claude/skills/next/SKILL.md` | `/next`. Only you can start it. |
| `.claude/settings.json` | Deny rules, hooks, and Superpowers turned off for this project. |
| `harness/manifest.json` | The harness's own files, for `bun run harness:diff`. |
| `harness/examples/BRIEF.md` | A finished brief, for the interview to copy the level of. |
| `package.json`, `tsconfig.json` | The `bun run` commands and TypeScript settings. The project adds to them. |
| `init.sh` | Takes a fresh clone to a passing check. The builder adds setup steps. |
| `.claude/rules/template-only.md` | Tells Claude this folder is the template. Copies never get it. |

### Before you lock the list

`bun run auto` shows you the features and asks. Say yes only when you've read `BRIEF.md` and checked "Out of scope", since builders hold every feature to it. To do it by hand, set `"locked": true` in `features.json` and commit.

`BRIEF.md` binds every feature that follows, so it has to be finished first. While `"locked"` is `false`, nothing checks it. Once you set it to `true`, `bun run check` and the pre-commit hook refuse until:

- every `<placeholder>` is gone;
- every section says something. Write "None." where there's nothing to say;
- "Open questions" says "None." Work each answer into the section it affects.

A question that comes up after the lock goes in `DECISIONS.md`. The builder adds it, stops, and tells you.

## How "done" is enforced

`bun run check` runs the typecheck, the project's tests, the feature guard (`scripts/check-features.ts`), the hand-off check (`scripts/next.ts --check`, which also compares each contract's Outcome with `features.json` and reads its Modules table), the brief check (`scripts/check-brief.ts`) and the size check (`scripts/check-sizes.ts`). These run it:

- **The Stop hook** (`scripts/stop-gate.ts`). It sends Claude back to work when the check fails. After two blocks in a row it lets the turn end and says on your screen that the check still fails. If someone edits the `check` script in `package.json` so it no longer runs a guard, the hook runs that guard directly. When the turn may end, it shows the next step.
- **`bun run done <id>`**, which a goal run needs to finish.
- **You**, before you accept anything.

The pre-commit hook (`.githooks/pre-commit`) runs the feature guard and the brief check on what's staged. It runs the harness's own tests only when a harness file is staged; `package.json`, `CLAUDE.md` and `README.md` don't count, since every project edits those. `./init.sh` runs them only when the harness or bun has changed since they last passed on that machine. Those live in `harness/tests/` and stay out of the check, so the end of every turn runs only the project's tests and the guards.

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

Two limits come from Claude Code. Hooks don't run in a folder you haven't trusted. A Stop hook that runs past 10 minutes is dropped and the turn ends, so keep `bun run check` well under that.

## Risk tiers

Each feature is `"risk": "standard"` or `"risk": "high"`.

- **standard:** the builder works against the check, and `/code-review` reads the change. No critic.
- **high:** the same, and a separate critic session, which hasn't seen the build, reviews the contract before coding and the diff after.

Mark a feature high when a mistake loses data, leaks it, touches money or auth, or reaches a live system.

Two rules keep critic rounds from running on:

- **Severity.** A finding fails a review only if it breaks the outcome, crosses the brief's scope or a constraint, loses or leaks data, or leaves a proof that doesn't prove what it claims. Other real findings go in the contract as "Notes for the next session".
- **Round cap.** When the same review has failed twice, the build session stops patching, writes a "Stuck" section in the contract, and changes approach.

Both are prose only. So is staying inside the brief: a script can tell that `BRIEF.md` is finished, not that a contract respects it. On a standard feature only the builder checks that. Mark a feature high if crossing the brief would do harm.

The critic is always its own session, never an agent of the build session. The builder would write its reviewer's brief. Inside a critic session, `verifier` agents can check proofs. They report and the critic judges.

## Hand-offs

A build session carries one feature through its Build steps and stops when `bun run next` names anything else: a critic step, a step waiting on you, or another feature. Every build session ends its reply with that output. `bun run auto` moves on by itself. By hand, type `/clear`, then `/next`.

A step only you can run, such as a check against a live system, starts with "Owner only" in `features.json`. When you've done it, run `bun run owner <id>` in your own terminal. It asks whether it passed, writes the result into the contract and commits it. It refuses inside Claude Code and without a terminal. That stops a session that follows its rules, but nothing stops a hand edit of the line. Chuck accepted that on 2026-12-09 rather than require signed commits.

`bun run check` fails when the Hand-off lines contradict each other, so a slip gets fixed by the session that made it.

## Before you push

Claude never pushes. Before you do, open `claude` in the project and type:

```
/security-review
```

It reads every commit your GitHub copy's main branch doesn't have, so it sees problems that cross features. It needs that copy to compare with:

- **No remote yet.** It fails with `ambiguous argument 'origin/HEAD...'`. Make the GitHub repository private and push. Until then, each feature's `/code-review` reports the security problems it sees.
- **The same error with a remote.** Run `git remote set-head origin main`, then try again.

Nothing blocks a push that skips this.

## Taking template updates

A copy doesn't follow the template on its own. `git archive` writes the template commit into `harness/VERSION`, and `harness/manifest.json` lists the harness's own files. In the copy, run:

```
bun run harness:diff
```

It lists what the template changed since, what both sides changed (merge those by hand), and what only the copy changed. It reads `~/starter-v3` unless you name another folder, counts only committed template changes, and changes nothing. A project made from the older starter-template needs its files moved over by hand.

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

Some of this kit makes up for what the model can't yet do reliably: one feature per session, contracts, the code review, critic rounds, fan-out, a separate verifier. At every new model release, run the "Scaffolding review" prompt and cut what no longer earns its cost.

The boundaries in `CLAUDE.md` are different. They protect data and people, and they never get cut because a model got better.

## What changed from starter-v2

Built 2026-12-22 from starter-v2 at `f1bd3c7`.

- Every feature gets a `/code-review` before it can pass. In v2 nobody read a standard feature's code.
- Contracts have a fifth Hand-off line, `Code review`. The check refuses a v2 contract without it, so finish a v2 project on v2.
- `/simplify` runs after a fan-out, before the verifier and the review.
- `bun run next` says to run `/security-review` once every feature passes.
- `bun run auto` suggests `/run-skill-generator` after F-001 passes, and the verifier follows what it wrote.
- Claude can't start `/verify` by itself.
- Two v2 bugs are fixed. A session that wrote "Stuck" and stopped, as the prompt says to, failed the check. And when a feature's `passes` was set too early, `bun run next` said everything passed.
- A contract's whole history loads in one git call, so longer histories don't slow the check.

v2's own changes from starter-template are in its README.

## Proven, and not yet

Checked on 2026-12-22 against Claude Code 2.1.355 and its documentation. Older versions may lack some of what this uses, so run `claude update` first.

**Proven live in starter-template and a project built from it, December 2026:**

- the SessionStart hook prints the next step, and a Stop hook message reaches the screen;
- a failing check sends Claude back to work;
- Bash deny rules fire, and Edit deny rules load;
- the Interview, Build and Critic prompts in their earlier, pasted form.

**Seen working in a v2 test project, 2026-12-22:**

- the interview through `/next`: it wrote the brief and six features, and the list was locked with no question open;
- a build session that hit something it may not change logged it in `DECISIONS.md` and stopped.

**Run in the real Claude Code, with a script standing in for the model.** This shows the parts connect. It says nothing about how well Claude follows the prompts or how good the reviews are:

- a build session starts `/code-review` on the commits the router names. The reviewer gets a fresh context without the builder's conversation;
- a bug it reports goes to fix-code, then a second review, then finish;
- a session that sets `passes` before the review is refused by the check, `bun run done` and the router;
- Claude can start `/simplify` on a path. It can't start `/run-skill-generator` or `/verify`;
- `/security-review` fails without a remote;
- the `verifier` agent runs in the background and reports back.

**Tested by script only.** The harness suite covers these. None has run in a live Claude Code session yet:

- the Stop hook during a real `/goal` run, and with real background agents;
- the `/goal` prompt, and whether the checking model reads `bun run done` the way it should;
- `bun run auto`. A stand-in for `claude` plays its sessions in the tests;
- the scope hook, and a full fan-out with `/simplify`;
- the `Agent(isolation:worktree)` deny rule;
- a builder stopping because a feature crosses the brief.

**Never run anywhere:** the CI workflows, `bun run owner` in a live project, `/run-skill-generator` in a project made from this, and an Edit or Read deny rule refusing something.

Try them in this order in a small project: the interview with `bun run auto`, one standard feature with `bun run auto --feature F-001`, a high-risk feature, then one feature with two modules. Move each item up when you've seen it work.

## Why it's shaped this way

- Interview first, build from the spec in a fresh session, and give Claude a check to run: [Claude Code best practices](https://code.claude.com/docs/en/best-practices).
- One feature at a time, a JSON list where only `passes` changes, an init script and a progress file: [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents).
- Specs stay at the product level, evaluators are separate, and harness parts go stale: [Harness design for long-running application development](https://www.anthropic.com/engineering/harness-design-long-running-apps).
- Unattended sessions: [Run Claude Code programmatically](https://code.claude.com/docs/en/headless).
- What [`/code-review`](https://code.claude.com/docs/en/code-review-local), [`/simplify`, `/security-review` and `/run-skill-generator`](https://code.claude.com/docs/en/commands) do.
- How [`/goal`](https://code.claude.com/docs/en/goal), [hooks](https://code.claude.com/docs/en/hooks) and [subagents](https://code.claude.com/docs/en/sub-agents) behave.
