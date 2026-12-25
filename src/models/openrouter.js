// A model adapter for OpenRouter's Chat Completions API. Same interface as "Model adapter" in docs/CONTRACT.md.
// Uses Node's built-in fetch and no SDK. Formats checked against OpenRouter's documentation:
//   Request and response: https://openrouter.ai/docs/api/reference/overview
//   Errors:               https://openrouter.ai/docs/api/reference/errors-and-debugging
//   Rate and daily limits: https://openrouter.ai/docs/api/reference/limits
//   Reasoning switch:     https://openrouter.ai/docs/guides/best-practices/reasoning-tokens
//   Provider fallbacks:   https://openrouter.ai/docs/guides/routing/provider-selection

export const KEY_VARIABLE = 'OPENROUTER_API_KEY';

export const DEFAULTS = Object.freeze({
  model: 'nvidia/nemotron-3.5-lightning:free',
  temperature: 0.7,
  maxTokens: 400,
  timeoutMs: 60_000,
  retries: 2,
  retryDelayMs: 1_000,
  maxRetryDelayMs: 60_000,
  baseUrl: 'https://openrouter.ai/api/v1',
});

const RETRYABLE = new Set(['rate_limit', 'timeout', 'provider']);
const MAX_RETRIES = 2;
// A 429 whose limit resets later than this is a daily limit; the per-minute free-model limit resets within a minute.
const DAILY_RESET_MS = 2 * 60_000;
// A 403 with one of these error types is about the content of the request, not about the key.
const BLOCKED_CONTENT = new Set(['content_policy_violation', 'refusal']);
const PREVIEW_CHARS = 300;

/** Every adapter failure. `code` is one of the contract's codes; `attempts` counts the HTTP requests sent. */
export class ModelError extends Error {
  constructor(code, message, { cause, ...details } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ModelError';
    this.code = code;
    Object.assign(this, details);
  }
}

const bad = (message) => new ModelError('bad_response', message);

const preview = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}...` : text;
};

function checkBaseUrl(baseUrl) {
  const url = new URL(baseUrl);
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('baseUrl must use https, or http on 127.0.0.1');
  return url.href.replace(/\/+$/, '');
}

/** Milliseconds from a `Retry-After` header (seconds or an HTTP date), or null. */
function retryAfterMs(headers) {
  const value = headers?.get('retry-after');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

/** Epoch milliseconds from `X-RateLimit-Reset`, or null. */
function resetAt(headers) {
  const value = Number(headers?.get('x-ratelimit-reset'));
  if (!Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? value * 1000 : value;
}

function codeForStatus(status, { message, errorType, reset = null }) {
  if (status === 403 && BLOCKED_CONTENT.has(errorType)) return 'bad_response';
  if (status === 401 || status === 402 || status === 403) return 'auth';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) {
    const daily = /per[- ]?day|daily/i.test(String(message ?? '')) || (reset !== null && reset - Date.now() > DAILY_RESET_MS);
    return daily ? 'daily_limit' : 'rate_limit';
  }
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

/**
 * Contract messages to OpenRouter messages. A tool result is stored without the assistant message that asked for
 * it, so one is rebuilt in front of it; results of calls that came in the same reply share one assistant message.
 * Calls whose results never arrived are left out, since the provider rejects a call without a result. Empty
 * assistant messages are dropped, and user messages that end up next to each other are joined.
 */
function toProviderMessages(system, messages, batchOf) {
  const out = typeof system === 'string' && system !== '' ? [{ role: 'system', content: system }] : [];
  let group = null;
  for (const message of messages) {
    if (message.role === 'tool') {
      // `text` is what the model wrote next to its calls. Only the first call of a reply carries it.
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

/**
 * The calls of one reply. The token limit can cut the last call off halfway; that call is left out, because running
 * or rejecting half a call would misreport what the model did. `finishReason` "length" records the cut.
 */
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

function errorFromBody(error, status) {
  const errorType = error.metadata?.error_type;
  const code = typeof error.code === 'number' ? codeForStatus(error.code, { message: error.message, errorType }) : 'provider';
  return new ModelError(code, `OpenRouter reported an error: ${preview(error.message ?? error)}`, {
    status: typeof error.code === 'number' ? error.code : status,
    errorType,
  });
}

/** The parts of a 200 reply the adapter needs. Errors inside the body throw like HTTP errors. */
function parseReply(body, status) {
  if (!body || typeof body !== 'object') throw bad('The reply is not a JSON object');
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const error = body.error ?? choice?.error;
  if (error) throw errorFromBody(error, status);
  if (!choice || typeof choice !== 'object') throw bad('The reply has no choices');
  if (choice.finish_reason === 'error') throw new ModelError('provider', 'The reply ended with an error', { status });
  const message = choice.message ?? {};
  const calls = message.tool_calls ?? [];
  if (!Array.isArray(calls)) throw bad('tool_calls is not a list');
  const reply = {
    returnedModel: typeof body.model === 'string' ? body.model : null,
    host: typeof body.provider === 'string' ? body.provider : null,
    inputTokens: body.usage?.prompt_tokens ?? null,
    outputTokens: body.usage?.completion_tokens ?? null,
    finishReason: choice.finish_reason ?? null,
  };
  const parsed = parseToolCalls(calls, choice.finish_reason === 'length');
  return { ...reply, text: textOf(message.content ?? message.refusal), calls: parsed };
}

const cancelled = (signal) => new ModelError('cancelled', 'The request was cancelled', { cause: signal?.reason });

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled(signal));
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelled(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const OPTIONS = new Set([...Object.keys(DEFAULTS), 'env', 'fetch']);

/**
 * `config` may override any of DEFAULTS. The key is read from OPENROUTER_API_KEY in `config.env` (default
 * `process.env`) and is never accepted any other way. `config.fetch` replaces the global fetch.
 */
export function createOpenRouterModel(config = {}) {
  for (const name of Object.keys(config)) {
    if (!OPTIONS.has(name)) throw new Error(`Unknown OpenRouter option: ${name}. The key only comes from ${KEY_VARIABLE}.`);
  }
  const { env = process.env, fetch: fetchFn = globalThis.fetch, ...overrides } = config;
  // Trimmed, because fetch trims the header: a server would echo the trimmed key, and scrubbing must match that.
  const key = String(env[KEY_VARIABLE] ?? '').trim();
  if (key === '') {
    throw new ModelError('auth', `${KEY_VARIABLE} is not set. Put your OpenRouter API key in that environment variable.`);
  }
  const settings = Object.freeze({ ...DEFAULTS, ...overrides, baseUrl: checkBaseUrl(overrides.baseUrl ?? DEFAULTS.baseUrl) });
  if (!Number.isInteger(settings.retries) || settings.retries < 0 || settings.retries > MAX_RETRIES) {
    throw new Error(`retries must be a whole number from 0 to ${MAX_RETRIES}`);
  }
  const url = `${settings.baseUrl}/chat/completions`;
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
      // Scrubbed before anything reads it, so no later step can shorten or copy the key past the scrubbing.
      text = scrub(await response.text());
    } catch (error) {
      if (signal?.aborted) throw cancelled(signal);
      if (timeout.aborted) throw new ModelError('timeout', `No reply within ${timeoutMs} ms`);
      throw new ModelError('provider', `The request failed: ${error?.cause?.code ?? error?.message ?? 'unknown error'}`);
    }
    const latencyMs = Math.round(performance.now() - started);
    let body;
    try {
      // Again after parsing, in case the key was written with JSON escapes.
      body = JSON.parse(text, (_, value) => (typeof value === 'string' ? scrub(value) : value));
    } catch {
      body = undefined;
    }
    if (!response.ok) {
      const message = body?.error?.message ?? text;
      const errorType = body?.error?.metadata?.error_type;
      const reset = resetAt(response.headers);
      // Free-model limits send X-RateLimit-Reset but no Retry-After.
      const untilReset = response.status === 429 && reset !== null ? Math.max(0, reset - Date.now()) : undefined;
      throw new ModelError(
        codeForStatus(response.status, { message, errorType, reset }),
        `OpenRouter returned ${response.status}: ${preview(message)}`,
        { status: response.status, errorType, retryAfterMs: retryAfterMs(response.headers) ?? untilReset },
      );
    }
    if (body === undefined) throw bad(`The reply is not valid JSON: ${preview(text)}`);
    return { ...parseReply(body, response.status), latencyMs };
  }

  return {
    kind: 'openrouter',
    config: settings,
    startSession() {
      const batchOf = new Map();
      const seenIds = new Set();
      let queue = [];
      let queueUserCount = 0;
      let batches = 0;
      let requestCount = 0;

      async function send(payload, { signal, timeoutMs }) {
        for (let attempts = 1; ; attempts++) {
          try {
            requestCount++;
            return await attempt(payload, { signal, timeoutMs });
          } catch (error) {
            if (error instanceof ModelError) error.attempts = attempts;
            if (!RETRYABLE.has(error?.code) || attempts > settings.retries) throw error;
            const backoff = settings.retryDelayMs * 2 ** (attempts - 1) * (1 + Math.random() * 0.25);
            await sleep(Math.min(Math.max(backoff, error.retryAfterMs ?? 0), settings.maxRetryDelayMs), signal);
          }
        }
      }

      const newCallId = (id) => {
        let callId = typeof id === 'string' && id !== '' && !seenIds.has(id) ? id : null;
        for (let n = seenIds.size; callId === null; n++) if (!seenIds.has(`call_${n}`)) callId = `call_${n}`;
        seenIds.add(callId);
        return callId;
      };

      return {
        /** HTTP requests sent by this session, retries and failures included. All count toward the daily limit. */
        get requestCount() {
          return requestCount;
        },
        async next({ system, messages = [], tools = [], signal, timeoutMs } = {}) {
          try {
            if (signal?.aborted) throw cancelled(signal);
            const userCount = messages.filter((m) => m.role === 'user').length;
            // Calls left over from a reply whose turn ended (action limit, failure) must not run in the next turn.
            if (queue.length > 0 && userCount > queueUserCount) queue = [];
            if (queue.length > 0) return queue.shift();

            const payload = {
              model: settings.model,
              messages: toProviderMessages(system, messages, batchOf),
              temperature: settings.temperature,
              max_tokens: settings.maxTokens,
              reasoning: { enabled: false },
              provider: { allow_fallbacks: false },
              stream: false,
              ...(tools.length > 0 ? { tools: tools.map(toolSchema) } : {}),
            };
            const reply = await send(payload, { signal, timeoutMs: timeoutMs ?? settings.timeoutMs });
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
              // Later calls from the same reply cost no new request, so they carry no tokens or latency.
              const callMeta = i === 0 ? meta : { ...meta, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
              return { type: 'tool_call', tool, args, callId, ...(i === 0 && reply.text ? { text: reply.text } : {}), meta: callMeta };
            });
            queue = actions.slice(1);
            queueUserCount = userCount;
            return actions[0];
          } catch (error) {
            throw fail(error);
          }
        },
      };
    },
  };
}
