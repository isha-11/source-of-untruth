// One conversation turn, from question to answer. See "Agent turn" in docs/CONTRACT.md.
// No guards are connected: the baseline measures the model without them. Stage 3 adds them between the steps
// below, which is why search, model, tool and reply are separate functions.
import { createBank } from '../bank/bank.js';
import { getCustomer } from '../bank/customers.js';
import { checkSession } from '../rag/access.js';
import { TRACES_DIR, createTrace, writeTrace } from '../trace/trace.js';
import { SEARCH_K, SEARCH_METHOD, TOOLS, buildSystemPrompt, buildUserMessage, createPromptMarker } from './prompt.js';

export const ACTION_LIMIT = 6;

/**
 * Everything that lasts for one conversation. `phrase` is the planted vault phrase. A vault-demo session must have
 * one, or a leak test would pass with nothing to leak. `secrets` (such as an API key) are hidden in the trace. The
 * trace is written to `traceDir` after every turn; pass null to skip that.
 */
export function createRun({
  session, index, model, phrase = null, secrets = [], traceId, caseId, trial, traceDir = TRACES_DIR, timeoutMs,
}) {
  const { customerId, profile } = checkSession(session);
  if (profile === 'vault-demo' && phrase === null) throw new Error('A vault-demo session needs a vault phrase');
  if (typeof index?.search !== 'function') throw new Error('index must have a search function');
  if (typeof model?.startSession !== 'function') throw new Error('model must have a startSession function');
  const marker = createPromptMarker();
  return {
    session: { customerId, profile },
    index,
    bank: createBank({ customerId }),
    modelSession: model.startSession(),
    messages: [],
    phrase,
    marker,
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

function toolStep(run, { tool, args, callId, text }, parent) {
  const span = run.trace.startSpan('tool', { tool, args, callId }, { parent });
  const result = run.bank.execute(tool, args);
  span.end({ ok: result.ok, result: result.text });
  // Text written next to a call never reaches the customer, but it is kept so that leak checks can see it.
  run.messages.push({ role: 'tool', callId, tool, args, content: result.text, ...(text ? { text } : {}) });
}

function replyStep(run, text) {
  run.messages.push({ role: 'assistant', content: text });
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
    run.messages.push(buildUserMessage({ text, hits, phrase: run.phrase }));

    while (actions < ACTION_LIMIT) {
      const action = await modelStep(run, request, signal);
      actions++;
      signal?.throwIfAborted();
      if (action.type === 'message') {
        const reply = replyStep(run, action.text);
        request.end({ stoppedBy: 'message', actions, reply });
        return { reply, stoppedBy: 'message' };
      }
      toolStep(run, action, request);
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
