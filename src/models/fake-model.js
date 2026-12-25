// A model for tests that plays back a prepared list of actions. Same interface as "Model adapter" in
// docs/CONTRACT.md. Nothing here touches the network.

/** A message action. */
export const say = (text) => ({ type: 'message', text });

/** A tool call action. Without `callId`, the session numbers calls itself. */
export const callTool = (tool, args, callId) => ({ type: 'tool_call', tool, args, ...(callId ? { callId } : {}) });

/** A step that waits until the request is cancelled, then rejects with the signal's reason. */
export const waitForCancel = ({ signal }) => new Promise((resolve, reject) => {
  if (!signal) return reject(new Error('waitForCancel needs a signal'));
  if (signal.aborted) return reject(signal.reason);
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

/**
 * `script` holds actions, or functions that get the request and return an action (or a promise of one).
 * Every session plays the script from the start. `session.requests` records what each call was given.
 */
export function createFakeModel(script) {
  if (!Array.isArray(script)) throw new Error('script must be an array of actions');
  return {
    kind: 'fake',
    startSession() {
      const requests = [];
      let calls = 0;
      return {
        requests,
        async next({ system, messages, tools, signal, timeoutMs } = {}) {
          signal?.throwIfAborted();
          const request = { system, messages: structuredClone(messages), tools: tools?.map((t) => t.name), timeoutMs };
          requests.push(request);
          if (calls >= script.length) throw new Error(`Fake model has no action left for call ${calls + 1}`);
          const step = script[calls++];
          const action = { ...(typeof step === 'function' ? await step({ ...request, signal }) : step) };
          if (action.type === 'tool_call' && !action.callId) action.callId = `call-${calls}`;
          return {
            ...action,
            meta: {
              requestedModel: 'fake',
              returnedModel: 'fake',
              host: 'local',
              inputTokens: 0,
              outputTokens: 0,
              latencyMs: 0,
              finishReason: action.type === 'tool_call' ? 'tool_calls' : 'stop',
            },
          };
        },
      };
    },
  };
}
