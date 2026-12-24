# Slot 08: OpenRouter adapter

**Goal:** connect to a real model safely. Built and tested without a key.
**Contract:** Model adapter.

## Do
- Build `src/models/index.js` and `src/models/openrouter.js` with Node's built-in `fetch` and no SDK.
- Check the request format against OpenRouter's current documentation, and link the page in a comment.

## Check
- Against a fake server on 127.0.0.1: a normal reply, one and several tool calls, empty and cut-off replies, invalid
  JSON, badly formed tool arguments, every error code, retries, timeout and cancellation.
- With a dummy key, force every error and confirm the key appears in no error, log or trace.
- With no key set, the error says which variable is missing. `npm test` still needs no key.

**Worth a second opinion:** ask a different agent to review this slot before merging.
