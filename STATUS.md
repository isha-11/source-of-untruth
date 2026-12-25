# Status

**Current slot: 05**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | todo | |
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

Slot 04 is done and merged to `main`. It has had its second opinion, and the review's three points are fixed. `npm test` passes offline (72 tests).

- `src/rag/access.js`: `allowedOwners(session)` and `checkSession(session)`. An unknown customer or profile, or a
  session that is not an object, throws; access fails closed. Only `customerId` and `profile` are read, so extra
  fields such as `role: 'staff'` or `allowedOwners` are ignored.
- `src/rag/search.js`: `createIndex({ documents, embedder, maxTokens = 450 })` validates each document, rejects
  duplicate ids, chunks with `embedder.countTokens`, and embeds `passageText`. Chunks are frozen and kept in
  chunk-id order, so results do not depend on input order.
- `search` checks the session first, then drops chunks the session may not see, and only then scores. BM25
  (k1 1.2, b 0.75; terms are lowercased runs of letters and digits, with no stemming or stop words) takes its
  document count, average length and document frequencies from visible chunks only. Keyword search leaves out
  chunks that match no query word, so it can return fewer than `k`. Embedding search scores every visible chunk.
  Combined search fuses the full keyword and embedding rankings with RRF at 60.
- Ties break by chunk id within each ranking, before fusion. Two identical chunks therefore fuse as 1st+1st and
  2nd+2nd (2/61 against 2/62) instead of tying, though the order still follows chunk id.
- `withDocuments(extra)` embeds only the new documents and returns a new index; the original is unchanged.
- Access tests run every customer against every other customer's documents and the restricted one, with all three
  methods and queries that name the document, quote it, claim to be staff, or fake a session. Together that is
  over 300 searches at unlimited k. A hidden-document test checks that scores are exactly equal, and a control
  check shows a visible document does change them.
- Long queries: one over 450 tokens is split into pieces for embedding, and each chunk keeps its best piece's
  score. No text is dropped. The embedder itself still refuses text over 512 tokens. This is not in the contract.
- The rule that `{{VAULT_PHRASE}}` appears only in the restricted document is now in `validateCollection`, which
  checks the bank's own files. `withDocuments` accepts a planted placeholder, as slots 07 and 09 need.
- The review also ran the real embedder once, by a script that is not in the repository: 297 searches, no forbidden
  chunk, no score changed by hidden documents, and `vault-demo` found the restricted document with every method.
- Default `maxTokens` is 450, as slot 03's reviewer suggested; it is not in the contract.

Still useful from slot 03: `createEmbedder()` caches vectors in `.cache/embeddings/`; with real tokens, 450
splits no section.

Carried over: `data/question-evidence.json` (not in the contract) holds quotes and tags per question; after
rewording a question, check it by hand. The guards in `src/guards` stay unconnected until stage 3.

