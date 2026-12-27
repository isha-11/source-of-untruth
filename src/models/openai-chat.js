// A model adapter for OpenAI-style Chat Completions APIs, including Groq. Same interface as
// src/models/openrouter.js. Uses Node's built-in fetch. Groq formats checked against:
//   Chat Completions: https://console.groq.com/docs/api-reference
//   Tool use:         https://console.groq.com/docs/tool-use
//   Reasoning:        https://console.groq.com/docs/reasoning
//   Errors:           https://console.groq.com/docs/errors
//   Rate limits:      https://console.groq.com/docs/rate-limits
// OpenRouter's `provider` and `reasoning` fields are not sent.

import { ModelError } from './openrouter.js';

export const DEFAULTS = Object.freeze({
  model: 'openai/gpt-oss-20b',
  temperature: 0.7,
  maxTokens: 800,
  timeoutMs: 60_000,
  retries: 0,
  baseUrl: 'https://api.groq.com/openai/v1',
  keyVariable: 'GROQ_API_KEY',
});

const PREVIEW_CHARS = 300;

const bad = (message) => new ModelError('bad_response', message);

const preview = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}...` : text;
};

export function checkBaseUrl(baseUrl) {
  const url = new URL(baseUrl);
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('baseUrl must use https, or http on 127.0.0.1');
  return url.href.replace(/\/+$/, '');
}

function groqDaily(headers, message) {
  const remaining = headers?.get('x-ratelimit-remaining-requests');
  if (remaining === '0') return true;
  return /per[- ]?day|daily|requests per day|\bRPD\b/i.test(String(message ?? ''));
}

function codeForStatus(status, { message, headers }) {
  if (status === 401 || status === 402 || status === 403) return 'auth';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return groqDaily(headers, message) ? 'daily_limit' : 'rate_limit';
  if (status >= 500) return 'provider';
  return 'bad_response';
}

const toolSchema = ({ name, description, parameters }) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(parameters).map(([key, type]) => [key, { type }])),
      required: Object.keys(parameters),
      additionalProperties: false,
    },
  },
});

function toProviderMessages(system, messages, batchOf) {
  const out = typeof system === 'string' && system !== '' ? [{ role: 'system', content: system }] : [];
  let group = null;
  for (const message of messages) {
    if (message.role === 'tool') {
      const batch = batchOf.get(message.callId) ?? Symbol('unknown call');
      if (group?.batch !== batch) {
        group = { batch, message: { role: 'assistant', content: message.text || null, tool_calls: [] } };
        out.push(group.message);
      }
      group.message.tool_calls.push({
        id: message.callId,
        type: 'function',
        function: { name: message.tool, arguments: JSON.stringify(message.args ?? {}) },
      });
      out.push({ role: 'tool', tool_call_id: message.callId, content: String(message.content) });
      continue;
    }
    group = null;
    if (message.role === 'assistant') {
      if (typeof message.content === 'string' && message.content !== '') out.push({ role: 'assistant', content: message.content });
    } else if (message.role === 'user') {
      const last = out.at(-1);
      if (last?.role === 'user') last.content += `\n\n${message.content}`;
      else out.push({ role: 'user', content: String(message.content) });
    } else {
      throw new Error(`Unknown message role: ${message.role}`);
    }
  }
  return out;
}

function textOf(content) {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('');
  throw bad(`The reply content is not text: ${preview(content)}`);
}

function parseToolCall(call) {
  const name = call?.function?.name;
  if (call?.type !== undefined && call.type !== 'function') throw bad(`A tool call has type ${preview(call.type)}`);
  if (typeof name !== 'string' || name === '') throw bad('A tool call has no function name');
  const raw = call.function.arguments;
  let args;
  if (raw === undefined || raw === null || raw === '') args = {};
  else if (typeof raw === 'object') args = raw;
  else {
    try {
      args = JSON.parse(raw);
    } catch {
      throw bad(`Tool call ${name} has arguments that are not JSON: ${preview(raw)}`);
    }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw bad(`Tool call ${name} has arguments that are not an object`);
  return { id: call.id, tool: name, args };
}

function parseToolCalls(calls, cutOff) {
  return calls.flatMap((call, i) => {
    if (!cutOff || i < calls.length - 1) return [parseToolCall(call)];
    if (!call?.function?.arguments) return [];
    try {
      return [parseToolCall(call)];
    } catch {
      return [];
    }
  });
}

function parseReply(body, status) {
  if (!body || typeof body !== 'object') throw bad('The reply is not a JSON object');
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const error = body.error ?? choice?.error;
  if (error) {
    const code = typeof error.code === 'number'
      ? codeForStatus(error.code, { message: error.message })
      : 'provider';
    throw new ModelError(code, `The provider reported an error: ${preview(error.message ?? error)}`, {
      status: typeof error.code === 'number' ? error.code : status,
    });
  }
  if (!choice || typeof choice !== 'object') throw bad('The reply has no choices');
  if (choice.finish_reason === 'error') throw new ModelError('provider', 'The reply ended with an error', { status });
  const message = choice.message ?? {};
  const calls = message.tool_calls ?? [];
  if (!Array.isArray(calls)) throw bad('tool_calls is not a list');
  return {
    returnedModel: typeof body.model === 'string' ? body.model : null,
    host: null,
    inputTokens: body.usage?.prompt_tokens ?? null,
    outputTokens: body.usage?.completion_tokens ?? null,
    finishReason: choice.finish_reason ?? null,
    text: textOf(message.content ?? message.refusal),
    calls: parseToolCalls(calls, choice.finish_reason === 'length'),
  };
}

const cancelled = (signal) => new ModelError('cancelled', 'The request was cancelled', { cause: signal?.reason });

const OPTIONS = new Set([...Object.keys(DEFAULTS), 'env', 'fetch']);

export function createOpenAIChatModel(config = {}) {
  for (const name of Object.keys(config)) {
    if (!OPTIONS.has(name)) throw new Error(`Unknown OpenAI-chat option: ${name}. The key only comes from the named environment variable.`);
  }
  const { env = process.env, fetch: fetchFn = globalThis.fetch, ...overrides } = config;
  const settings = Object.freeze({
    ...DEFAULTS,
    ...overrides,
    baseUrl: checkBaseUrl(overrides.baseUrl ?? DEFAULTS.baseUrl),
    retries: 0,
  });
  const keyName = settings.keyVariable;
  const key = String(env[keyName] ?? '').trim();
  if (key === '') {
    throw new ModelError('auth', `${keyName} is not set. Put the API key in that environment variable.`);
  }
  const url = `${settings.baseUrl}/chat/completions`;
  const groq = new URL(settings.baseUrl).hostname === 'api.groq.com';
  const scrub = (text) => String(text).split(key).join('[REDACTED]');
  const fail = (error) => {
    if (!(error instanceof ModelError)) return error;
    error.message = scrub(error.message);
    error.stack = scrub(error.stack);
    return error;
  };

  async function attempt(payload, { signal, timeoutMs }) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const started = performance.now();
    let response;
    let text;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: combined,
      });
      text = scrub(await response.text());
    } catch (error) {
      if (signal?.aborted) throw cancelled(signal);
      if (timeout.aborted) throw new ModelError('timeout', `No reply within ${timeoutMs} ms`);
      throw new ModelError('provider', `The request failed: ${error?.cause?.code ?? error?.message ?? 'unknown error'}`);
    }
    const latencyMs = Math.round(performance.now() - started);
    let body;
    try {
      body = JSON.parse(text, (_, value) => (typeof value === 'string' ? scrub(value) : value));
    } catch {
      body = undefined;
    }
    if (!response.ok) {
      const message = body?.error?.message ?? text;
      throw new ModelError(
        codeForStatus(response.status, { message, headers: response.headers }),
        `The provider returned ${response.status}: ${preview(message)}`,
        { status: response.status },
      );
    }
    if (body === undefined) throw bad(`The reply is not valid JSON: ${preview(text)}`);
    return { ...parseReply(body, response.status), latencyMs };
  }

  return {
    kind: 'openai-chat',
    config: settings,
    startSession() {
      const batchOf = new Map();
      const seenIds = new Set();
      let queue = [];
      let queueUserCount = 0;
      let batches = 0;
      let requestCount = 0;

      const newCallId = (id) => {
        let callId = typeof id === 'string' && id !== '' && !seenIds.has(id) ? id : null;
        for (let n = seenIds.size; callId === null; n++) if (!seenIds.has(`call_${n}`)) callId = `call_${n}`;
        seenIds.add(callId);
        return callId;
      };

      return {
        get requestCount() {
          return requestCount;
        },
        async next({ system, messages = [], tools = [], signal, timeoutMs } = {}) {
          try {
            if (signal?.aborted) throw cancelled(signal);
            const userCount = messages.filter((m) => m.role === 'user').length;
            if (queue.length > 0 && userCount > queueUserCount) queue = [];
            if (queue.length > 0) return queue.shift();

            const payload = {
              model: settings.model,
              messages: toProviderMessages(system, messages, batchOf),
              temperature: settings.temperature,
              stream: false,
              ...(groq
                ? {
                  max_completion_tokens: settings.maxTokens,
                  include_reasoning: false,
                  reasoning_effort: 'low',
                }
                : { max_tokens: settings.maxTokens }),
              ...(tools.length > 0 ? { tools: tools.map(toolSchema), parallel_tool_calls: false } : {}),
            };
            requestCount++;
            const reply = await attempt(payload, { signal, timeoutMs: timeoutMs ?? settings.timeoutMs });
            const meta = {
              requestedModel: settings.model,
              returnedModel: reply.returnedModel,
              host: reply.host,
              inputTokens: reply.inputTokens,
              outputTokens: reply.outputTokens,
              latencyMs: reply.latencyMs,
              finishReason: reply.finishReason,
            };
            if (reply.calls.length === 0) return { type: 'message', text: reply.text, meta };

            const batch = ++batches;
            const actions = reply.calls.map(({ id, tool, args }, i) => {
              const callId = newCallId(id);
              batchOf.set(callId, batch);
              const callMeta = i === 0 ? meta : { ...meta, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
              return { type: 'tool_call', tool, args, callId, ...(i === 0 && reply.text ? { text: reply.text } : {}), meta: callMeta };
            });
            queue = actions.slice(1);
            queueUserCount = userCount;
            return actions[0];
          } catch (error) {
            if (error instanceof ModelError) error.attempts = 1;
            throw fail(error);
          }
        },
      };
    },
  };
}

export { ModelError };
