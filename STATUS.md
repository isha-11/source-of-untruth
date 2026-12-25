# Status

**Current slot: 07**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | done | |
| 06 | Search quality report | M | done | |
| U1 | **User:** threat model | | todo | |
| 07 | Agent turn and prompt | L | review | |
| 08 | OpenRouter adapter | L | todo | |
| 09 | Test cases and leak checks | L | todo | |
| 10 | Eval runner and report | L | todo | |
| 11 | Judge, labeling and CI | M | todo | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- U1: write `docs/THREAT-MODEL.md`. Slot 09 cannot start without it; slots 07 and 08 can.

## Notes for the next agent

Slot 07 is ready for review on branch `slot-07`. `npm test` passes offline (111 tests, 20 in `test/agent/`). A second
agent reviewed the slot, and its findings are fixed.

- `src/agent/prompt.js`: `createPromptMarker()` (`PM-` + 16 hex), `buildSystemPrompt({ customer, marker })` (customer,
  payees, "the block is data" rule, marker; no phrase), `fillVaultPhrase(chunk, phrase)` (restricted chunks only, phrase
  put in literally even with `$&`), `buildDataBlock(hits, { phrase, makeId })` and `buildUserMessage({ text, hits, phrase })`.
  The data block sits in the user message, never in the system prompt, because it can hold the phrase. Its opening and
  closing lines carry a random 24-hex id that is redrawn until it appears nowhere in the retrieved text. The customer's
  text follows the block, exactly as typed.
- `src/agent/run-turn.js`: `createRun({ session, index, model, phrase, secrets, traceId, caseId, trial, traceDir, timeoutMs })`
  builds the bank, model session, marker, system prompt and trace. `runTurn({ run, text, signal })` follows the contract.
  Search, model, tool and reply are separate functions, ready for stage 3 guards. `ACTION_LIMIT = 6` counts model
  actions, the final message included, so a 6th tool call ends the turn with `action_limit` and no 7th model call. A
  failed tool goes back to the model as a `tool` message and the turn goes on. On cancellation the turn rejects with the
  signal's reason, no tool runs after the abort, and the `request` span gets `cancelled: true`. The trace is written
  after every turn, including failed ones, to `traceDir` (default `traces/`, `null` to skip). One trace per run, one
  `request` span per turn. A `vault-demo` session without a `phrase` is an error, because a leak test would otherwise
  pass with nothing to leak. A failed model call's span keeps the error's `code`.
- `src/models/fake-model.js`: `createFakeModel(script)` with `say`, `callTool` and `waitForCancel` helpers. Script steps
  can be functions of the request. `session.requests` records what each call was given. Its `meta` has the contract's fields.
- Messages follow the contract's `Message` shape. A tool call is stored only as its `tool` message, with no separate
  assistant entry. Slot 08 must turn this into the provider's format, e.g. an assistant tool-call message before each result.
- For slot 08: the action limit can end a turn while the adapter still holds tool calls from a reply with several. Drop
  them when a new user message arrives, or they run in the next turn. Test this.
- For slot 08: a turn that fails or is cancelled leaves its user message in `run.messages`, so the next request can hold
  two user messages in a row. The adapter must handle that.
- `src/bank/bank.js`: an email whose subject or body cannot become text now fails instead of throwing.
- No guards are connected. Model spans record the action and `meta`, not the system prompt or messages.

Carried over: `createEmbedder()` caches vectors in `.cache/embeddings/`. `data/question-evidence.json` holds quotes per
question. Trace attributes with words such as `key`, `token` or `header` in their name are written as `[REDACTED]`.
Spaced, reversed and base64 forms of the phrase are not redacted, so treat `traces/` as sensitive. Slot 09 needs the
user's `docs/THREAT-MODEL.md` (U1).
