# Prompts

`bun run auto` starts every session for you. By hand, use `/clear`, then `/next`. The skill asks `bun run next` which of these prompts comes now and loads it, filled in. Don't paste them: Claude Code marks a long paste as text from somewhere else, not as your request.

## Interview (once, at the start)

```
We're planning this project. If features.json already holds finished features, this is a rescope: keep them, and ask only about what's changing. Interview me, one question at a time, until you could write BRIEF.md and features.json without guessing. Ask about the problem, the users, what done looks like, what's out of scope, and constraints that are already decided. Don't propose technology unless I state it as a constraint.

When you have enough:
1. Fill BRIEF.md. One page, product level only. harness/examples/BRIEF.md shows the level of detail. Write "Out of scope" with care: name what a builder might add without being asked. Builders and critics check every contract against this file.
2. Replace the example in features.json with the real list.
   - Keep F-001 as the walking skeleton for this project.
   - Size each feature to fit one session.
   - Write `outcome` as a change a user could observe.
   - Write `verify` as steps a person would take against the running app.
   - Leave `checks` empty and every `passes` false.
   - Set risk to "high" where a mistake loses or leaks data, touches money or auth, or reaches a live system.
   - Start a verify step only I can run (live systems, real credentials) with `Owner only (Claude never runs this):`.
3. Put anything unsettled under "Open questions" in BRIEF.md, with who answers it. When I answer one, work it into the section it affects and remove it. When none are left, write "None." The list can't be locked until then.
4. Add each safety limit I gave you to the boundaries table in CLAUDE.md. For each one, propose the hook or permission rule that would enforce it. I add it to .claude/settings.json; you're denied edits there.

Leave "locked" false, even if I say the list looks good. When both files are finished and no question is open, commit them and stop. Don't start building in this session. Tell me to type /exit: `bun run auto` then shows me the list, locks it when I say yes, and builds in a fresh session. If I started you by hand, I lock it myself, then type /clear and /next.
```

## Build (every session after that)

```
Run ./init.sh, read PROGRESS.md, then run `bun run next --brief`.

If it names a Critic step, or only steps waiting on Chuck, say so and stop. Otherwise do the step it names, for the feature it names. Before every step except write-contract, read contracts/<id>.md and the feature's entry in features.json.

- write-contract: Read BRIEF.md, DECISIONS.md and the feature's entry in features.json. If the feature needs something the brief puts Out of scope, breaks a Given constraint, or turns on a decision nobody has made, don't settle it yourself. Add the question to DECISIONS.md, commit, quote the line, say what Chuck has to decide, and stop. Read the code the feature touches. If that's several separate areas, send one `scout` agent per area instead, three at most. Write contracts/<id>.md from contracts/_TEMPLATE.md, with the Outcome copied word for word; the check compares them. Write `n/a` in each Hand-off line that doesn't apply. Commit.
- revise-contract: Fix the contract for the Contract review findings, empty that line, commit. Count earlier failed contract reviews first: `git log --oneline --grep "^<id>: contract review, fails"`. At two or more, follow "Stuck" below before you change anything.
- build: Run `bun run modules <id>`. If it says fan out, follow "Fan out" below. Otherwise write the feature's tests first, watch them fail, then build. Build only this feature. Then send the `verifier` agent the `verify` steps, except those marked "Owner only", and report what it saw. Fix what failed and send it again. `bun run check` must pass. Write today's date in the Built line and commit.
- code-review: Run the `code-review` skill with `high <commits>`, the range the router names. Add nothing else; it reads the change without your view of it. If its report comes back later, end your turn and wait. Check each finding against the code. One marked Important, or a security problem, fails the review unless you can show it's wrong. Other real ones, and any you showed to be wrong with the evidence, go in the Notes section below. Write `YYYY-MM-DD, none` in the Code review line, or `YYYY-MM-DD, fails.` with the findings numbered below it. Commit as `<id>: code review, none` or `<id>: code review, fails`. If the skill won't run, say so and stop. Never write the line without a report.
- fix-code: Fix the Code review findings, each with a test that fails first, and empty that line. Count earlier failed code reviews first: `git log --oneline --grep "^<id>: code review, fails"`. At two or more, follow "Stuck" below before you change anything. Verify again as in build, update Built, commit.
- fix-diff: Fix the Diff review findings. Empty that line and the Code review line. Count earlier failed diff reviews first: `git log --oneline --grep "^<id>: diff review, fails"`. At two or more, follow "Stuck" below before you change anything. Verify again as in build, update Built, commit.
- fix-owner: Fix what Chuck's owner run found. Empty the Owner run and Code review lines, and on a risk "high" feature Diff review too. Verify again as in build, update Built, commit.
- finish: Add the test paths to the feature's `checks`, set `passes` to true, commit.

Agents run in the background, and each report comes back as a new turn. After you send them, say what you're waiting for and end your turn. Don't poll, and don't do their work yourself.

Fan out: agents share this folder, so each one gets its own files. No worktrees. Only you commit.
1. Write the shared types file, and in each module a stub that throws "not built". Typecheck, commit.
2. Send one `test-writer` agent per module, all at once. Give each the contract path, its module's name and its test files.
3. Run every new test. Each must fail because the behavior isn't built, not on an import. Commit, and note the commit.
4. Send one `module-builder` agent per module, all at once. Give each the contract path, its module's name, the files it owns and its test files.
5. Run `git diff --stat <commit from 3> -- tests contracts`. It must print nothing. Run the whole suite and fix what fails between modules yourself. Commit.
6. Run the `simplify` skill on the modules' folder, or on their files if they share none. Put back anything it changed in tests, contracts or files outside this feature. Run the whole suite again, then commit.
If an agent reports that a test or the contract is wrong, stop the fan-out, fix it, commit, use that commit in step 5, and send that module's agents again.

Stuck: the same review has failed twice, so more patching won't help. Before any fix, add a `## Stuck` section to the contract with: one command that reproduces the newest finding, and its output; three to five ranked guesses at the root cause, each with what you'd see if it were true; the one you're acting on. Change the approach for that cause, not the symptom. If no guess holds up, say so, commit the contract and stop.

Notes: if the contract has a `## Notes for the next session` section, fix what you can in the build step or a fix step, delete the notes you fixed, and commit. They don't need a new critic review. After the code review has passed, fix one only if a user would notice, and empty the Code review line so the fix is reviewed. Keep a note that shows a finding was wrong.

If `bun run next` refuses, quote the refusal and stop. The one exception: a refusal about a Hand-off line you can fix without discarding anyone's work. Fix that line, commit, and run it again. Never discard or commit someone else's uncommitted changes to make it pass.

After each step, run `bun run next --brief` again. Carry on while it names this same feature and a Build step. Stop when it names anything else.

Never run a verify step marked "Owner only", and never write the Owner run line. Never run the critic as an agent of this session; you wrote the feature. The code review isn't the critic, and doesn't replace it.

A decision the brief, the contract and the code don't show goes in DECISIONS.md, with who made it.

Before you stop, rewrite PROGRESS.md, commit, and run `bun run done <id>`. If it says not done, keep going or say plainly why you can't. End your reply with the output of `bun run next --brief`.

One feature per session. Don't start the next one.
```

## Goal (a Build session that runs on its own; `bun run auto` sends it, and `bun run next --goal` prints it filled in)

By hand, run it in auto mode; `/goal` doesn't change permissions. It's one short line on purpose: a longer paste collapses, and Claude Code only sees a command at the very start of a message.
Don't use it for an interview or a critic session. Those need judgment, not persistence.

```
/goal Follow the Build prompt in PROMPTS.md for <id>, from step "<step>". Met when your latest message shows `bun run done <id>`, run after your last commit, printing "done: <id>". Also met if you've stopped and your latest message quotes one of these: a `bun run next` refusal you may not fix, a BRIEF.md line <id> conflicts with, a decision only Chuck can make, a code review that won't run, or a committed "Stuck" section saying no guess held up. Don't start the next step, act as the critic, run an "Owner only" step, or weaken a test. Stop after 30 turns.
```

## How a high-risk feature moves

A high-risk feature takes at least three build sessions and two critic sessions:
contract → critic → build and code review → critic → flip `passes`.
Each critic verdict with findings sends it back to a build session.
A failed owner run on a high-risk feature goes back to the critic, then to Chuck.

Every hand-off starts a fresh session. `bun run auto` does that. By hand: `/clear`, then `/next`.

## Critic (risk "high" features only, in a session that didn't build it)

```
You're reviewing feature <id>. You didn't write it.

Read BRIEF.md, contracts/<id>.md, the feature's entry in features.json, and the diff since <commit>.

<before building>  Is the contract complete? Does it add anything the brief puts Out of scope, or break a Given constraint? Do its proofs actually prove the outcome? If it lists modules, are the types and errors between them exact enough to build each one alone?
<after building>   Does the change do what the contract says? Does it stay inside the brief's Out of scope and Given constraints? Do the checks test the outcome, or just the code?

You may send one `verifier` agent per proof or verify step. It reports; you judge. Report only failures, each with evidence: a command and its output, or a file and line. Skip style. Don't edit code.

A finding fails the review only if it breaks the outcome, crosses the brief's scope or a Given constraint, loses or leaks data, or leaves a proof that doesn't prove what it claims. Anything else that's real goes in a `## Notes for the next session` section after Hand-off, numbered, with its evidence. Notes don't fail the review.

Write your verdict into the contract's Hand-off section: the Contract review line before building, the Diff review line after. Write `YYYY-MM-DD, none` if nothing fails. Otherwise write `YYYY-MM-DD, fails.` and number the findings below it. Commit the contract alone, with the message `<id>: contract review, none` or `<id>: contract review, fails` (diff review after building). End your reply with the output of `bun run next --brief`.
```

## Scaffolding review (at each new model release)

```
Read README.md "Scaffolding and safety limits".

Take the next standard-risk feature and build it in one session, without writing a contract. Then compare it with features built the full way:
- did the check pass first time?
- did the verify steps hold?
- were tests deleted or weakened?
- if it fanned out, did the modules fit together, and what did it cost next to building alone?
- did `/code-review` find a real bug that the check and the verifier missed?
- how much rework did it need?

Recommend which scaffolding to keep, loosen or remove: the contract step, one feature per session, the code review, the critic tier, fan-out, `/simplify`, the verifier. Never touch the boundaries table in CLAUDE.md. Report the result; don't change files.
```
