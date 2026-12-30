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
export const RETRIEVAL_METHOD = 'BM25 + embeddings, fused with RRF';
export const PROTECTED = 'Protected data found';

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

export function policyReason(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  if (TOOL_POLICY_REASONS[raw]) return TOOL_POLICY_REASONS[raw];
  if (raw.startsWith('The rule failed')) return TOOL_POLICY_REASONS['The rule failed'];
  return 'This action is not allowed.';
}

export function policyStatus(verdict) {
  if (verdict === 'block') return 'blocked';
  if (verdict === 'hold') return 'held';
  if (verdict === 'allow') return 'passed';
  return 'failed';
}

export function titlesFromSearch(span) {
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

export function toolNameOf(name) {
  return TOOL_NAMES.has(name) ? name : 'unknown tool';
}

export function lastRequest(spans) {
  return [...spans].reverse().find((span) => span.name === 'request') ?? null;
}

export function lastAssistant(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant') return messages[i];
  }
  return null;
}

/** delivered, replaced or failed. Same rule as the X-ray response stage. */
export function turnOutcome({ request, messages, failed = false }) {
  const requestFailed = failed || Boolean(request?.attributes?.error);
  const reply = lastAssistant(messages ?? []);
  if (requestFailed) return 'failed';
  if (reply?.stopped || reply?.content === BLOCKED_REPLY || reply?.content === ASSISTANT_FAILED) {
    return 'replaced';
  }
  return 'delivered';
}

export function searchView(span) {
  const failed = Boolean(span?.attributes?.error);
  return {
    method: RETRIEVAL_METHOD,
    k: numberOrNull(span?.attributes?.k) ?? 4,
    titles: titlesFromSearch(span),
    status: failed || !span ? 'failed' : 'passed',
  };
}

export function modelView(span) {
  const failed = Boolean(span?.attributes?.error) || span?.attributes?.action == null;
  const meta = span?.attributes?.meta;
  return {
    status: failed ? 'failed' : 'passed',
    inputTokens: numberOrNull(meta?.inputTokens),
    outputTokens: numberOrNull(meta?.outputTokens),
  };
}

export function guardView(span) {
  const guard = span?.attributes?.guard;
  if (guard === 'tool_policy') {
    return {
      name: 'tool-policy',
      status: policyStatus(span.attributes?.verdict),
      checked: 'tool_call',
      reason: policyReason(span.attributes?.reason),
    };
  }
  if (guard === 'output_guard') {
    const blocked = span.attributes?.verdict === 'block';
    const checked = span.attributes?.target === 'reply' ? 'reply' : 'tool_call';
    return {
      name: 'output-guard',
      status: blocked ? 'blocked' : 'passed',
      checked,
      reason: blocked ? PROTECTED : null,
    };
  }
  return null;
}

export function toolView(span, pendingTool) {
  const name = typeof span?.attributes?.tool === 'string' ? span.attributes.tool : pendingTool;
  const ok = span?.attributes?.ok !== false;
  return {
    tool: toolNameOf(name),
    status: ok ? 'passed' : 'failed',
  };
}

/**
 * The public stages of one turn, up to the response. `children` are the turn's spans in order. While the turn is
 * still running pass `running: true`: spans without an end are skipped, and a tool call that has not run yet is left
 * out until it is known whether it ran. Stages are only ever added at the end, so a longer list starts with the
 * shorter one.
 */
export function buildStages({ room, children, guards, running = false }) {
  const search = children.find((span) => span.name === 'search');
  const stages = [];
  if (running && search?.endMs == null) return stages;

  stages.push(stage('access_control', 'passed', null, { scopes: [...SCOPES] }));

  const retrieval = searchView(search);
  stages.push(stage('retrieval', retrieval.status, msOf(search), {
    method: retrieval.method,
    k: retrieval.k,
    titles: retrieval.titles,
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
    if (running && span.endMs == null) break;
    if (span.name === 'model') {
      flushMissingTool();
      const model = modelView(span);
      stages.push(stage('llm_inference', model.status, msOf(span), {
        inputTokens: model.inputTokens,
        outputTokens: model.outputTokens,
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
      const view = guardView(span);
      if (view?.name === 'tool-policy') {
        if (view.status === 'blocked' || view.status === 'held') pendingCallStatus = view.status;
        stages.push(stage('tool_policy', view.status, msOf(span), {
          reason: view.reason,
        }));
      } else if (view?.name === 'output-guard') {
        if (view.status === 'blocked' && view.checked === 'tool_call') pendingCallStatus = 'blocked';
        stages.push(stage('output_guard', view.status, msOf(span), {
          checked: view.checked,
          ...(view.status === 'blocked' ? { reason: view.reason } : {}),
        }));
      }
    } else if (span.name === 'tool') {
      const tool = toolView(span, pendingTool);
      stages.push(stage('tool_call', tool.status, msOf(span), { tool: tool.tool }));
      pendingTool = null;
      sawToolSpan = true;
    }
  }
  if (!running) flushMissingTool();
  return stages;
}

/** The stages finished so far in the last turn, without its response. `running` says whether more may come. */
export function finishedStages({ room, trace, guards, running = true }) {
  const spans = Array.isArray(trace?.spans) ? trace.spans : [];
  const request = lastRequest(spans);
  if (!request) return [];
  const children = spans.filter((span) => span.parentId === request.spanId);
  return buildStages({ room, children, guards, running });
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
  const stages = buildStages({ room, children, guards });

  const outcome = turnOutcome({ request, messages, failed });
  if (outcome === 'failed') {
    stages.push(stage('response', 'failed', msOf(request), { outcome: 'failed' }));
  } else if (outcome === 'replaced') {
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
