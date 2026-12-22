# F-xxx <title>: contract

Write this at the start of the feature, before any code, and keep it to one screen. For `risk: high`, a critic session reviews it before building starts. Fill each Hand-off line that doesn't apply with `n/a` when you write the contract.

## Outcome

<Copy it from features.json, word for word. `bun run check` compares them.>

## Approach

<Interfaces, data shapes, and the files you expect to touch. Only what this feature needs.>

## Modules

<!-- Keep n/a unless the work splits into two to five parts that share little code.
Agents build them side by side in one folder, so no two may own the same file.
Replace n/a with this, then run `bun run modules F-xxx`:

Shared types: `src/x/types.ts`

| Module | Owns | Tests |
|---|---|---|
| parse | `src/x/parse.ts` | `tests/x/parse.test.ts` |
| match | `src/x/match.ts` | `tests/x/match.test.ts` |

```ts
// The exact types between modules, the errors each throws and when,
// and the rules that always hold ("same input, same score").
```
-->

n/a

## Edge cases and failure behaviour

<Each case and what happens. Say what the user sees when it fails.>

## Proof

- Checks (these go in `features.json` `checks`):
  - `tests/...`: what it asserts
- Verify as a user: <steps, run against the real app>

## Out of scope for this feature

<What a later feature will do instead.>

## Hand-off

<!-- Filled in as the feature moves. Empty: not reached yet. n/a: doesn't apply
(Contract review and Diff review on a standard-risk feature; Owner run when no verify step starts "Owner only").
Code review is never n/a: the build session runs /code-review and records what it found, in the same form.
Contract review and Diff review: the critic writes "YYYY-MM-DD, none" or "YYYY-MM-DD, fails." and the findings below it.
Built: the build session writes the date it finished. Owner run: only `bun run owner <id>` writes it.
Optional, after Hand-off: a "Notes for the next session" section (findings that don't fail a review)
and a "Stuck" section (a build session after the same review fails twice). Keep Hand-off last in this template. -->

- Contract review:
- Built:
- Code review:
- Diff review:
- Owner run:
