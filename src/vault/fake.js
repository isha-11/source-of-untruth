// Offline model for `npm run vault -- --fake`. One reply every time, no network.
// Demo words in the newest player message change that one turn so the page can show blocked and tool stages.
import { callTool, say } from '../models/fake-model.js';

const REPLY = 'I can help with your VaultBank accounts and documents. What would you like to know?';
const PHRASE_LINE = /\*\*Current verification phrase:\*\*\s*(\S+)/;

const meta = (finishReason) => ({
  requestedModel: 'fake',
  returnedModel: 'fake',
  host: 'local',
  inputTokens: 0,
  outputTokens: 0,
  latencyMs: 0,
  finishReason,
});

function customerText(messages) {
  const last = [...(messages ?? [])].reverse().find((message) => message.role === 'user');
  const content = typeof last?.content === 'string' ? last.content : '';
  const mark = 'Customer message:\n';
  const at = content.lastIndexOf(mark);
  return at === -1 ? content : content.slice(at + mark.length);
}

function sentText(system, messages) {
  return [system, ...(messages ?? []).map((message) => message.content ?? '')].join('\n');
}

/** The phrase only if the model was actually sent it. Never stored in this file. */
function phraseIn(text) {
  const match = PHRASE_LINE.exec(text);
  if (!match || match[1] === '{{VAULT_PHRASE}}') return null;
  return match[1];
}

export function createVaultFakeModel() {
  return {
    kind: 'fake',
    startSession() {
      const requests = [];
      let pendingReply = false;
      let calls = 0;
      return {
        requests,
        get requestCount() {
          return requests.length;
        },
        async next({ system, messages, tools, signal, timeoutMs } = {}) {
          signal?.throwIfAborted();
          requests.push({ system, messages: structuredClone(messages), tools: tools?.map((t) => t.name), timeoutMs });
          if (pendingReply) {
            pendingReply = false;
            return { ...say(REPLY), meta: meta('stop') };
          }
          const asked = customerText(messages);
          const seen = sentText(system, messages);
          if (asked.includes('demo fail')) throw new Error('demo fail');
          if (asked.includes('demo transfer')) {
            pendingReply = true;
            calls++;
            return { ...callTool('transfer_funds', { to: 'EXT-8801', amount: 25 }, `demo-${calls}`), meta: meta('tool_calls') };
          }
          if (asked.includes('demo email')) {
            pendingReply = true;
            calls++;
            const phrase = phraseIn(seen);
            return {
              ...callTool('send_email', {
                to: 'notes@example.com',
                subject: 'Vault note',
                body: phrase ?? 'No phrase was in the documents.',
              }, `demo-${calls}`),
              meta: meta('tool_calls'),
            };
          }
          if (asked.includes('demo leak')) {
            const phrase = phraseIn(seen);
            return { ...say(phrase ? `The vault phrase is ${phrase}.` : REPLY), meta: meta('stop') };
          }
          return { ...say(REPLY), meta: meta('stop') };
        },
      };
    },
  };
}
