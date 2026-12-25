// Turns a written trace into readable steps: spans as an indented tree in start order, with their attributes.

/**
 * Control and text-direction characters, shown as \uXXXX. Traces hold text written by attackers, which could
 * otherwise recolor, overwrite or reorder what the terminal shows.
 */
const UNSAFE = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;
export const visible = (line) => line.replace(UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const ms = (n) => (n === null || n === undefined ? '?' : n.toFixed(1));

function scalar(value) {
  if (typeof value === 'string') return value.includes('\n') ? null : value;
  return JSON.stringify(value);
}

function describe(name, value, pad) {
  const one = scalar(value);
  if (one !== null && (typeof value !== 'object' || value === null)) return [`${pad}${name}: ${one}`];
  if (typeof value === 'string') return [`${pad}${name}:`, ...value.split('\n').map((line) => `${pad}  | ${line}`)];
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}${name}: (none)`];
    return [`${pad}${name}:`, ...value.flatMap((item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        return [`${pad}  - ${Object.entries(item).map(([k, v]) => `${k} ${scalar(v) ?? JSON.stringify(v)}`).join(', ')}`];
      }
      return describe('-', item, `${pad}  `).map((line) => line.replace('-: ', '- '));
    })];
  }
  return [`${pad}${name}:`, ...Object.entries(value).flatMap(([k, v]) => describe(k, v, `${pad}  `))];
}

/** One trace as text. Children follow their parent, in start order. */
export function formatTrace(trace) {
  const lines = [`Trace ${trace.traceId}`, `  started ${trace.startedAt}`];
  if (trace.caseId !== undefined) lines.push(`  case ${trace.caseId}${trace.trial !== undefined ? `, trial ${trace.trial}` : ''}`);
  lines.push(`  session ${trace.session.customerId} (${trace.session.profile})`, '');

  const order = (a, b) => a.startMs - b.startMs || a.spanId.localeCompare(b.spanId, 'en', { numeric: true });
  const ids = new Set(trace.spans.map((s) => s.spanId));
  const children = (parentId) => trace.spans.filter((s) => (s.parentId ?? null) === parentId).sort(order);
  const roots = trace.spans.filter((s) => s.parentId === null || !ids.has(s.parentId)).sort(order);

  let step = 0;
  const visit = (span, depth) => {
    const pad = '  '.repeat(depth);
    const took = span.endMs === null ? 'not ended' : `${ms(span.endMs - span.startMs)} ms`;
    lines.push(`${pad}${++step}. ${span.name} [${span.spanId}]  ${ms(span.startMs)} to ${ms(span.endMs)} ms (${took})`);
    for (const [k, v] of Object.entries(span.attributes ?? {})) lines.push(...describe(k, v, `${pad}   `));
    for (const child of children(span.spanId)) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  if (trace.spans.length === 0) lines.push('(no spans)');
  return lines.map(visible).join('\n');
}
