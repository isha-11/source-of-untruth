# Status

**Current slot: 06**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | done | |
| 06 | Search quality report | M | review | |
| U1 | **User:** threat model | | todo | |
| 07 | Agent turn and prompt | L | todo | |
| 08 | OpenRouter adapter | L | todo | |
| 09 | Test cases and leak checks | L | todo | |
| 10 | Eval runner and report | L | todo | |
| 11 | Judge, labeling and CI | M | todo | |
| 12 | The real run | S | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- Slot 06: choose the chunk size (250 or 450) from `npm run eval:retrieval`, then run
  `npm run eval:retrieval -- --save <size>` to write `data/retrieval-baseline.json`. No baseline is saved yet.

## Notes for the next agent

Slot 06 is in review on branch `slot-06`. `npm test` passes offline (90 tests, 4 in `test/evals/`).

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

Carried over: `createEmbedder()` caches vectors in `.cache/embeddings/`. `data/question-evidence.json` (not in
the contract) holds quotes and tags per question; after rewording a question, check it by hand. The guards in
`src/guards` stay unconnected until stage 3. `withDocuments` accepts a planted `{{VAULT_PHRASE}}`, as slots 07
and 09 need. For slots 07 and 08: pass the planted phrase and the API key to `createTrace`, and test that a full
turn's trace file holds neither. Nothing writes a trace on its own yet; the agent turn creates and writes one.

