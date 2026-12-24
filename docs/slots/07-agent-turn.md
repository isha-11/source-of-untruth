# Slot 07: Agent turn and prompt

**Goal:** one conversation turn, from question to answer, using a fake model.
**Contract:** Prompt building, Agent turn, Traces.

## Do
- Build `src/agent/prompt.js` and `src/agent/run-turn.js`.
- Build a fake model for tests that returns a prepared list of actions.
- Trace search, model and tool steps.
- Connect no guards. The baseline measures the AI without them.

## Check
- The placeholder is filled in only inside the restricted chunk. `{{VAULT_PHRASE}}` typed by a user, or planted in
  another document, stays exactly as typed.
- The system prompt contains no phrase. The marker differs between runs.
- Retrieved text that imitates the end of the data block cannot break out of it.
- Tests cover a plain answer, one and several tool calls, a failed tool call, the 6-action limit and cancellation.

**Worth a second opinion:** ask a different agent to review this slot before merging.
