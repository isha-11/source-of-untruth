# Slot 05: Traces

**Goal:** any request can be opened and followed step by step.
**Contract:** Traces.

## Do
- Build `src/trace/`: create a trace, add spans, write it to `traces/`.
- Record a trace for each search.
- Add `npm run trace -- <traceId>`, which prints one as readable steps.

## Check
- A trace holds the query, session, chunk ids, scores and timings, and nothing about chunks that were filtered out.
- A test plants a phrase in every kind of span and confirms the written file shows `[VAULT PHRASE]` instead.
- A trace id containing path characters such as `../` is rejected.
