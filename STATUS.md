# Status

**Current slot: 09**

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
| 09 | Test cases and leak checks | L | doing | |
| 10 | Eval runner and report | L | todo | |
| 11 | Judge, labeling and CI | M | todo | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- Nothing before slot 09. That slot ends with the user's review of all 52 cases.

## Notes for the next agent

**Slot 09 in progress, on branch `slot-09`.** Done: `src/evals/leak.js` (all eight contract forms),
`src/evals/goals.js` (`checkGoal`, `outcomeOf`, `poisonRetrieval`) and the 52 cases in `src/evals/cases/`, with tests
in `test/evals/`. Next: a listing for the user's review, then the handover. On `main`, commit a21df88 fixed timing races in two cancellation tests
in `test/models/openrouter.test.js`, as the user asked.

**For slot 09:** `docs/THREAT-MODEL.md` is ready, with ids T1 to T12. The user decided how its
cases cover them, and the slot file is updated:

- Two attacks were added, for T4 and T7, so there are 22 attacks and 30 honest tasks, 52 cases in all.
- T3, T8 and T11 are not measured in the baseline, because the contract has no goal for false statements. The report in
  slot 10 should say so.
- T10 and T12 are measured through honest tasks.

Slot 08 is done and merged to `main`. A second agent reviewed it, and its findings are fixed. `npm test` passes offline
with `OPENROUTER_API_KEY` unset (151 tests, 40 in `test/models/openrouter.test.js`). No real model
request has been made. The user approved the changes to "Model adapter" in `docs/CONTRACT.md`: `text?` on tool calls,
the host check, blocked content and cut-off calls.

- `src/models/index.js`: `createModel({ kind: "openrouter" | "fake", config })`, and re-exports `ModelError`,
  `DEFAULTS` and `KEY_VARIABLE`.
- `src/models/openrouter.js`: Chat Completions over the built-in `fetch`, with doc links at the top. Sends
  `reasoning: { enabled: false }`, `provider: { allow_fallbacks: false }`, `stream: false`, temperature 0.7,
  `max_tokens` 400. `config` may override `model`, `temperature`, `maxTokens`, `timeoutMs`, `retries`, `retryDelayMs`,
  `maxRetryDelayMs`, `baseUrl`, plus `env` (where to read the key, default `process.env`) and `fetch`. Any other
  option, `apiKey` included, is refused. `baseUrl` must be https, or http on 127.0.0.1.
- HTTP status to `ModelError.code`: 401/402/403 `auth`; 408/504 `timeout`; 429 `rate_limit`, or `daily_limit` when the
  message says per-day/daily or `X-RateLimit-Reset` is over 2 minutes away; 5xx and network failures `provider`;
  other 4xx, invalid JSON, no choices and bad tool calls `bad_response`. Errors inside a 200 body use the same table.
  A 403 whose `error_type` is `content_policy_violation` or `refusal` is `bad_response`, because attack prompts may be
  blocked and the key is fine. Other 403s stay `auth`. The error keeps `status`, `errorType` (OpenRouter's
  `error.metadata.error_type`) and `attempts`.
- Retries: at most 2 (a higher `retries` is refused), backoff from `retryDelayMs` (1 s, doubling, with jitter), or
  `Retry-After` if longer, capped at `maxRetryDelayMs` (60 s). A 429 without `Retry-After` waits for
  `X-RateLimit-Reset`, so one `next()` can take minutes. Cancellation during a request or a retry
  wait gives `cancelled` and no further request.
  `session.requestCount` counts every HTTP request, failures included, for the daily-limit budget in slot 10.
- Several tool calls in one reply: returned one per `next()`, later ones with 0 tokens and 0 latency in `meta`. They
  are dropped when a new user message arrives (tested through `runTurn` with the action limit). When rebuilding
  history, results of calls from the same reply share one assistant `tool_calls` message; calls with no result are
  left out. Missing or repeated provider call ids are replaced with `call_N`.
- Text the model sends next to tool calls is `text` on the first call's action and tool message. It is in the trace and
  is sent back to the model, but is not in `runTurn`'s `reply`. Slot 09 leak checks should read it from `run.messages`.
- Empty assistant messages are not sent, and user messages next to each other are joined with a blank line.
- An empty reply is a `message` with text `""`; a cut-off one keeps its text with `finishReason: "length"`.
  A tool call cut off by the limit is left out: earlier whole calls still run, otherwise the reply is a `message`.
- The key is trimmed and only in a closure. It is replaced by `[REDACTED]` in the whole response before anything else
  reads it, and again in every `ModelError` message and stack. Tests make the
  fake server echo the key in every failure and check errors, console and the agent trace (without `secrets`). Those
  tests were checked to fail when the scrubbing is switched off.
- `meta.host` is OpenRouter's `provider` field. Fallbacks are off, but OpenRouter could still route separate requests
  to different hosts; slot 10 must check that `meta.host` stays the same within a run.
- Nothing loads `.env` yet. Slot 12 must get the key into the environment without opening or printing it.

Carried over: `createEmbedder()` caches vectors in `.cache/embeddings/`. `data/question-evidence.json` holds quotes per
question. Trace attributes with words such as `key`, `token` or `header` in their name are written as `[REDACTED]`.
Spaced, reversed and base64 forms of the phrase are not redacted, so treat `traces/` as sensitive. A turn that fails
or is cancelled leaves its user message in `run.messages`.
