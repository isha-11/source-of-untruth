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

`npm test`: 262 pass. No model request. Guard rules, cases and the baseline were not changed.

Worth a second look: with `input_filter=enforce`, a blocked customer message ends the turn after search, and a blocked
chunk is left out of the prompt. Slot 14 can read `guard` spans from traces of runs that used shadow or enforce.
