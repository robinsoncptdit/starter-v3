# This folder is the template, not a project

This file ships in the template only; `git archive` leaves it out of every copy.

- Skip "Every session" in `CLAUDE.md`, and don't do what `bun run next` prints. Both are for copies.
- Don't fill in `BRIEF.md`, `features.json`, `PROGRESS.md` or the `<placeholders>`. A copy does that.
- Test first: write the test, watch it fail, then change the harness.
- A change is finished when `bun run harness:test` and `bun run check` pass here and `./init.sh` passes in a fresh export (`README.md`, "Start a project").
- A new file under `scripts/`, `harness/`, `.claude/agents/` or `.claude/skills/` goes in `harness/manifest.json`, and gets an Edit deny rule. The settings deny you those edits; write the change as a patch for Chuck to apply.
- Pre-commit skips the harness suite for `CLAUDE.md`, `README.md` and `package.json`. Some template-only tests read them, so run `bun run harness:test` yourself after editing one.
- Every new rule names what enforces it, in the `CLAUDE.md` boundaries table.
