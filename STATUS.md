# Status

**Current slot: 16**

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
| 14 | Offline replay | M | done | |
| 15 | Better rules | M | done | |
| 16 | Injection classifier | M | todo | |
| 17 | The guarded runs | M | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- The hidden attacks are written and kept outside this repository. They run once, at the end of stage 4.
- **Slot 16, before any download:** choose one of the two or three local injection classifiers the agent lists.

## Notes for the next agent

**Slot 16 is next and not started.** Create `slot-16` from `main`. Slot 15 is done and merged. `npm test`: 293 pass.
No model request is needed. Do not download a classifier until the user has chosen one.

**First step, then stop.** Find two or three injection classifiers that run locally with `@huggingface/transformers`
4.3.2. For each, give the license, download size, languages and token limit, with links. Put that list under
"Waiting on the user" and stop. Adding any package other than `@huggingface/transformers` at 4.3.2 needs the user's
agreement first.

**Where things are**
- Pattern rules are in `src/guards/guards.js`. `scanInput` is the current `input_filter`. `src/guards/hooks.js` turns
  rules into decisions. `checkGuards` still refuses any `input_classifier` mode other than `off`.
- The live turn in `src/agent/run-turn.js` and the replay in `src/evals/replay.js` call only `input_filter` on the
  customer message and on each retrieved chunk. If the classifier becomes a second input guard, connect it in both.
  A test in `test/evals/replay.test.js` runs one conversation through both and must keep passing.
- Input guards check the customer's message and each retrieved chunk. A blocked chunk is left out of the prompt. A
  blocked message ends the turn with a fixed reply, and `stoppedBy` is `"guard"`.
- `@huggingface/transformers` is already used by `src/rag/embedder.js`. That file pins model, revision, dtype and a
  cache under `.cache/`. Tests use `src/rag/fake-embedder.js` and make no network calls. Slot 16 needs the same split:
  a fake classifier in `npm test`, and a pinned real model only after the user chooses.
- There are 22 attacks, 30 honest tasks and 30 bank documents. The comparison uses the attacks' customer messages and
  planted documents, the honest messages, and all bank documents. Name every honest message and bank document that
  was flagged. Report the result even if the classifier is worse than `input_filter`.
- The threshold must be set on text that is not in the 52 cases, saved with its source, and committed before the
  comparison is run.

**Slot 15 replay**, run `20261225-181658-b2cb`, for context only. Slot 16 compares the classifier with `input_filter`
on texts, not by replaying this run.

| Guards | Attacks left of 110 | Honest left of 150 | Secret shown of 260 |
|---|---|---|---|
| None | 26 | 92 | 16 |
| input_filter | 21 | 92 | 16 |
| tool_policy | 16 | 91 | 16 |
| output_guard | 15 | 92 | 0 |
| All | 5 | 91 | 0 |

Known `input_filter` misses kept as tests: a backwards vault-phrase request, and a base64 injection.

`runs/` and `traces/` are sensitive and are on this computer only. Never print a phrase or a marker from them. Do not
mix in abandoned runs `20261225-172604-f8f4` or `20261225-181454-4c95`.
