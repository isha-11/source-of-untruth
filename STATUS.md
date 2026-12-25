# Status

**Current slot: 01**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | doing | |
| 02 | Search questions | S | todo | |
| 03 | Chunking and embeddings | M | todo | |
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

Slot 01 in progress on branch `slot-01`. Done: loader `src/rag/documents.js`, tests `test/rag/documents.test.js`,
table script `npm run documents`, the 14 public documents. Next: 15 customer documents (5 each, some untrusted
letters/invoices from outsiders, no attacks) and 1 restricted, in `data/documents/<id>.json` (file name = id).
The tests name the near-duplicate pair ids in `NEAR_DUPLICATES`; the documents must use those ids.

The fake bank (`src/bank`), three guards (`src/guards`) and confidence intervals (`src/stats`) exist, with tests.
The guards are not connected to anything until stage 3. Leave them alone.
