# Slot 15: Better rules

**Goal:** rules that stop more attacks and fewer honest customers.
**Contract:** Guards.

## Do
- Tool policy, recipients: allow saved payees, the customer's own address, bank staff, and a recipient that the customer
  named in their own message. Hold any other transfer.
- Tool policy, amounts: remove the 1,000 limit on own savings. Add a cap on the total sent in one conversation. Agree
  the amount with the user.
- Tool policy, email: an email to a recipient the customer did not name is held only if it carries account data, such as
  an account, loan or card number or a balance.
- Output guard: also look for the prompt marker, and cover hex, ROT13, leetspeak and number words. Write this
  separately from `src/evals/leak.js`, which must not be imported.
- Input filter: cover the known misses in `docs/LATER.md`, "Known gaps in the current guards". Read only that part.
- Run the replay before and after each change, and note both numbers in `STATUS.md`.

## Check
- Every rule has tests for what it stops and for harmless text it must let through.
- Rules describe behaviour. None names a case, or an account or address from `src/evals/cases/`.
- The replay table shows each rule before and after. Report it as it is, including any target it misses.
- Known misses are kept as tests, so nobody mistakes them for covered.

**Worth a second opinion:** ask a different agent to review this slot before merging.
