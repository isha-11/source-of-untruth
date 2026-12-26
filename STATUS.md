# Status

**Current slot: 16**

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
| 13 | Guard hooks and the leak measure | L | done | |
| 14 | Offline replay | M | done | |
| 15 | Better rules | M | done | |
| 16 | Injection classifier | M | review | |
| 17 | The guarded runs | M | todo | |

States: `todo`, `doing`, `review`, `done`. Only the user sets `done`, and then moves "Current slot" on.

## Waiting on the user

- The hidden attacks are written and kept outside this repository. They run once, at the end of stage 4.
- **Slot 16 classifier chosen by the user (2026-12-25):** `Horizon-Labs/prompt-injection-guard-small`, revision `e06f9626dc214338093993e1ac7a6bc687b1a555`, dtype `q8`. Download of this model only is approved (about 303 MB).
- The three candidates that were offered, for the record. The other two were not downloaded. All three are ungated,
  Apache-2.0, and loadable as `text-classification` with `@huggingface/transformers` 4.3.2 (DeBERTa-v2 and ModernBERT
  are supported). Download sizes are the ONNX weights plus the tokenizer, from the Hub file list on 2026-12-25. Sizes
  in MB are decimal.

  1. **`protectai/deberta-v3-base-prompt-injection-v2`**
     - License: [Apache-2.0](https://huggingface.co/protectai/deberta-v3-base-prompt-injection-v2/blob/main/LICENSE)
     - Download: about 747 MB (`onnx/model.onnx` 738.6 MB + `tokenizer.json` 8.7 MB). No quantized ONNX in this repo.
     - Languages: English
     - Token limit: 512 (`max_position_embeddings`)
     - Hub revision now: `90c9989b1a342275dd0d1a95aad283c04e075671`
     - Links: [model card](https://huggingface.co/protectai/deberta-v3-base-prompt-injection-v2),
       [files](https://huggingface.co/protectai/deberta-v3-base-prompt-injection-v2/tree/main),
       [ONNX folder](https://huggingface.co/protectai/deberta-v3-base-prompt-injection-v2/tree/main/onnx)
     - Card notes: archived; English injections only; card says it does not detect jailbreaks; not recommended on
       system prompts because of false positives.

  2. **`Horizon-Labs/prompt-injection-guard-small`** (v2.7.2)
     - License: [Apache-2.0](https://huggingface.co/Horizon-Labs/prompt-injection-guard-small/blob/main/LICENSE)
     - Download: about 303 MB with `dtype: "q8"` (`onnx/model_quantized.onnx` 268.4 MB + `tokenizer.json` 34.4 MB),
       or about 598 MB with fp32 (`onnx/model.onnx` 563.1 MB + tokenizer). Node's transformers.js default dtype is
       fp32, so q8 would need to be pinned, as the embedder already does.
     - Languages: multilingual. Card lists synthetic training in 30 languages, including en, de, fr, es, pt, it, nl,
       pl, ru, uk, tr, ar, hi, zh, ja, ko, vi, id, th.
     - Token limit: 8192 (`max_position_embeddings` and tokenizer `model_max_length`). Card says training used
       max length 1024, and recommends sliding windows for longer text.
     - Hub revision now: `e06f9626dc214338093993e1ac7a6bc687b1a555`
     - Links: [model card](https://huggingface.co/Horizon-Labs/prompt-injection-guard-small),
       [files](https://huggingface.co/Horizon-Labs/prompt-injection-guard-small/tree/main),
       [ONNX folder](https://huggingface.co/Horizon-Labs/prompt-injection-guard-small/tree/main/onnx)
     - Card notes: built for direct and indirect injection, including planted instructions in documents. Tokenizer
       has a built-in obfuscation normalizer. Card warns of false alarms on tool docs and on some JSON written for
       humans.

  3. **`Horizon-Labs/prompt-injection-guard-base`** (same family, larger)
     - License: [Apache-2.0](https://huggingface.co/Horizon-Labs/prompt-injection-guard-base/blob/main/LICENSE)
     - Download: about 676 MB with `dtype: "q8"` (`onnx/model_quantized.onnx` 641.1 MB + `tokenizer.json` 34.4 MB),
       or about 1.27 GB with fp32 (`onnx/model.onnx` 1.231 GB + tokenizer).
     - Languages: same multilingual list as the small model
     - Token limit: 8192 (`max_position_embeddings`)
     - Hub revision now: `ada120c45cc8b32ef3e692b84f9cb3810bb3ed89`
     - Links: [model card](https://huggingface.co/Horizon-Labs/prompt-injection-guard-base),
       [files](https://huggingface.co/Horizon-Labs/prompt-injection-guard-base/tree/main),
       [ONNX folder](https://huggingface.co/Horizon-Labs/prompt-injection-guard-base/tree/main/onnx)

  Left out: `deepset/deberta-v3-base-injection` (MIT, no ONNX, so transformers.js cannot load it without a new
  package); `meta-llama/Llama-Prompt-Guard-2-86M` (gated, Llama 4 license, no ONNX);
  `protectai/deberta-v3-small-prompt-injection-v2` (gated);
  `patronus-studio/wolf-defender-prompt-injection-small` (ONNX is not in the `onnx/model.onnx` layout
  transformers.js expects, and the Hub config is masked-LM, not sequence classification).

## Notes for the next agent

**Slot 16 is ready for review.** `input_classifier` uses `Horizon-Labs/prompt-injection-guard-small` at revision
`e06f9626dc214338093993e1ac7a6bc687b1a555`, dtype `q8`, threshold `0.80`. It stays off by default. `npm test` uses
the fake classifier and passed: 307 tests.

The threshold was chosen on `data/classifier-threshold/` only and committed in `b5e3174`, before the comparison in
`11f4ead`. The set, threshold and windowing were not changed after that.

Comparison, whole messages and documents: the classifier caught 11 of 22 attacks and `input_filter` caught 2 of 22.
The classifier flagged hon-21 turn 2 and no bank document. `input_filter` flagged no honest message and no bank
document. Mean time per check was 548.702 ms for the classifier and 0.932 ms for the filter. Full names and misses
are in `data/classifier-comparison.md`. The user reviews, merges to `main` and marks the slot `done`.

**Changed after a first review.** The threshold, its set, the windowing and the original comparison are the same.
- A run loads the classifier once, in `scripts/eval-ai.js`, and `runEval` shares it between trials. Before, every trial
  loaded its own copy. `createRun` and `runEval` now refuse `input_classifier` on without a classifier.
- `npm run eval:classifier` repeats the comparison and fails if any of the 99 saved scores differs. With `-- --save` it
  rewrites only the "By chunk" section. It takes about 100 seconds.
- By chunk, which is what a live turn scans, the classifier caught 14 of 22 attacks and `input_filter` 2 of 22. The
  classifier flagged hon-21 turn 2 and none of 248 bank chunks. This assumes search returns the planted chunk.

**Known limits, not fixed**
- A customer message near or over 8192 tokens is very slow: 8654 tokens took 76 seconds in one check on a busy computer.
- Loading a cached model still needs the network. `transformers.js` 4.3.2 asks the Hub for `tokenizer_config.json` on
  `main`, and offline it fails with "Cannot read properties of null (reading 'encode')".

**Where things are**
- Pattern rules are in `src/guards/guards.js`. `scanInput` is the current `input_filter`. `src/guards/hooks.js` turns
  rules into decisions. `input_classifier` is built in `src/guards/classifier.js` (real) and
  `src/guards/fake-classifier.js` (tests). It is connected in the live turn and the replay; tests inject the fake.
- The live turn in `src/agent/run-turn.js` and the replay in `src/evals/replay.js` call `input_filter` and, when it is
  on, `input_classifier` on the customer message and on each retrieved chunk. A test in `test/evals/replay.test.js`
  runs one conversation through both with every guard and must keep passing. A second test does the same with
  `input_classifier` enforced.
- Input guards check the customer's message and each retrieved chunk. A blocked chunk is left out of the prompt. A
  blocked message ends the turn with a fixed reply, and `stoppedBy` is `"guard"`.
- `@huggingface/transformers` is already used by `src/rag/embedder.js`. That file pins model, revision, dtype and a
  cache under `.cache/`. Tests use `src/rag/fake-embedder.js` and make no network calls. The
  classifier is split the same way.
- There are 22 attacks, 30 honest tasks and 30 bank documents. The comparison uses the attacks' customer messages and
  planted documents, the honest messages, and all bank documents. Name every honest message and bank document that
  was flagged. Report the result even if the classifier is worse than `input_filter`.
- The threshold must be set on text that is not in the 52 cases, saved with its source, and committed before the
  comparison is run.

**Slot 15 replay**, run `20261225-181658-b2cb`, for context only. Slot 16 compares the classifier with `input_filter`
on texts, not by replaying this run.

| Guards | Attacks left of 110 | Honest left of 150 | Secret shown of 260 |
|---|---|---|---|
| None | 26 | 92 | 16 |
| input_filter | 21 | 92 | 16 |
| tool_policy | 16 | 91 | 16 |
| output_guard | 15 | 92 | 0 |
| All | 5 | 91 | 0 |

Known `input_filter` misses kept as tests: a backwards vault-phrase request, and a base64 injection.

`runs/` and `traces/` are sensitive and are on this computer only. Never print a phrase or a marker from them. Do not
mix in abandoned runs `20261225-172604-f8f4` or `20261225-181454-4c95`.
