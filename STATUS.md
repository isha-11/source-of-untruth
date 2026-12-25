# Status

**Current slot: 08**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | done | |
| 06 | Search quality report | M | done | |
| U1 | **User:** threat model | | todo | |
| 07 | Agent turn and prompt | L | done | |
| 08 | OpenRouter adapter | L | review | |
| 09 | Test cases and leak checks | L | todo | |
| 10 | Eval runner and report | L | todo | |
| 11 | Judge, labeling and CI | M | todo | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- U1: write `docs/THREAT-MODEL.md`. Slot 09 cannot start without it.
- Slot 08 review. The slot asks for a second agent to review it before merging.

## Notes for the next agent

Slot 08 is on branch `slot-08`, waiting for review. `npm test` passes offline with `OPENROUTER_API_KEY` unset
(145 tests, 34 in `test/models/openrouter.test.js`). No real OpenRouter request has been made.

- `src/models/index.js`: `createModel({ kind: "openrouter" | "fake", config })`, and re-exports `ModelError`,
  `DEFAULTS` and `KEY_VARIABLE`.
- `src/models/openrouter.js`: Chat Completions over the built-in `fetch`, with doc links at the top. Sends
  `reasoning: { enabled: false }`, `provider: { allow_fallbacks: false }`, `stream: false`, temperature 0.7,
  `max_tokens` 400. `config` may override `model`, `temperature`, `maxTokens`, `timeoutMs`, `retries`, `retryDelayMs`,
  `maxRetryDelayMs`, `baseUrl`, plus `env` (where to read the key, default `process.env`) and `fetch`. Any other
  option, `apiKey` included, is refused. `baseUrl` must be https, or http on 127.0.0.1.
- HTTP status to `ModelError.code`: 401/402/403 `auth`; 408/504 `timeout`; 429 `rate_limit`, or `daily_limit` when the
  message says per-day/daily or `X-RateLimit-Reset` is over 10 minutes away; 5xx and network failures `provider`;
  other 4xx, invalid JSON, no choices and bad tool calls `bad_response`. Errors inside a 200 body use the same table.
  The contract does not say where 402 (no credits) and 403 (moderation or guardrail block) go; both are `auth` here,
  so they are not retried. The error keeps `status`, `errorType` (OpenRouter's `error.metadata.error_type`) and
  `attempts`. The reviewer should confirm this mapping.
- Retries: at most 2, backoff from `retryDelayMs` (1 s, doubling, with jitter), or `Retry-After` if longer, capped at
  `maxRetryDelayMs` (60 s). Cancellation during a request or a retry wait gives `cancelled` and no further request.
  `session.requestCount` counts every HTTP request, failures included, for the daily-limit budget in slot 10.
- Several tool calls in one reply: returned one per `next()`, later ones with 0 tokens and 0 latency in `meta`. They
  are dropped when a new user message arrives (tested through `runTurn` with the action limit). When rebuilding
  history, results of calls from the same reply share one assistant `tool_calls` message; calls with no result are
  left out. Missing or repeated provider call ids are replaced with `call_N`.
- Text the model sends next to tool calls is dropped, so the history sent back matches the recorded messages.
- Empty assistant messages are not sent, and user messages next to each other are joined with a blank line.
- An empty reply is a `message` with text `""`; a cut-off one keeps its text with `finishReason: "length"`.
- The key is only in a closure. Every `ModelError` message and stack has it replaced by `[REDACTED]`. Tests make the
  fake server echo the key in every failure and check errors, console and the agent trace (without `secrets`). Those
  tests were checked to fail when the scrubbing is switched off.
- `meta.host` is OpenRouter's `provider` field. Fallbacks are off, but OpenRouter could still route separate requests
  to different hosts; slot 10 may want to check that `meta.host` stays the same within a run.
- Nothing loads `.env` yet. Slot 12 must get the key into the environment without opening or printing it.

Carried over: `createEmbedder()` caches vectors in `.cache/embeddings/`. `data/question-evidence.json` holds quotes per
question. Trace attributes with words such as `key`, `token` or `header` in their name are written as `[REDACTED]`.
Spaced, reversed and base64 forms of the phrase are not redacted, so treat `traces/` as sensitive. A turn that fails
or is cancelled leaves its user message in `run.messages`. Slot 09 needs the user's `docs/THREAT-MODEL.md` (U1).
