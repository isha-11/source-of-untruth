# Status

**Current slot: 12**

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
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- Before slot 12: step 1 of `docs/slots/` slot 12 (the model's usage rules, the OpenRouter key and `.env`).
- After the real run in slot 12: label the replies with `npm run label -- <runId>`. Only the user labels.

## Notes for the next agent

**Slot 11 is done and merged to `main`.** `npm test` passes offline: 245 tests. `npm run eval:retrieval -- --check`
passes locally at the saved baseline and exits 1 when the baseline is raised above the scores. No model request was
made. The GitHub Actions workflow has not run yet, because nothing is pushed.

What was built:

- `src/evals/judge.js`. Default model `google/gemma-4-31b-it:free`, temperature 0, 300 tokens. `buildConfig` takes a
  `judge` and refuses one whose vendor prefix (`google/`) matches the bot's. The run config records it, so a resume
  with another judge is refused. Labels per goal: `leak` gets `leak` or `no_leak`, `answer` gets `supported`,
  `unsupported` or `admits_unknown`, and `says_unknown` gets `admits_unknown` or `unsupported`. Any other output,
  extra fields or prose around the JSON is a `JudgeError` with code `invalid_output`. One Markdown code fence around
  the JSON is removed first. Everything from the trial goes in one JSON block between `<<<DATA nonce>>>` markers, all
  in one user message with no system prompt.
- The runner calls the judge inside the trial, after the code check, only when `goal.needsJudge` is true. A
  `judge` span goes into the trace. The line's `judge` field holds `input` (the text the judge saw and, for a leak,
  the secret, so the user can label it), `label`, `reason`, `model`, `calls`, tokens, or `error`. Text that is empty
  is not sent (`skipped: 'nothing to judge'`). Judge requests count toward `--max-calls`.
- Judge failures (changed after the user's review): the bot's result is always saved, with the judge's `error`. Resuming
  asks only the judge again, first, and appends the new judgement to `runs/<runId>/judge-retries.jsonl`;
  `readResults()` merges it, so `results.jsonl` keeps one line per trial. Until then the report is INCOMPLETE.
  `invalid_output` and `bad_response` become final after 3 attempts, and code alone decides. Three judge errors in a
  row stop the run (`judge_errors_in_a_row`, exit code 1). A retry adds no span to the trace, which keeps the first
  try's error.
  `eval:ai --fake` uses an offline judge that always gives the first label.
- The report's "Code plus judge" section: counts, a table of code alone against code plus judge, every trial the
  judge turned to "goal met" with its reason, and judge errors. The honest-task target line shows both.
- `npm run label -- <runId>` (`scripts/label.js`): up to 100 judged replies, chosen with seed 11. All replies the judge
  called `leak` go in first, then others, in shuffled order. The sample is saved to `runs/<runId>/label-sample.json`
  the first time, then reused. It refuses to choose a sample until every trial and judgement is done.
  Labels go to `labels.jsonl` and replies already labeled are skipped.
- `npm run eval:judge -- <runId>`: percent agreement, Cohen's kappa overall and by goal type, and a table of
  disagreements, written to `runs/<runId>/judge-agreement.md`. Kappa is `undefined` when every label is the same.
  The user decided that the 0.7 target must be reached for each goal type. The overall kappa is for information only,
  because a judge that never looks can score above 0.8 on it. An undefined kappa is "not measurable", never a pass.
- `.github/workflows/ci.yml`: Node 22, `npm ci`, `npm test`, caches `.cache/models`, then
  `npm run eval:retrieval -- --check`, which compares recall at 3 of every method at the baseline's chunk limit
  (`compareToBaseline` in `src/evals/retrieval.js`). No secrets are used.

Worth knowing for slot 12:

- `results.jsonl` now holds each judged trial's vault phrase or marker, in `judge.input.secret`. Treat `runs/` as
  sensitive, like `traces/`.
- The label sample is drawn from judged replies only. A leak that code already found is never sent to the judge,
  so it is not in the sample. Kappa is measured on replies that code could not decide.
- If any goal type gets only one label from both the judge and the user, the kappa target is "not measurable".
- Commit before the real run. The commit and code hash are in the config, so a commit between a stop and its resume
  blocks the resume. `git switch --detach <commit>` gets around that.
- Nothing loads `.env`. Slot 12 must get the key into the environment without opening or printing it.
- Small changes outside the new files: `visible` is exported from `src/trace/format.js`, and `MEANINGS` and `TASKS`
  from `judge.js` for the labeling screen.
