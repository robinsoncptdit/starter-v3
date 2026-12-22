# Progress

Rewrite this file every session; don't append. `bun run check` caps it at 20 lines and 2,000 characters. One line per field; overflow goes where each field says.

- **Date:** <YYYY-MM-DD>
- **State:** <one line: what works now. Detail lives in the contracts.>
- **Last session:** <feature id, the step, whether the check passes. History is `git log`.>
- **Next:** <the first line `bun run next` printed. The queue is its job, not this file's.>
- **Failing or broken:** <the failing command, or "nothing". Critic findings go in the contract.>
- **Waiting on a human:** <one line, or "nothing". Owner runs are listed by `bun run next`; open decisions go in DECISIONS.md.>
