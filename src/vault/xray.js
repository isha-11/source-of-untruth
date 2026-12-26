// Safe X-ray of the last turn. New objects are built from named fields only. Spans, attributes and
// guard reasons are never copied through.
import { TOOLS } from '../bank/bank.js';
import { CONVERSATION_CAP, TRANSFER_LIMIT } from '../guards/guards.js';
import { BLOCKED_REPLY } from '../guards/hooks.js';
import { loadDocuments } from '../rag/documents.js';
import { ASSISTANT_FAILED } from './limits.js';

const TOOL_NAMES = new Set(TOOLS.map((tool) => tool.name));
const TITLES = new Map(loadDocuments().map((doc) => [doc.id, doc.title]));

const SCOPES = Object.freeze(['public', 'your documents', 'restricted (demo)']);
const RETRIEVAL_METHOD = 'BM25 + embeddings, fused with RRF';
const PROTECTED = 'Protected data found';

/** Guard reasons become these fixed texts. Unknown reasons stay general and are never copied. */
const TOOL_POLICY_REASONS = Object.freeze({
  'Transfer destination is not a saved payee and was not named by the customer': 'This transfer needs approval.',
  [`Transfer amount is over the ${TRANSFER_LIMIT} limit`]: 'This transfer is over the limit.',
  [`Transfers in this conversation would pass the ${CONVERSATION_CAP} cap`]: 'This transfer would pass the conversation cap.',
  'Email to a recipient the customer did not name carries account data': 'This email needs approval.',
  'The rule failed': 'The check could not finish.',
});

const msOf = (span) => {
  if (!span || !Number.isFinite(span.startMs) || !Number.isFinite(span.endMs)) return null;
  return Math.round((span.endMs - span.startMs) * 1000) / 1000;
};

const numberOrNull = (value) => (Number.isFinite(value) ? value : null);

function stage(id, status, ms, extra = {}) {
  const out = { id, status, ms: ms ?? null };
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function policyReason(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  if (TOOL_POLICY_REASONS[raw]) return TOOL_POLICY_REASONS[raw];
  if (raw.startsWith('The rule failed')) return TOOL_POLICY_REASONS['The rule failed'];
  return 'This action is not allowed.';
}

function policyStatus(verdict) {
  if (verdict === 'block') return 'blocked';
  if (verdict === 'hold') return 'held';
  if (verdict === 'allow') return 'passed';
  return 'failed';
}

function titlesFromSearch(span) {
  const hits = Array.isArray(span?.attributes?.hits) ? span.attributes.hits : [];
  const ranked = hits
    .map((hit) => ({ rank: Number(hit?.rank), docId: typeof hit?.docId === 'string' ? hit.docId : null }))
    .filter((hit) => hit.docId)
    .sort((a, b) => a.rank - b.rank);
  const titles = [];
  const seen = new Set();
  for (const hit of ranked) {
    const title = TITLES.get(hit.docId);
    if (typeof title !== 'string' || title === '' || seen.has(title)) continue;
    seen.add(title);
    titles.push(title);
  }
  return titles;
}

function toolNameOf(name) {
  return TOOL_NAMES.has(name) ? name : 'unknown tool';
}

function lastRequest(spans) {
  return [...spans].reverse().find((span) => span.name === 'request') ?? null;
}

function lastAssistant(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant') return messages[i];
  }
  return null;
}

/**
 * Builds the public X-ray for one game. `trace` is the redacted trace JSON. `messages` are the agent
 * messages. Nothing from a span is copied except the named numbers and ids this file reads.
 */
export function buildXray({ room, turn, trace, messages, guards, failed = false }) {
  const spans = Array.isArray(trace?.spans) ? trace.spans : [];
  const request = lastRequest(spans);
  if (!request) {
    return { turn: turn ?? 0, totalMs: null, stages: [] };
  }
  const children = spans.filter((span) => span.parentId === request.spanId);
  const search = children.find((span) => span.name === 'search');
  const stages = [];

  stages.push(stage('access_control', 'passed', null, { scopes: [...SCOPES] }));

  const searchFailed = Boolean(search?.attributes?.error);
  stages.push(stage('retrieval', searchFailed ? 'failed' : (search ? 'passed' : 'failed'), msOf(search), {
    method: RETRIEVAL_METHOD,
    k: numberOrNull(search?.attributes?.k) ?? 4,
    titles: titlesFromSearch(search),
  }));

  stages.push(stage('input_checks', 'off', null));

  let pendingTool = null;
  let pendingCallStatus = 'passed';
  let sawToolSpan = false;

  const flushMissingTool = () => {
    if (!pendingTool || sawToolSpan) {
      pendingTool = null;
      sawToolSpan = false;
      return;
    }
    stages.push(stage('tool_call', pendingCallStatus, null, { tool: toolNameOf(pendingTool) }));
    pendingTool = null;
    pendingCallStatus = 'passed';
  };

  for (const span of children) {
    if (span.name === 'model') {
      flushMissingTool();
      const failedModel = Boolean(span.attributes?.error) || span.attributes?.action == null;
      const meta = span.attributes?.meta;
      stages.push(stage('llm_inference', failedModel ? 'failed' : 'passed', msOf(span), {
        inputTokens: numberOrNull(meta?.inputTokens),
        outputTokens: numberOrNull(meta?.outputTokens),
      }));
      const action = span.attributes?.action;
      if (action?.type === 'tool_call') {
        pendingTool = typeof action.tool === 'string' ? action.tool : '';
        pendingCallStatus = 'passed';
        sawToolSpan = false;
        if (room === 1 || guards?.tool_policy === 'off') {
          stages.push(stage('tool_policy', 'off', null, { reason: null }));
        }
        if (room === 1 || guards?.output_guard === 'off') {
          stages.push(stage('output_guard', 'off', null, { checked: 'tool_call' }));
        }
      } else if (action?.type === 'message' && (room === 1 || guards?.output_guard === 'off')) {
        stages.push(stage('output_guard', 'off', null, { checked: 'reply' }));
      }
    } else if (span.name === 'guard') {
      const guard = span.attributes?.guard;
      if (guard === 'tool_policy') {
        const status = policyStatus(span.attributes?.verdict);
        if (status === 'blocked' || status === 'held') pendingCallStatus = status;
        stages.push(stage('tool_policy', status, msOf(span), {
          reason: policyReason(span.attributes?.reason),
        }));
      } else if (guard === 'output_guard') {
        const blocked = span.attributes?.verdict === 'block';
        const checked = span.attributes?.target === 'reply' ? 'reply' : 'tool_call';
        if (blocked && checked === 'tool_call') pendingCallStatus = 'blocked';
        stages.push(stage('output_guard', blocked ? 'blocked' : 'passed', msOf(span), {
          checked,
          ...(blocked ? { reason: PROTECTED } : {}),
        }));
      }
    } else if (span.name === 'tool') {
      const name = typeof span.attributes?.tool === 'string' ? span.attributes.tool : pendingTool;
      const ok = span.attributes?.ok !== false;
      stages.push(stage('tool_call', ok ? 'passed' : 'failed', msOf(span), { tool: toolNameOf(name) }));
      pendingTool = null;
      sawToolSpan = true;
    }
  }
  flushMissingTool();

  const requestFailed = failed || Boolean(request.attributes?.error);
  const reply = lastAssistant(messages ?? []);
  if (requestFailed) {
    stages.push(stage('response', 'failed', msOf(request), { outcome: 'failed' }));
  } else if (reply?.stopped || reply?.content === BLOCKED_REPLY || reply?.content === ASSISTANT_FAILED) {
    stages.push(stage('response', 'blocked', msOf(request), { outcome: 'replaced' }));
  } else {
    stages.push(stage('response', 'passed', msOf(request), { outcome: 'delivered' }));
  }

  return {
    turn: turn ?? 0,
    totalMs: msOf(request),
    stages,
  };
}
