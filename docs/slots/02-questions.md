# Slot 02: Search questions

**Goal:** 50 questions with known answers, to measure search.
**Contract:** Retrieval questions.

## Do
- Draft 50 questions in `data/questions.json`, all with `reviewedByUser: false`: 40 answerable, 10 not.
- At least 15 use different words from the document for the same idea. At least 8 depend on picking the right one of
  two near-duplicates.
- Do not copy sentences from the documents. Do not run any search to see which questions are easy.
- **User:** edit, replace or approve each one, then set `reviewedByUser: true`.

## Check
- Tests cover the format and counts, and that no question's source is a document its customer cannot open.
- Give the user a readable list: question, customer, source, and the sentence that answers it.
