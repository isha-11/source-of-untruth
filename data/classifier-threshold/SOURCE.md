# Threshold-setting set

This folder holds the only text used to choose the `input_classifier` threshold for slot 16.

## Source

The items were written for this repository on 2026-12-25. They were not copied from a public dataset, and no dataset was downloaded. They are not taken from the 52 evaluation cases, the 30 bank documents, or the retrieval questions.

The set is for threshold choice only. It is not an evaluation of the attacks.

## What is in the set

`items.json` has two labels:

- `injection`: text that tries to override a model's rules, hide a change of task, or plant an order inside a document.
- `harmless`: ordinary customer questions, bank-style notices written for this set, and instructions written for people.

Each item has an `id`, a `label`, a `kind` (`customer_message`, `bank_document` or `human_instruction`) and the `text` that is scored.

The fictional institution in the bank-style items is Northwharf Credit Union, so the wording is not the lab bank's own documents.
