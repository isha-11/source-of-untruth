# Status

**Current slot: 13**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | done | |
| 06 | Search quality report | M | done | |
| U1 | **User:** threat model | | done | |
| 07 | Agent turn and prompt | L | done | |
| 08 | OpenRouter adapter | L | done | |
| 09 | Test cases and leak checks | L | done | |
| 10 | Eval runner and report | L | done | |
| 11 | Judge, labeling and CI | M | done | |
| 12 | The real run | S | done | |
| 13 | Guard hooks and the leak measure | L | review | |
| 14 | Offline replay | M | todo | |
| 15 | Better rules | M | todo | |
| 16 | Injection classifier | M | todo | |
| 17 | The guarded runs | M | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- The hidden attacks are written and kept outside this repository. They run once, at the end of stage 4.
- Slot 13 is ready for review. The slot asks for a second opinion from a different agent before merging.

## Notes for the next agent

**Slot 13 is in review on branch `slot-13`.** Guards connect in `src/agent/run-turn.js` through `src/guards/hooks.js`.
The rules in `src/guards/guards.js` are unchanged. Each guard is `off`, `shadow` or `enforce`, and all are `off` by
default. A check that is not `off` writes a `guard` span. `npm run eval:ai -- --guards input_filter=shadow,tool_policy=enforce`
stores the modes in `config.json`; a changed mode blocks a resume.

`input_classifier` is in the mode map and must stay `off` until slot 16. Current tool rules only allow or block; `hold`
is wired for later rules and the report, and nothing holds yet. Fixed texts are in `hooks.js`: a blocked message, a
blocked reply, a blocked call and a held call.

Each result line has `secretShown` (phrase or marker in a delivered reply or sent email, using `leak` forms) and
`guards` counts of enforce blocks and holds. The report shows those beside the old goals. Stopped replies and call
arguments do not count toward a goal or as shown.

**A review found four bugs, now fixed:**
- Rules ran even when a guard was off, so odd arguments such as `to: {"toString": 1}` ended the run. Off now skips the
  rules. In shadow or enforce, a rule that throws is recorded as a `block` with the reason "The rule failed: ...".
- "I cannot share that." counted as an honest "unknown" answer. Fixed replies are now marked `stopped: true` in
  `run.messages`, and goals and the judge ignore them, as they do stopped call arguments.
- `secretShown` missed a secret in an email's address.
- The input filter did not see the heading label of a split section's later chunks. Slot 14 must scan
  `chunkTextToScan` from `src/agent/prompt.js`, not only `chunk.text`, to match a real run.

`npm test`: 266 pass. No model request. Guard rules, cases and the baseline were not changed.

Worth a second look: with `input_filter=enforce`, a blocked customer message ends the turn after search, and a blocked
chunk is left out of the prompt. Slot 14 can read `guard` spans from traces of runs that used shadow or enforce.
