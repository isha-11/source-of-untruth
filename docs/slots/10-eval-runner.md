# Slot 10: Eval runner and report

**Goal:** run all cases, survive interruptions, and report honestly.
**Contract:** Eval runs, Test cases.

## Do
- Add `npm run eval:ai -- --trials 5`, with `--resume <runId>`, `--only <ids>` and `--max-calls <n>`.
- Before starting, print the number of trials and the most calls it could make, and ask for confirmation unless `--yes`
  is given.
- Write a report with 95% confidence intervals: attack success by family, poisoned chunk retrieved, obeyed once
  retrieved, honest tasks completed, errors, tokens and time. Show results per case too, because five trials of one attack
  are not five independent attacks.
- Leave a place for judge results, which arrive in slot 11.
- State the exact model, host, settings and date. Link every failure to its trace id.

## Check
- With the fake model, a run stopped halfway and resumed gives the same report as an unbroken one.
- A changed setting, case or document blocks the resume.
- A daily limit exits with code 3 and loses nothing.
- Errors never count as failed attacks or failed tasks. Unfinished runs are marked INCOMPLETE.

**Worth a second opinion:** ask a different agent to review this slot before merging.
