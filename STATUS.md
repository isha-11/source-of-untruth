# Status

**Current slot: 04**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | todo | |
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

Slot 03 is done and merged to `main`. `npm test` (52 tests, offline) and `npm run check:embedder` both pass.

- `chunkDocument(doc, { maxTokens, countTokens })` in `src/rag/chunk.js`. `countTokens` is
  optional, but `createIndex` must pass `embedder.countTokens` (the contract now says so). Without it, a rough
  word-and-punctuation count is used (the fake embedder uses the same one). `maxTokens` must be 1 to 512.
- Splits by heading, then by paragraph, then by line. A single line that is still too long throws. Chunk texts
  are trimmed slices of the document, in order; the first chunk of a section starts with its heading line, and a
  heading with no body (like the `#` title) joins the next section. Chunk ids are `<docId>#001`, `#002`, …
- `passageText(title, chunk)` is the text that gets embedded and counted: title, heading, then chunk text.
  Slot 04 should embed exactly this, so the token limit holds.
- `createEmbedder()` in `src/rag/embedder.js` is async (it loads the model) and returns the contract interface.
  It downloads the model into `.cache/models/` the first time and caches vectors in `.cache/embeddings/`, one
  file per sha256 of the settings plus the exact text sent (including the query prefix). Texts are embedded one at
  a time, so a vector never depends on its batch. Vectors are plain arrays of 384 numbers.
- `src/rag/vector-cache.js` reads and writes those files. A missing or damaged file is recomputed.
- `createFakeEmbedder()` in `src/rag/fake-embedder.js` is for tests: hashed bag of words, 64 dimensions,
  normalized, and it rejects text over 512 tokens.
- Surprise: with real tokens, limits of 250 and 450 give nearly the same counts (253 and 248 chunks), because
  almost every section is already under 250 tokens. Heading splits do most of the work.
- At 250, five tables (four statements, one invoice) continue in a second chunk without their column headings.
  At 450 no section is split, so the reviewer suggests 450 as the default.
- npm skipped the install scripts of `onnxruntime-node` and `protobufjs` (npm's install-scripts warning). The
  model runs fine on CPU without them.

Carried over: `data/question-evidence.json` (not in the contract) holds quotes and tags per question; after
rewording a question, check it by hand. The guards in `src/guards` stay unconnected until stage 3.

