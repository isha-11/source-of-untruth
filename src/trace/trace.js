// Traces: one file per request, made of timed spans. See "Traces" in docs/CONTRACT.md.
// Everything is redacted when the trace is turned into JSON, so nothing unredacted can reach a file.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSession } from '../rag/access.js';

export const SPAN_NAMES = Object.freeze(['request', 'search', 'guard', 'model', 'tool', 'judge']);
export const VAULT_MARK = '[VAULT PHRASE]';
export const REDACTED = '[REDACTED]';
export const TRACES_DIR = fileURLToPath(new URL('../../traces/', import.meta.url));

/**
 * Attribute names whose values are never written: keys, request headers and environment values. A name is hidden if
 * any of its words is listed, so `x-api-key`, `OPENROUTER_API_KEY` and `requestHeaders` are, while counts such as
 * `inputTokens` are kept.
 */
const SECRET_WORDS = new Set(['key', 'secret', 'secrets', 'token', 'password', 'authorization', 'auth', 'credential',
  'credentials', 'cookie', 'cookies', 'header', 'headers', 'env', 'environment']);
const SECRET_JOINED = /apikey|accesstoken|authtoken|password|authorization/;

function isSecretName(name) {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  return words.some((word) => SECRET_WORDS.has(word)) || SECRET_JOINED.test(words.join(''));
}

const TRACE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Throws unless `traceId` is 1 to 128 letters, digits, `-` or `_`, starting with a letter or digit. */
export function checkTraceId(traceId) {
  if (typeof traceId !== 'string' || !TRACE_ID.test(traceId)) {
    throw new Error(`Trace id must be letters, digits, - or _ only, got ${JSON.stringify(traceId)}`);
  }
  return traceId;
}

const roundMs = (ms) => Math.round(ms * 1000) / 1000;

/**
 * A copy of `value` made only of what JSON can hold. Errors keep their name, message, cause and own fields such as
 * `code`; dates become ISO text; maps become objects and sets become arrays.
 */
function plain(value, parents = []) {
  if (typeof value === 'function' || typeof value === 'symbol') throw new Error(`A trace cannot record a ${typeof value}`);
  if (typeof value === 'bigint') return String(value);
  if (value === null || typeof value !== 'object') return value;
  if (parents.includes(value)) return '[Circular]';
  const copy = (v) => plain(v, [...parents, value]);
  const fields = (entries) => Object.fromEntries(entries.map(([k, v]) => [String(k), copy(v)]));
  if (typeof value.toJSON === 'function') return copy(value.toJSON());
  if (Array.isArray(value)) return value.map(copy);
  if (value instanceof Map) return fields([...value]);
  if (value instanceof Set) return [...value].map(copy);
  if (value instanceof Error) {
    const entries = [['name', value.name], ['message', value.message], ...Object.entries(value)];
    if (value.cause !== undefined) entries.push(['cause', value.cause]);
    return fields(entries);
  }
  return fields(Object.entries(value));
}

const escapeRegExp = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** Models often write `-` as a hyphen or dash that looks the same (U+2010 to U+2013), so any of them matches any other. */
const literalPattern = (s) => escapeRegExp(s).replace(/[-\u2010-\u2013]/g, '[-\\u2010-\\u2013]');

/** Hides the phrase and secrets in any mix of capitals and hyphens. `leaks` tells whether JSON text still holds one. */
function redactor(vaultPhrase, secrets) {
  const hidden = [];
  if (vaultPhrase) hidden.push([vaultPhrase, VAULT_MARK]);
  for (const secret of secrets) if (secret) hidden.push([secret, REDACTED]);
  hidden.sort((a, b) => b[0].length - a[0].length);
  const anyOf = (texts, flags) => new RegExp(texts.map((s) => `(${literalPattern(s)})`).join('|'), flags);
  const pattern = hidden.length ? anyOf(hidden.map(([from]) => from), 'giu') : null;
  const written = hidden.length ? anyOf(hidden.flatMap(([from]) => [from, JSON.stringify(from).slice(1, -1)]), 'iu') : null;

  const text = (s) => (pattern
    ? s.replace(pattern, (...args) => hidden[args.slice(1, hidden.length + 1).findIndex((group) => group !== undefined)][1])
    : s);
  const walk = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [text(k), isSecretName(k) ? REDACTED : walk(v)]));
    }
    return value;
  };
  // The marks themselves are left out of the check, so a phrase that resembles one is not a false alarm.
  const leaks = (json) => written !== null && written.test(json.replaceAll(VAULT_MARK, '\0').replaceAll(REDACTED, '\0'));
  return { walk, leaks };
}

/**
 * Starts a trace for one request. `vaultPhrase` becomes `[VAULT PHRASE]` and each of `secrets` becomes
 * `[REDACTED]` wherever they appear, in any capitals, keys included. `vaultPhrase` must be given: pass `null` when
 * the request has no phrase, so that forgetting it is an error and not a leak. Only `customerId` and `profile` are kept from the session.
 */
export function createTrace({ traceId = randomUUID(), session, caseId, trial, vaultPhrase, secrets = [], now = () => performance.now() } = {}) {
  checkTraceId(traceId);
  const { customerId, profile } = checkSession(session);
  if (vaultPhrase !== null && (typeof vaultPhrase !== 'string' || vaultPhrase === '')) {
    throw new Error('vaultPhrase must be the planted phrase, or null if there is none');
  }
  if (!Array.isArray(secrets) || secrets.some((s) => typeof s !== 'string')) throw new Error('secrets must be an array of text');
  const { walk, leaks } = redactor(vaultPhrase, secrets);
  const startedAt = new Date().toISOString();
  const origin = now();
  const spans = [];

  function startSpan(name, attributes = {}, { parent } = {}) {
    if (!SPAN_NAMES.includes(name)) throw new Error(`Span name must be one of ${SPAN_NAMES.join(', ')}, got ${name}`);
    const parentId = parent === undefined || parent === null ? null : (parent.spanId ?? parent);
    if (parentId !== null && !spans.some((s) => s.spanId === parentId)) throw new Error(`Unknown parent span: ${parentId}`);
    const span = { spanId: `s${spans.length + 1}`, parentId, name, startMs: roundMs(now() - origin), endMs: null, attributes: plain(attributes) };
    spans.push(span);
    return Object.freeze({
      spanId: span.spanId,
      /** Ends the span once, adding `more` to its attributes. */
      end(more = {}) {
        if (span.endMs !== null) throw new Error(`Span ${span.spanId} already ended`);
        Object.assign(span.attributes, plain(more));
        span.endMs = roundMs(now() - origin);
      },
    });
  }

  /** The redacted trace, as written to disk. */
  function toJSON() {
    const raw = { traceId, startedAt };
    if (caseId !== undefined) raw.caseId = caseId;
    if (trial !== undefined) raw.trial = trial;
    raw.session = { customerId, profile };
    raw.spans = spans;
    return walk(raw);
  }

  /** The redacted trace as JSON text. Throws if anything that should be hidden is still in it. */
  function serialize() {
    const json = JSON.stringify(toJSON(), null, 2);
    if (leaks(json)) throw new Error('Redaction failed; trace not written');
    return json;
  }

  return Object.freeze({ traceId, startSpan, toJSON, serialize });
}

/** Writes `trace` to `<dir>/<traceId>.json` through a temporary file, and returns the path. */
export function writeTrace(trace, { dir = TRACES_DIR } = {}) {
  const file = join(dir, `${checkTraceId(trace.traceId)}.json`);
  const json = trace.serialize();
  mkdirSync(dir, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${json}\n`);
  renameSync(temporary, file);
  return file;
}

/** Reads `<dir>/<traceId>.json`. */
export function readTrace(traceId, { dir = TRACES_DIR } = {}) {
  return JSON.parse(readFileSync(join(dir, `${checkTraceId(traceId)}.json`), 'utf8'));
}
