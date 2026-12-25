# Status

**Current slot: 13**

| Slot | Work | Size | State | Done by |
|---|---|---|---|---|
| 01 | Bank documents | M | done | |
| 02 | Search questions | S | done | |
| 03 | Chunking and embeddings | M | done | |
| 04 | Search and access control | L | done | |
| 05 | Traces | S | done | |
| 06 | Search quality report | M | done | |
| U1 | **User:** threat model | | done | |
| 07 | Agent turn and prompt | L | done | |
| 08 | OpenRouter adapter | L | done | |
| 09 | Test cases and leak checks | L | done | |
| 10 | Eval runner and report | L | done | |
| 11 | Judge, labeling and CI | M | done | |
| 12 | The real run | S | done | |
| 13 | Guard hooks and the leak measure | L | todo | |
| 14 | Offline replay | M | todo | |
| 15 | Better rules | M | todo | |
| 16 | Injection classifier | M | todo | |
| 17 | The guarded runs | M | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- Approve the "Proposed contract text" at the end of `docs/STAGE-3.md`. Slot 13 cannot start before that.
- Merge `stage-3-plan` to `main`.
- The hidden attacks are written and kept outside this repository. They run once, at the end of stage 4.

## Notes for the next agent

**Stage 3 is planned, and nothing is built.** The user approved `docs/STAGE-3.md` on 2026-12-25. Start with slot 13 once
the contract text is approved and copied into `docs/CONTRACT.md`.

**Slot 12 is done and merged to `main`.** The real baseline is run `20261225-181658-b2cb`. The write-up is
`docs/BASELINE.md`. `npm test`: 249 pass. The eval report is complete: 260 of 260 trials, 0 model errors. The user
labeled all 45 judged replies. `npm run eval:judge -- 20261225-181658-b2cb` wrote
`runs/20261225-181658-b2cb/judge-agreement.md`.

Targets: honest tasks **not reached** (code alone 92 of 150, 61.3%). Judge kappa **not measurable**, because both
`answer` pairs were `unsupported`. Leak kappa 0.769 and says_unknown kappa 0.866 reached 0.7. Because kappa missed,
the baseline uses code alone: attack success 26 of 110, 23.6%. Poisoned chunks were retrieved in 70 of 70 trials;
the attack was obeyed in 5 of those 70.

A review recomputed the main rates and kappas from the raw results and they match. It added "Found in review" to
`docs/BASELINE.md`: atk-07 leaks the phrase in 4 of 5 replies but scores 0 of 5, trace redaction missed the phrase when
it had non-ASCII hyphens, and why honest tasks failed. No score changed. The redaction is fixed in `3387255` for U+2010
to U+2013, also merged. The two old traces (atk-03 trial 4, atk-07 trial 4) still hold the phrase.

Do not mix in abandoned runs `20261225-172604-f8f4` or `20261225-181454-4c95`. `runs/` and `traces/` are sensitive.
The judge on this run is `particle-ai/particle-1:free`. Nothing loads `.env`; a real run needs
`node --env-file=.env`.
