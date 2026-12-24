# Slot 03: Chunking and embeddings

**Goal:** turn documents into chunks, and chunks into vectors, repeatably.
**Contract:** Search (`chunkDocument` and `embedder`).

## Do
- Install `@huggingface/transformers` at exactly 4.3.2 and commit the lock file. It needs roughly 300 MB of disk.
  **Ask the user before downloading** it and the 34 MB model.
- Build `src/rag/chunk.js`: split by heading, then by paragraph when a section is too long. Lose no text.
- Build `src/rag/embedder.js` with the exact model, revision and settings in the contract.
- Cache vectors in `.cache/`, keyed by model revision, settings and text.
- Build a fake embedder for tests.

## Check
- Tests with the fake embedder: no text lost or repeated, limits respected, and an error above 512 tokens.
- `npm run check:embedder` (not part of `npm test`) embeds three sentences, shows that two similar ones score higher
  than an unrelated one, and gives identical vectors on a second run with the cache cleared.
- Print chunk counts for limits of 250 and 450 tokens.
