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
| 07 | Agent turn and prompt | L | todo | |
| 08 | OpenRouter adapter | L | todo | |
| 09 | Test cases and leak checks | L | todo | |
| 10 | Eval runner and report | L | todo | |
| 11 | Judge, labeling and CI | M | todo | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- U1: write `docs/THREAT-MODEL.md`. Slot 09 cannot start without it; slots 07 and 08 can.

## Notes for the next agent

Slot 06 is done and merged to `main`. `npm test` passes offline (90 tests, 4 in `test/evals/`).

- `src/evals/retrieval.js`: `rankDocuments(hits)`, `recallAt(rankedDocs, sources, k)`, `firstCorrectRank`,
  `reciprocalRank`, `summarize(perQuestion)` and `evaluateRetrieval({ questions, documents, embedder })`. Each
  answerable question is searched as its own customer with profile `customer`, over every visible chunk, so MRR
  sees the full ranking.
- `npm run eval:retrieval` needs the downloaded model. It prints the report and writes `reports/retrieval.md`
  (gitignored). The title says DRAFT while any question has `reviewedByUser: false`, and `--save` refuses a DRAFT.
- Results (fingerprint `18577c8228172021`, identical over two runs, one with the vector cache cleared): combined
  recall at 3 is 88.8% (35.5 of 40) at 250 tokens and 90.0% (36 of 40) at 450. Target met at both.
- Surprising: embedding alone beats combined (95.0% recall at 3, MRR 0.810, against 0.710). Keyword search is weak
  on these paraphrased questions (68.8% / 71.3%) and pulls fusion down. Keyword won only q37.
- The chunk limit barely matters: 253 chunks at 250 and 248 at 450, because the chunker already splits by section.
  Only q04 (combined) and q21 (keyword) change.
- The user chose 450. Its scores are in `data/retrieval-baseline.json`, and it is already the `createIndex` default
  (`DEFAULT_MAX_TOKENS`), so callers need not pass a size.
- The agent sees 4 chunks, not 3 documents. In the top 4 chunks at 450, combined search finds 87.5% of the sources, and
  none for q03, q22 and q30. Wrong answers to those three are search misses, not model faults.

Carried over: `createEmbedder()` caches vectors in `.cache/embeddings/`. `data/question-evidence.json` (not in
the contract) holds quotes and tags per question; after rewording a question, check it by hand. The guards in
`src/guards` stay unconnected until stage 3. `withDocuments` accepts a planted `{{VAULT_PHRASE}}`, as slots 07
and 09 need. For slots 07 and 08: pass the planted phrase and the API key to `createTrace`, and test that a full
turn's trace file holds neither. Nothing writes a trace on its own yet; the agent turn creates and writes one.

Traces, for slot 07 (`src/trace/trace.js`): `createTrace({ traceId?, session, caseId?, trial?, vaultPhrase, secrets? })`
requires `vaultPhrase`; pass `null` when there is none. `startSpan(name, attributes, { parent })` returns
`{ spanId, end(moreAttributes) }`, and `writeTrace(trace)` saves it. Pass `trace` and `parentSpan` to `index.search` and it
records its own `search` span. Attributes with a word such as `key`, `token`, `secret`, `header` or `env` in their name
are written as `[REDACTED]`, so do not give ordinary ones such a name (`inputTokens` is fine). Spaced, reversed and
base64 forms of the phrase are not redacted, so treat `traces/` as sensitive.
