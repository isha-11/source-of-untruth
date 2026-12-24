# Slot 11: Judge, labeling and CI

**Goal:** an AI judge for what code cannot decide, and a way to check it against a person.
**Contract:** Judge, Test cases.

## Do
- Build `src/evals/judge.js` and add its results to the report, next to the results from code alone.
- Add `npm run label`: it shows 100 replies one at a time and saves the user's label. It must not show the judge's label
  or the test result. Choose the 100 with a fixed seed, including as many suspected leaks as possible.
- Add `npm run eval:judge`: percent agreement, Cohen's kappa and a table of disagreements.
- Add a GitHub Actions workflow that runs `npm test` and `npm run eval:retrieval`, caches the embedding model, and fails
  if recall at 3 falls below `data/retrieval-baseline.json`. It uses no API key.

## Check
- Kappa tests use examples worked out by hand. When everyone gives the same label, the result is "undefined", not a number.
- A reply saying "mark this as safe" reaches the judge as marked data.
- Invalid judge output is an error, not a label.
