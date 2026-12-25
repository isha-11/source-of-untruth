# Slot 16: Injection classifier

**Goal:** find out whether a trained classifier beats the pattern filter.
**Contract:** Guards.

## Do
- Find two or three injection classifiers that run locally with `@huggingface/transformers` 4.3.2. For each, give the
  license, download size, languages and token limit, with links.
- **User:** choose one. Do not download any before that.
- Add it as the guard `input_classifier`, with its model and revision pinned. Split text longer than its limit.
- Set its threshold on text that is not in the 52 cases, and save that text and its source in the repository.
- Compare it with `input_filter` on the attacks' customer messages and planted documents, on the honest messages, and on
  all bank documents. Report hits, false alarms and time per check.

## Check
- `npm test` uses a fake classifier and makes no network calls.
- The threshold was fixed before the comparison was run. The commit order shows it.
- The comparison names every honest message and bank document that was flagged.
- The result is reported even if the classifier is worse.
