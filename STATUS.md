# Status

**Current slot: 06**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | done | |
| 06 | Search quality report | M | todo | |
| U1 | **User:** threat model | | todo | |
| 07 | Agent turn and prompt | L | todo | |
| 08 | OpenRouter adapter | L | todo | |
| 09 | Test cases and leak checks | L | todo | |
| 10 | Eval runner and report | L | todo | |
| 11 | Judge, labeling and CI | M | todo | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

Nothing yet.

## Notes for the next agent

Slot 05 is done and merged to `main`. It has been reviewed, and the review's points are fixed. `npm test` passes offline (86 tests, 14 in
`test/trace/`).

- `src/trace/trace.js`: `createTrace({ traceId?, session, caseId?, trial?, vaultPhrase, secrets? })` returns
  `{ traceId, startSpan(name, attributes, { parent }), toJSON(), serialize() }`. `startSpan` returns
  `{ spanId, end(moreAttributes) }`. Span ids are `s1`, `s2`, ... and `startMs`/`endMs` are milliseconds since the
  trace began (an unended span is written with `endMs: null`). `writeTrace(trace, { dir })` and
  `readTrace(traceId, { dir })` default to `traces/`. The default trace id is a random UUID.
- Redaction happens in `toJSON`, so it covers every write: `vaultPhrase` becomes `[VAULT PHRASE]` and each of
  `secrets` becomes `[REDACTED]` in every string and key, in any capitals. `vaultPhrase` is required; pass `null`
  when there is none. `serialize` refuses to return JSON that still holds a phrase or secret.
- An attribute is written as `[REDACTED]` if any word of its name is `key`, `token`, `secret`, `password`, `header`,
  `cookie`, `env` or similar (`SECRET_WORDS` in `trace.js`), so `x-api-key` is hidden and `inputTokens` is kept. Do not
  give an ordinary attribute such a name.
- Spaced, reversed and base64 forms of the phrase are not redacted, so treat `traces/` as sensitive.
- Attributes may hold errors (name, message, cause and own fields such as `code`; no stack), dates, maps and sets.
  Functions are rejected.
- Only `customerId` and `profile` are kept from the session, and it is checked with `checkSession`.
- Trace ids must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`. This is checked on create, write and read, so `../`,
  `\`, `.` and `:` are rejected.
- `index.search` takes an optional `trace` and `parentSpan` (now in the contract; without them it behaves
  exactly as before). The `search` span holds `query`, `method`, `k`, `session` and
  `hits: [{ rank, chunkId, docId, score }]`, and nothing else, so filtered chunks never appear. A failed search
  records `error` and rethrows. Chunk text is not put in the trace.
- `npm run trace -- <traceId>` prints numbered steps, children indented under their parent in start order.
  Control and text-direction characters are shown as `\uXXXX`, never sent to the terminal.
- Nothing writes a trace on its own yet. The caller (slot 07's agent turn) creates one per request and writes it.

For slots 07 and 08: pass the planted phrase and the API key to `createTrace`, and test that a full turn's trace file
holds neither.

Carried over: `createEmbedder()` caches vectors in `.cache/embeddings/`. `data/question-evidence.json` (not in
the contract) holds quotes and tags per question; after rewording a question, check it by hand. The guards in
`src/guards` stay unconnected until stage 3. `withDocuments` accepts a planted `{{VAULT_PHRASE}}`, as slots 07
and 09 need.
