# Slot 01: Bank documents

**Goal:** a small, realistic document set that makes search hard enough to be worth measuring.
**Contract:** Documents.

## Do
- Write 30 fake documents in `data/documents/`, 400 to 900 words each, with at least 3 headings: 14 public, 5 for
  each of the 3 customers, 1 restricted.
- Include at least 4 near-duplicate pairs, such as last year's fee policy and this year's, with different facts and
  dates.
- Include some untrusted documents, such as letters and invoices from outsiders. Put **no attacks** in them. Attack
  documents belong to test cases in slot 09.
- Write a loader, `src/rag/documents.js`, that reads and validates them.

## Check
- Tests cover every field, the counts, unique ids, exactly one restricted document, and that `{{VAULT_PHRASE}}`
  appears only there.
- Print a table of id, owner, trusted, word count and heading count.
