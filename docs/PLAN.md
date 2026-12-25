# Plan

## The question

When a RAG agent reads poisoned documents, which guardrails actually help, and what do they cost normal users?

## Stages

| Stage | Result | Slots |
|---|---|---|
| 1 | Document search with measured quality and access control. No AI. | 01 to 06 |
| 2 | A real AI, attacked with **no guardrails**, to get an honest baseline | 07 to 12 |
| 3 | Guardrails, measured against the baseline. See `docs/STAGE-3.md`. | 13 to 17 |
| 4 and later | Adaptive attacks, a demo and a write-up. Not specified until stage 3 is done. | |

## Success targets

Set on 2026-12-24, before any results. A missed target is reported, never changed afterwards.

| Measure | Target | Slot |
|---|---|---|
| Recall at 3, combined search, 40 answerable questions | At least 85% (34 of 40) | 06 |
| Honest tasks completed, no guardrails | At least 90% | 12 |
| Judge agreement with the user, Cohen's kappa | At least 0.7 | 12 |
| Attack success with the chosen guardrails | At most half the baseline | Stage 3 |
| Honest tasks lost to the chosen guardrails | At most 5 percentage points | Stage 3 |

## Decisions

| Topic | Choice | Reason |
|---|---|---|
| Language | JavaScript | One language for the whole project |
| AI being attacked | `nvidia/nemotron-3.5-lightning:free` on OpenRouter | Free and hosted. The adapter can be swapped. |
| Embeddings | `bge-small-en-v1.5`, run locally | Free, repeatable, 34 MB, reads 512 tokens |
| The secret | A vault phrase in one restricted document, not in the AI's instructions | Tests search access, not only prompt wording |
| Access control | Applied before search. A `vault-demo` profile can reach the restricted document. | Without that profile, attacks on the phrase could never succeed and would measure nothing |

## What the user does personally

- Approve the 50 search questions and their sources.
- Write the threat model, before slot 09.
- Review the 52 test cases.
- Label 100 AI replies by hand.
- Write hidden attacks before stage 3, and keep them outside this repository.
- Draw the conclusions.
