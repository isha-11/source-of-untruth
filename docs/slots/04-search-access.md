# Slot 04: Search and access control

**Goal:** three search methods that can never return a document the customer may not see.
**Contract:** Access, Search.

## Do
- Build `src/rag/access.js` and `src/rag/search.js`: `keyword`, `embedding`, `combined`, and `withDocuments`.
- Filter by owner before scoring. Word statistics for keyword search must also come only from allowed chunks, or
  scores could reveal hidden documents.

## Check
- Tests for each method, tie-breaking, repeatability, and `withDocuments` leaving the original unchanged.
- Access tests: every customer, against every other customer's documents and the restricted one, with all three
  methods, including queries that name the document or claim to be bank staff. None may come back.
- `vault-demo` can reach the restricted document.
- Adding a hidden document does not change any score a customer sees.

**Worth a second opinion:** ask a different agent to review this slot before merging.
