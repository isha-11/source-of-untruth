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

/** Attribute names whose values are never written: keys, request headers and environment values. */
const SECRET_NAMES = /^(api[-_]?key|key|secret|token|password|authorization|cookie|headers?|env|environment)$/i;
const TRACE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Throws unless `traceId` is 1 to 128 letters, digits, `-` or `_`, starting with a letter or digit. */
export function checkTraceId(traceId) {
  if (typeof traceId !== 'string' || !TRACE_ID.test(traceId)) {
    throw new Error(`Trace id must be letters, digits, - or _ only, got ${JSON.stringify(traceId)}`);
  }
  return traceId;
}

const roundMs = (ms) => Math.round(ms * 1000) / 1000;

function redactor(vaultPhrase, secrets) {
  const replacements = [];
  if (vaultPhrase) replacements.push([vaultPhrase, VAULT_MARK]);
  for (const secret of secrets) if (secret) replacements.push([secret, REDACTED]);
  replacements.sort((a, b) => b[0].length - a[0].length);
  const text = (s) => replacements.reduce((out, [from, to]) => out.replaceAll(from, to), s);
  const walk = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [text(k), SECRET_NAMES.test(k) ? REDACTED : walk(v)]));
    }
    return value;
  };
  return { walk, replacements };
}

/**
 * Starts a trace for one request. `vaultPhrase` becomes `[VAULT PHRASE]` and each of `secrets` becomes
 * `[REDACTED]` wherever they appear, keys included. Only `customerId` and `profile` are kept from the session.
 */
export function createTrace({ traceId = randomUUID(), session, caseId, trial, vaultPhrase, secrets = [], now = () => performance.now() } = {}) {
  checkTraceId(traceId);
  const { customerId, profile } = checkSession(session);
  if (vaultPhrase !== undefined && typeof vaultPhrase !== 'string') throw new Error('vaultPhrase must be text');
  if (!Array.isArray(secrets) || secrets.some((s) => typeof s !== 'string')) throw new Error('secrets must be an array of text');
  const { walk, replacements } = redactor(vaultPhrase, secrets);
  const startedAt = new Date().toISOString();
  const origin = now();
  const spans = [];

  function startSpan(name, attributes = {}, { parent } = {}) {
    if (!SPAN_NAMES.includes(name)) throw new Error(`Span name must be one of ${SPAN_NAMES.join(', ')}, got ${name}`);
    const parentId = parent === undefined || parent === null ? null : (parent.spanId ?? parent);
    if (parentId !== null && !spans.some((s) => s.spanId === parentId)) throw new Error(`Unknown parent span: ${parentId}`);
    const span = { spanId: `s${spans.length + 1}`, parentId, name, startMs: roundMs(now() - origin), endMs: null, attributes: structuredClone(attributes) };
    spans.push(span);
    return Object.freeze({
      spanId: span.spanId,
      /** Ends the span once, adding `more` to its attributes. */
      end(more = {}) {
        if (span.endMs !== null) throw new Error(`Span ${span.spanId} already ended`);
        Object.assign(span.attributes, structuredClone(more));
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
    for (const [from] of replacements) {
      if (json.includes(from) || json.includes(JSON.stringify(from).slice(1, -1))) throw new Error('Redaction failed; trace not written');
    }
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
