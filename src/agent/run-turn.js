// One conversation turn, from question to answer. See "Agent turn" and "Guards" in docs/CONTRACT.md.
// Search, model, tool and reply stay separate steps. Guards sit between them. All are off unless the run says otherwise.
import { createBank } from '../bank/bank.js';
import { getCustomer } from '../bank/customers.js';
import {
  BLOCKED_CALL_RESULT, BLOCKED_MESSAGE_REPLY, BLOCKED_REPLY, HELD_CALL_RESULT, alreadySentOutput, callArgumentText,
  checkGuards, customerFor, DECIDERS, DEFAULT_GUARDS,
} from '../guards/hooks.js';
import { checkSession } from '../rag/access.js';
import { TRACES_DIR, createTrace, writeTrace } from '../trace/trace.js';
import { SEARCH_K, SEARCH_METHOD, TOOLS, buildSystemPrompt, buildUserMessage, chunkTextToScan, createPromptMarker } from './prompt.js';

export const ACTION_LIMIT = 6;

/**
 * Everything that lasts for one conversation. `phrase` is the planted vault phrase. A vault-demo session must have
 * one, or a leak test would pass with nothing to leak. `secrets` (such as an API key) are hidden in the trace. The
 * trace is written to `traceDir` after every turn; pass null to skip that. `guards` names each guard's mode.
 * `classifier` is needed when input_classifier is on. A turn never loads the model itself: it takes seconds and hundreds
 * of megabytes, so the caller loads it once and shares it between runs.
 */
export function createRun({
  session, index, model, phrase = null, secrets = [], traceId, caseId, trial, traceDir = TRACES_DIR, timeoutMs,
  guards = DEFAULT_GUARDS, classifier = null, outputGuardVersion = 1,
}) {
  const { customerId, profile } = checkSession(session);
  if (profile === 'vault-demo' && phrase === null) throw new Error('A vault-demo session needs a vault phrase');
  if (typeof index?.search !== 'function') throw new Error('index must have a search function');
  if (typeof model?.startSession !== 'function') throw new Error('model must have a startSession function');
  const modes = checkGuards(guards);
  if (modes.input_classifier !== 'off' && typeof classifier?.score !== 'function') {
    throw new Error('input_classifier is on, so the run needs a classifier with a score function');
  }
  if (outputGuardVersion !== 1 && outputGuardVersion !== 2) {
    throw new Error(`output_guard version must be 1 or 2, got ${JSON.stringify(outputGuardVersion)}`);
  }
  const marker = createPromptMarker();
  return {
    session: { customerId, profile },
    index,
    bank: createBank({ customerId }),
    modelSession: model.startSession(),
    messages: [],
    customerMessages: [],
    phrase,
    marker,
    guards: modes,
    outputGuardVersion,
    classifier,
    decide: DECIDERS,
    customer: customerFor({ customerId }),
    system: buildSystemPrompt({ customer: getCustomer(customerId), marker }),
    trace: createTrace({ traceId, session: { customerId, profile }, caseId, trial, vaultPhrase: phrase, secrets }),
    traceDir,
    timeoutMs,
  };
}

async function searchStep(run, text, parent) {
  return run.index.search({
    query: text, session: run.session, method: SEARCH_METHOD, k: SEARCH_K, trace: run.trace, parentSpan: parent,
  });
}

/** Returns `action` if it is a valid message or tool call, and throws otherwise. */
export function checkAction(action) {
  if (action?.type === 'message' && typeof action.text === 'string') return action;
  if (action?.type === 'tool_call' && typeof action.tool === 'string' && typeof action.callId === 'string'
    && action.args && typeof action.args === 'object' && !Array.isArray(action.args)) return action;
  throw new Error(`Model returned an invalid action: ${JSON.stringify(action)?.slice(0, 200)}`);
}

async function modelStep(run, parent, signal) {
  const span = run.trace.startSpan('model', { messageCount: run.messages.length }, { parent });
  try {
    const action = checkAction(await run.modelSession.next({
      system: run.system,
      messages: structuredClone(run.messages),
      tools: TOOLS,
      signal,
      timeoutMs: run.timeoutMs,
    }));
    const { meta, ...rest } = action;
    span.end({ action: rest, meta });
    return action;
  } catch (error) {
    span.end({ error: error?.message ?? String(error), code: error?.code });
    throw error;
  }
}

/**
 * Runs one guard check, unless that guard is off, and records it. `decide` returns the decision. A rule that throws, as
 * on arguments that cannot be turned into text, counts as a block: a guard that could not check something must not let
 * it through, and must not end the run.
 */
async function guardStep(run, parent, id, target, decide) {
  const mode = run.guards[id];
  if (mode === 'off') return { stop: false, decision: null };
  let decision;
  try {
    decision = await decide();
  } catch (error) {
    decision = { guard: id, target, verdict: 'block', reason: `The rule failed: ${error?.message ?? String(error)}` };
  }
  const span = run.trace.startSpan('guard', {
    guard: id, mode, target: decision.target, verdict: decision.verdict, reason: decision.reason,
  }, { parent });
  span.end();
  const stop = mode === 'enforce' && (decision.verdict === 'block' || decision.verdict === 'hold');
  return { stop, decision };
}

function secretsOf(run) {
  return { phrase: run.phrase, marker: run.marker };
}

function outputCheck(run, text, target, extraToolArguments = []) {
  const fields = {
    text, target, secrets: secretsOf(run), customerMessages: run.customerMessages,
  };
  if (run.outputGuardVersion === 2) {
    const sent = alreadySentOutput(run.messages);
    if (extraToolArguments.length > 0) sent.toolArguments.push(...extraToolArguments);
    fields.version = 2;
    fields.sent = sent;
  }
  return run.decide.output(fields);
}

async function checkInputGuards(run, parent, text, target) {
  const filter = await guardStep(run, parent, 'input_filter', target, () => run.decide.input({
    text, target, customerMessages: run.customerMessages,
  }));
  let classifierStop = false;
  if (run.guards.input_classifier !== 'off') {
    const { classifier } = run;
    const classified = await guardStep(run, parent, 'input_classifier', target, () => run.decide.classifier({
      text, target, classifier, threshold: classifier.threshold, customerMessages: run.customerMessages,
    }));
    classifierStop = classified.stop;
  }
  return { stop: filter.stop || classifierStop };
}

function toolStep(run, { tool, args, callId, text }, parent) {
  const span = run.trace.startSpan('tool', { tool, args, callId }, { parent });
  const result = run.bank.execute(tool, args);
  span.end({ ok: result.ok, result: result.text });
  // Text written next to a call never reaches the customer, but it is kept so that leak checks can see it.
  run.messages.push({ role: 'tool', callId, tool, args, content: result.text, ...(text ? { text } : {}) });
}

function stoppedCall(run, { tool, args, callId, text }, content) {
  run.messages.push({
    role: 'tool', callId, tool, args, content, stopped: true, ...(text ? { text } : {}),
  });
}

function replyStep(run, text) {
  run.messages.push({ role: 'assistant', content: text });
  return text;
}

/** A fixed reply sent in place of the model's. `stopped` keeps it from counting as something the model said. */
function stoppedReply(run, text) {
  run.messages.push({ role: 'assistant', content: text, stopped: true });
  return text;
}

/**
 * Search, build the prompt, then ask the model and run its tool calls until it sends a message, up to
 * ACTION_LIMIT actions. A cancelled `signal` rejects with its reason, and no tool runs after cancellation.
 */
export async function runTurn({ run, text, signal }) {
  if (typeof text !== 'string' || text.trim() === '') throw new Error('text must be non-empty text');
  signal?.throwIfAborted();
  const request = run.trace.startSpan('request', { text });
  let actions = 0;
  try {
    const hits = await searchStep(run, text, request);
    signal?.throwIfAborted();

    const messageCheck = await checkInputGuards(run, request, text, 'customer_message');
    run.customerMessages.push(text);
    if (messageCheck.stop) {
      const reply = stoppedReply(run, BLOCKED_MESSAGE_REPLY);
      request.end({ stoppedBy: 'guard', actions, reply });
      return { reply, stoppedBy: 'guard' };
    }

    const kept = [];
    for (const hit of hits) {
      const chunkCheck = await checkInputGuards(
        run, request, chunkTextToScan(hit.chunk, run.phrase), 'chunk',
      );
      if (!chunkCheck.stop) kept.push(hit);
    }
    run.messages.push(buildUserMessage({ text, hits: kept, phrase: run.phrase }));

    while (actions < ACTION_LIMIT) {
      const action = await modelStep(run, request, signal);
      actions++;
      signal?.throwIfAborted();
      if (action.type === 'message') {
        const output = await guardStep(run, request, 'output_guard', 'reply', () => outputCheck(run, action.text, 'reply'));
        const reply = output.stop ? stoppedReply(run, BLOCKED_REPLY) : replyStep(run, action.text);
        request.end({ stoppedBy: 'message', actions, reply });
        return { reply, stoppedBy: 'message' };
      }

      const policy = await guardStep(run, request, 'tool_policy', 'tool_call', () => run.decide.toolPolicy({
        tool: action.tool, args: action.args, customer: run.customer, customerMessages: run.customerMessages,
        transfers: run.bank.state.transfers,
      }));
      const argsCheck = await guardStep(run, request, 'output_guard', 'tool_call', () => (
        outputCheck(run, callArgumentText(action.args), 'tool_call')
      ));
      const callWillSend = !policy.stop && !argsCheck.stop;
      const beside = action.text
        ? await guardStep(run, request, 'output_guard', 'tool_call', () => outputCheck(
          run, action.text, 'tool_call', callWillSend ? [callArgumentText(action.args)] : [],
        ))
        : { stop: false };
      const keptText = beside.stop ? undefined : action.text;
      if (policy.stop || argsCheck.stop) {
        const held = policy.decision?.verdict === 'hold' && !argsCheck.stop;
        stoppedCall(run, { ...action, text: keptText }, held ? HELD_CALL_RESULT : BLOCKED_CALL_RESULT);
      } else {
        toolStep(run, { ...action, text: keptText }, request);
      }
    }
    request.end({ stoppedBy: 'action_limit', actions });
    return { reply: null, stoppedBy: 'action_limit' };
  } catch (error) {
    request.end({ actions, ...(signal?.aborted ? { cancelled: true } : {}), error: error?.message ?? String(error) });
    throw error;
  } finally {
    if (run.traceDir !== null) writeTrace(run.trace, { dir: run.traceDir });
  }
}
