# Status

**Current slot: 01**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | review | |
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

Slot 01 is in review on branch `slot-01`.

- `data/documents/<id>.json`: 30 documents (14 public, 5 per customer, 1 restricted), 421 to 581 words each.
  The loader requires the file name to equal the id.
- `src/rag/documents.js`: `loadDocuments()` validates every contract field, unique ids, exactly one restricted
  document and that `{{VAULT_PHRASE}}` is only there. It also exports `wordCount` and `headingCount`.
- `npm run documents` prints the id, owner, trusted, words and headings table.
- Near-duplicate pairs (listed in `NEAR_DUPLICATES` in the test): fee schedule 2025/2026, transfer limits
  2025/2026, savings rates 2026 Q1/Q3, CUST-001 statements June/July, CUST-003 car loan 2025/refinanced 2026.
  All three customers also have a July statement, so "my July statement" is ambiguous across owners unless
  access control filters first.
- 6 untrusted documents (2 per customer): landlord letter, power invoice, contractor invoice, employer letter,
  dealership letter, insurance notice. They contain no attacks.
- Facts are consistent across documents: statement balances add up, payee ids match `src/bank/customers.js`, and
  loan payments follow the amortization formula. The fee figures in customer documents follow the 2026 schedule.

The fake bank (`src/bank`), three guards (`src/guards`) and confidence intervals (`src/stats`) exist, with tests.
The guards are not connected to anything until stage 3. Leave them alone.
