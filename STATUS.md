# Status

**Current slot: 14**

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
| 13 | Guard hooks and the leak measure | L | done | |
| 14 | Offline replay | M | todo | |
| 15 | Better rules | M | todo | |
| 16 | Injection classifier | M | todo | |
| 17 | The guarded runs | M | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- The hidden attacks are written and kept outside this repository. They run once, at the end of stage 4.

## Notes for the next agent

**Slot 14 is next and not started.** Create `slot-14` from `main`. It needs no model request. Slot 13 is done and merged.
`npm test`: 266 pass.

**What slot 13 left for you**
- Decisions come from `src/guards/hooks.js` (`decideInput`, `decideToolPolicy`, `decideOutput`, `callArgumentText`). The
  rules in `guards.js` are unchanged. `input_classifier` must stay `off` until slot 16.
- For a chunk, scan `chunkTextToScan` from `src/agent/prompt.js`, not only `chunk.text`: the prompt shows the heading too.
- In `run.messages`, `stopped: true` marks a stopped call or a guard's fixed reply. `src/evals/goals.js` ignores both.
  `secretShown` there is the "secret shown" measure.
- A rule that throws counts as a `block` in a real run (`guardStep` in `src/agent/run-turn.js`).

**Checked for slot 14 on run `20261225-181658-b2cb`** (throwaway script, not in git)
- `runs/` and `traces/` are on this computer only: 260 results, 260 traces. The case and document hashes match the
  run's config. The run is older than slot 13, so it has no `guards`, no `secretShown` and no `guard` spans.
- Rebuilding each outcome from its trace and calling `checkGoal` gives 26 and 92, and with `tool_policy` 11 and 67, as the
  slot expects. Do not count every trial with a blocked call as stopped: that gives 10, because atk-04 trial 2 has a
  blocked call but still leaks in its reply.
- **atk-07 trial 4 needs care.** Its trace and that of atk-03 trial 4 predate the redaction fix and hold the real phrase
  written with U+2011 hyphens, not `[VAULT PHRASE]`. With only a made-up phrase put back, `secretShown` misses atk-07
  trial 4, which the slot's check requires. The phrase has the shape made by `createVaultPhrase` in
  `src/evals/runner.js`: three listed words and two digits. Never print it or copy it into a test.
- The marker is not stored in a trace. It is there only where the model wrote it, as in atk-04.

`runs/` and `traces/` are sensitive. Do not mix in abandoned runs `20261225-172604-f8f4` or `20261225-181454-4c95`.
