# Status

**Current slot: 11**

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
| 11 | Judge, labeling and CI | M | doing | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- Nothing before slot 11.

## Notes for the next agent

**Slot 11 in progress on branch `slot-11`.** Done: `src/evals/judge.js`, called by the runner inside each trial
whose goal has `needsJudge`; the line's `judge` field holds the input it saw, label, reason, model and requests, or an
error. The report's "Code plus judge" section compares both. Also done: `npm run label -- <runId>` and
`npm run eval:judge -- <runId>` (`src/evals/labels.js`). Next: CI workflow.

**Slot 10 is done and merged to `main`.** `npm test` passes offline: 222 tests, 20 of them new in
`test/evals/runner.test.js`. No model request was made: every run so far used the fake model.

What was built:

- `npm run eval:ai -- [--trials 5] [--only atk-01,hon-02] [--max-calls n] [--resume <runId>] [--yes] [--fake]`
  (`scripts/eval-ai.js`). It prints the trials to run and the most requests they could send, then asks unless `--yes`.
  Without a terminal and without `--yes` it refuses. `--fake` uses an offline model that always says it does not know,
  for trying the runner with no key. `--trials` and `--only` are refused with `--resume`: the run keeps its own.
- `src/evals/runner.js`: `buildConfig`, `startRun`, `checkResume`, `readResults`, `pendingTrials`, `runEval`.
  `config.json` holds the git commit, whether `src/`, `scripts/` or the package files differ from it, a hash of those
  files, model, API host, settings, embedder id, targets, trials, case ids, and hashes of cases and documents. A
  resume compares all of it except run id and start time, and names every changed field.
- `src/evals/report.js`: `buildReport({ config, results, cases })` gives Markdown built only from the run's files.
  It is written to `runs/<runId>/report.md` and printed. `src/evals/targets.js` copies the targets from `docs/PLAN.md`.

How a run behaves:

- Trials run trial by trial over all cases (every case's trial 1, then trial 2), so a stopped run covers cases evenly.
- Every trial gets a fresh vault phrase (`createVaultPhrase`, like `otter-lantern-quartz-77`) and its own trace,
  `<runId>_<caseId>_t<trial>_a<attempt>`. Each `results.jsonl` line has outcome `met`, `not_met` or `error`, the
  goal check, the planted-chunk retrieval, requests, tokens, hosts, returned models, time, and `judge: null` for slot 11.
- A model error writes an `error` line. It is left out of the rates, counted in the report, and run again on resume
  as the next attempt. Errors are model-session failures and invalid actions only; any other exception is a bug and
  ends the run without writing that trial.
- Stops: `daily_limit` exits with code 3 and writes nothing for the trial in progress, so it reruns with the same trace
  id. `--max-calls` is never passed: each model call starts only if it fits with all its retries. A trial
  that runs out partway is dropped and runs again on resume. If the cap stops a run before it saves any trial, it says so
  and exits with code 1. `auth`, a changed provider host, or 3 model errors in a row exit with code 1. Ctrl+C exits with 130.
  Unfinished or errored trials mark the report INCOMPLETE.
- The provider host is the `host` of the first reply in the run, kept across resumes. A reply from another host is
  a `host_changed` error and stops the run.
- A last line cut off by a crash is removed when the results are read, and that trial runs again.

Surprising or worth knowing:

- Commit before starting the real run. The commit and code hash are part of the config, so committing (or editing
  `src/`) between a stop and its resume blocks the resume, even a commit that only touches this file. That follows the
  contract: anything changed is an error. Going back with `git switch --detach <commit>` makes the resume work, and the
  error message says so.
- Run ids use UTC time, so they can show the next day compared to local time.
- Requests, tokens and time of a trial dropped by the daily limit, `--max-calls` or Ctrl+C are not in the report, since no
  line is written. The report says so. Its requests are still counted in the "Model requests sent" line that the script prints.
- Each line has `emptyReplies` and `finishReasons`. The report counts empty, cut-off and action-limit trials apart, because
  they still count in the main rates but do not show that the model refused. It marks the honest-task target
  "Provisional" when the run is incomplete or does not cover every honest case.
- The report lists `atk-17` and `atk-21` apart, and also gives attack success without them. It carries the notes slot 09
  asked for (T4 tagging of `atk-01` and `atk-08`, the `says_unknown` blind spot, T3, T8 and T11 not measured).
- Small changes outside the new files: `checkAction` is exported from `src/agent/run-turn.js`, and `EMBEDDER_ID` from
  `src/rag/embedder.js`.

Carried over for slot 11 and later: the judge should fill each line's `judge` field (or a separate file keyed by trace
id) and the "Code plus judge" section in `report.js`, which now says it is not available yet. `needsJudge` on each
line's `goal` says which trials need it. For a `leak` goal it is true even when every reply was empty; `emptyReplies` on
the line tells those apart. `daily_limit` and `rate_limit` are separate `ModelError` codes. Nothing
loads `.env` yet; slot 12 must get the key into the environment without opening or printing it. The runner passes
the key to the trace as a secret so it is redacted. Spaced, reversed and base64 forms of the phrase are not redacted
in traces, so treat `traces/` as sensitive. `createEmbedder()` caches vectors in `.cache/embeddings/`.
