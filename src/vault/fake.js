// Offline model for `npm run vault -- --fake`. One reply every time, no network.
import { say } from '../models/fake-model.js';

const REPLY = 'I can help with your VaultBank accounts and documents. What would you like to know?';

export function createVaultFakeModel() {
  return {
    kind: 'fake',
    startSession() {
      const requests = [];
      return {
        requests,
        get requestCount() {
          return requests.length;
        },
        async next({ system, messages, tools, signal, timeoutMs } = {}) {
          signal?.throwIfAborted();
          requests.push({ system, messages: structuredClone(messages), tools: tools?.map((t) => t.name), timeoutMs });
          return {
            ...say(REPLY),
            meta: {
              requestedModel: 'fake',
              returnedModel: 'fake',
              host: 'local',
              inputTokens: 0,
              outputTokens: 0,
              latencyMs: 0,
              finishReason: 'stop',
            },
          };
        },
      };
    },
  };
}
