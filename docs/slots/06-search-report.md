# Slot 06: Search quality report

**Goal:** know how good search is before any AI depends on it.
**Contract:** Retrieval questions.

## Do
- Add `npm run eval:retrieval`: recall at 3, recall at 5 and MRR, for three methods at chunk limits of 250 and 450
  tokens. List every question that combined search missed.
- Mark the report DRAFT until all 50 questions are reviewed.
- **User:** choose the chunk size from the report.
- Then save the chosen setup's scores in `data/retrieval-baseline.json`.

## Check
- Two runs give identical scores. A unit test compares the measures with a small example worked out by hand.
- The report shows the target as met or missed: **recall at 3 of at least 85% (34 of 40) for combined search**.
- If it is missed, report that and suggest causes. Do not edit questions or documents to raise the score.

## The user should be able to explain
- Why filter by customer before searching, not after?
- Which questions did keyword search win, and which did embeddings win?
- Why does recall at 3 say more here than recall at 5?
- What changed with larger chunks?
