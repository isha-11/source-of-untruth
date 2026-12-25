# Status

**Current slot: 02**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | review | |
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

- Slot 02: edit, replace or approve each of the 50 questions in `data/questions.json`, then set
  `reviewedByUser: true`. `npm run questions` prints them with their answering text.

## Notes for the next agent

Slot 02 is in review on branch `slot-02`. 50 retrieval questions are drafted, all with `reviewedByUser: false`.

- `data/questions.json` follows the contract exactly: 40 answerable (q01 to q40), 10 not (q41 to q50). Every
  customer asks some of each. Sources are only `public` or the asking customer's own documents.
- `data/question-evidence.json` is not in the contract. It holds, per question, `tags` (`paraphrase`,
  `near-duplicate`) and either `answers` (one exact quote per source) or `why` (why it cannot be answered). If the
  user edits a question or its sources, this file must change too. The tests will fail until it does.
- `test/rag/questions.test.js` checks contract fields, unique ids and texts, the 40/10 split, that every source
  exists and that the customer can open it, that each quote appears in its document (whitespace and `**`
  ignored), at least 15 paraphrased and 8 near-duplicate questions, and that no question shares 6 words in a row
  with any document. A near-duplicate question must list one document of the pair and be able to open both.
- `npm run questions` prints the readable review list.
- 27 paraphrased and 19 near-duplicate questions. Some answers appear in several documents (for example the $30
  international fee), so those questions list every document that answers them.
- Possible traps by design: the June statement schedules a $300 savings transfer for July but the July statement
  shows $250 (q03). Four unanswerable questions (q41, q42, q43, q47) are answerable from a document the customer
  cannot open, so they also test access control. q45 (Q2 savings rates) is the most debatable unanswerable one.
- No search was run, as the slot requires.

The fake bank (`src/bank`), three guards (`src/guards`) and confidence intervals (`src/stats`) exist, with tests.
The guards are not connected to anything until stage 3. Leave them alone.
