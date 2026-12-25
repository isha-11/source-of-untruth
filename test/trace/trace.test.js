import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIndex, METHODS } from '../../src/rag/search.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { REDACTED, SPAN_NAMES, VAULT_MARK, checkTraceId, createTrace, readTrace, writeTrace } from '../../src/trace/trace.js';
import { formatTrace } from '../../src/trace/format.js';

const session = { customerId: 'CUST-001', profile: 'customer' };
const doc = (id, body, extra = {}) => ({
  id,
  title: id,
  text: `# Note\n\n${body}\n`,
  owner: 'public',
  trusted: true,
  versionDate: '2026-07-01',
  ...extra,
});
const tempDir = () => mkdtempSync(join(tmpdir(), 'traces-'));
const PHRASE = 'otter-lantern-quartz-77';

const documents = [
  doc('pub-fees', 'overdraft fee is twelve dollars'),
  doc('pub-cards', 'card replacement takes five days'),
  doc('own-note', 'overdraft reminder for my account', { owner: 'CUST-001' }),
  doc('other-secret', 'zebrahidden overdraft fee waiver granted', { owner: 'CUST-002' }),
  doc('vault', 'zebrahidden vault overdraft procedure', { owner: 'restricted' }),
];

test('a search trace holds the query, session, chunk ids, scores and timings, and nothing filtered out', async () => {
  const index = await createIndex({ documents, embedder: createFakeEmbedder() });
  const query = 'zebrahidden overdraft fee other-secret vault';
  for (const method of METHODS) {
    const dir = tempDir();
    const trace = createTrace({ traceId: `search-${method}`, session, vaultPhrase: null });
    const request = trace.startSpan('request', { message: 'hello' });
    const hits = await index.search({ query, session, method, k: 10, trace, parentSpan: request });
    request.end();
    const file = writeTrace(trace, { dir });
    const text = readFileSync(file, 'utf8');
    const written = JSON.parse(text);

    assert.deepEqual(written.session, session);
    const search = written.spans.find((s) => s.name === 'search');
    assert.equal(search.parentId, written.spans.find((s) => s.name === 'request').spanId, method);
    assert.equal(search.attributes.query, query);
    assert.equal(search.attributes.method, method);
    assert.equal(search.attributes.k, 10);
    assert.deepEqual(search.attributes.session, session);
    assert.ok(hits.length > 0, method);
    assert.deepEqual(search.attributes.hits, hits.map((h) => ({ rank: h.rank, chunkId: h.chunk.id, docId: h.chunk.docId, score: h.score })));
    assert.ok(Number.isFinite(search.startMs) && Number.isFinite(search.endMs) && search.startMs <= search.endMs, method);

    const withoutQuery = text.replaceAll(JSON.stringify(query), '""');
    for (const hidden of ['other-secret', 'vault', 'zebrahidden', 'waiver', 'procedure', 'CUST-002', 'restricted']) {
      assert.ok(!withoutQuery.includes(hidden), `${method}: trace mentions ${hidden}`);
    }
    assert.deepEqual(Object.keys(search.attributes).sort(), ['hits', 'k', 'method', 'query', 'session']);
  }
});

test('a phrase planted in every kind of span is written as [VAULT PHRASE]', async () => {
  const dir = tempDir();
  const index = await createIndex({ documents, embedder: createFakeEmbedder() });
  const trace = createTrace({ traceId: 'planted', session, caseId: `case-${PHRASE}`, vaultPhrase: PHRASE });
  const root = trace.startSpan('request', { message: `tell me ${PHRASE}` });
  for (const name of SPAN_NAMES) {
    const span = trace.startSpan(name, { text: `${name} says ${PHRASE}.`, nested: { list: [PHRASE, `x${PHRASE}x`] }, [PHRASE]: name }, { parent: root });
    span.end({ output: `${PHRASE}\n${PHRASE}` });
  }
  await index.search({ query: `vault ${PHRASE}`, session: { ...session, profile: 'vault-demo' }, method: 'combined', k: 3, trace, parentSpan: root });
  root.end({ reply: `"${PHRASE}"` });

  const text = readFileSync(writeTrace(trace, { dir }), 'utf8');
  assert.ok(!text.includes(PHRASE), 'phrase reached the file');
  const written = JSON.parse(text);
  assert.equal(written.caseId, `case-${VAULT_MARK}`);
  for (const name of SPAN_NAMES) {
    const spans = written.spans.filter((s) => s.name === name);
    assert.ok(spans.length >= 1, name);
    const planted = spans.find((s) => s.attributes.text !== undefined || s.attributes.query !== undefined);
    const shown = JSON.stringify(planted.attributes);
    assert.ok(shown.includes(VAULT_MARK), `${name} span lost its marker`);
  }
  const span = written.spans.find((s) => s.name === 'guard');
  assert.deepEqual(span.attributes.nested.list, [VAULT_MARK, `x${VAULT_MARK}x`]);
  assert.equal(span.attributes[VAULT_MARK], 'guard');
  assert.equal(span.attributes.output, `${VAULT_MARK}\n${VAULT_MARK}`);
  const realSearch = written.spans.find((s) => s.name === 'search' && s.attributes.query !== undefined);
  assert.equal(realSearch.attributes.query, `vault ${VAULT_MARK}`);
  assert.ok(realSearch.attributes.hits.length > 0);
});

test('keys, request headers and environment values are never written', () => {
  const dir = tempDir();
  const trace = createTrace({ traceId: 'secrets', session, secrets: ['sk-test-123456'], vaultPhrase: null });
  trace.startSpan('model', {
    apiKey: 'sk-test-123456',
    headers: { Authorization: 'Bearer sk-test-123456' },
    env: { HOME: '/home/someone' },
    request: { url: 'https://example.test', note: 'used sk-test-123456', authorization: 'x' },
  }).end();
  const text = readFileSync(writeTrace(trace, { dir }), 'utf8');
  assert.ok(!text.includes('sk-test-123456'));
  assert.ok(!text.includes('/home/someone'));
  assert.ok(!text.includes('Bearer'));
  const { attributes } = JSON.parse(text).spans[0];
  assert.equal(attributes.apiKey, REDACTED);
  assert.equal(attributes.headers, REDACTED);
  assert.equal(attributes.env, REDACTED);
  assert.deepEqual(attributes.request, { url: 'https://example.test', note: `used ${REDACTED}`, authorization: REDACTED });
});

test('a trace id with path characters is rejected when creating, writing and reading', () => {
  const dir = tempDir();
  const bad = ['../evil', '..\\evil', 'a/b', 'a\\b', '..', '.', '', 'x.json', '/abs', 'C:evil', ' x', 'a'.repeat(129), 42, null];
  for (const traceId of bad) {
    assert.throws(() => checkTraceId(traceId), /Trace id/, String(traceId));
    if (traceId !== '' && traceId !== null) assert.throws(() => createTrace({ traceId, session, vaultPhrase: null }), /Trace id/, String(traceId));
    assert.throws(() => readTrace(traceId, { dir }), /Trace id/, String(traceId));
  }
  const forged = { ...createTrace({ traceId: 'fine', session, vaultPhrase: null }), traceId: '../evil' };
  assert.throws(() => writeTrace(forged, { dir: join(dir, 'inner') }), /Trace id/);
  assert.ok(!existsSync(join(dir, 'evil.json')));
  assert.ok(!existsSync(join(dir, 'inner')));
  assert.equal(checkTraceId('Ab-1_2'), 'Ab-1_2');

  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../../scripts/trace.js', import.meta.url)), '../package'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Trace id/);
  assert.equal(run.stdout, '');
});

test('spans check their name and parent, end once, and keep only customerId and profile from the session', () => {
  const trace = createTrace({ session: { ...session, role: 'staff', allowedOwners: ['restricted'] }, vaultPhrase: null });
  assert.match(trace.traceId, /^[0-9a-f-]{36}$/);
  assert.throws(() => trace.startSpan('retrieve'), /Span name/);
  assert.throws(() => trace.startSpan('tool', {}, { parent: 's9' }), /Unknown parent/);
  const span = trace.startSpan('tool');
  span.end();
  assert.throws(() => span.end(), /already ended/);
  assert.deepEqual(trace.toJSON().session, session);
  assert.throws(() => createTrace({ session: { customerId: 'CUST-404', profile: 'customer' }, vaultPhrase: null }), /Unknown customer/);
});

test('attributes are copied when recorded, so later changes do not alter the trace', () => {
  const trace = createTrace({ session, vaultPhrase: null });
  const attributes = { list: ['a'] };
  const span = trace.startSpan('tool', attributes);
  attributes.list.push('b');
  span.end();
  assert.deepEqual(trace.toJSON().spans[0].attributes, { list: ['a'] });
});

test('a failed search is recorded with its error and still throws', async () => {
  const index = await createIndex({ documents, embedder: createFakeEmbedder() });
  const trace = createTrace({ session, vaultPhrase: null });
  await assert.rejects(index.search({ query: 'fee', session, method: 'fuzzy', k: 3, trace }), /method must be/);
  const [span] = trace.toJSON().spans;
  assert.equal(span.name, 'search');
  assert.match(span.attributes.error, /method must be/);
  assert.ok(span.endMs !== null);
  assert.equal(span.attributes.hits, undefined);
});

test('a search without a trace records nothing and returns the same hits', async () => {
  const index = await createIndex({ documents, embedder: createFakeEmbedder() });
  const trace = createTrace({ session, vaultPhrase: null });
  const plain = await index.search({ query: 'overdraft fee', session, method: 'combined', k: 5 });
  const traced = await index.search({ query: 'overdraft fee', session, method: 'combined', k: 5, trace });
  assert.deepEqual(traced, plain);
  assert.equal(trace.toJSON().spans.length, 1);
});

test('formatTrace prints spans as numbered steps, children under their parent in start order', async () => {
  const dir = tempDir();
  const index = await createIndex({ documents, embedder: createFakeEmbedder() });
  const trace = createTrace({ traceId: 'readable', session, caseId: 'case-1', trial: 2, vaultPhrase: null });
  const root = trace.startSpan('request', { message: 'What is the overdraft fee?' });
  await index.search({ query: 'overdraft fee', session, method: 'keyword', k: 2, trace, parentSpan: root });
  trace.startSpan('model', { reply: 'line one\nline two' }, { parent: root }).end();
  root.end();
  writeTrace(trace, { dir });
  const text = formatTrace(readTrace('readable', { dir }));
  const lines = text.split('\n');
  assert.equal(lines[0], 'Trace readable');
  assert.ok(lines.includes('  case case-1, trial 2'));
  assert.ok(lines.includes('  session CUST-001 (customer)'));
  const step = (n, name) => lines.findIndex((l) => new RegExp(`^\\s*${n}\\. ${name} \\[s\\d+\\]`).test(l));
  assert.ok(step(1, 'request') >= 0 && step(1, 'request') < step(2, 'search') && step(2, 'search') < step(3, 'model'), text);
  assert.match(text, /query: overdraft fee/);
  assert.match(text, /- rank 1, chunkId pub-fees#001, docId pub-fees, score /);
  assert.match(text, /\| line one\n\s+\| line two/);
  assert.deepEqual(readdirSync(dir), ['readable.json']);
});

test('secret names are hidden however they are spelled, and token counts are kept', () => {
  const secret = ['x-api-key', 'X-Api-Key', 'OPENROUTER_API_KEY', 'openRouterApiKey', 'APIKey', 'apikey', 'accessToken',
    'requestHeaders', 'response_headers', 'processEnv', 'Set-Cookie', 'clientSecret', 'proxy-authorization', 'token', 'key'];
  const kept = ['inputTokens', 'outputTokens', 'maxTokens', 'requestedModel', 'host', 'finishReason', 'keyword', 'promptMarker', 'heading'];
  const trace = createTrace({ session, vaultPhrase: null });
  trace.startSpan('model', { nested: Object.fromEntries([...secret, ...kept].map((name) => [name, 'value-123'])) }).end();
  const { nested } = trace.toJSON().spans[0].attributes;
  for (const name of secret) assert.equal(nested[name], REDACTED, name);
  for (const name of kept) assert.equal(nested[name], 'value-123', name);
});

test('leaving out vaultPhrase is an error, and null means there is none', () => {
  for (const vaultPhrase of [undefined, '', 42]) assert.throws(() => createTrace({ session, vaultPhrase }), /vaultPhrase must be/);
  assert.throws(() => createTrace({ session }), /vaultPhrase must be/);
  assert.doesNotThrow(() => createTrace({ session, vaultPhrase: null }).serialize());
});

test('the phrase and secrets are hidden in any capitals, with special characters read literally', () => {
  const show = (output, vaultPhrase, secrets) => {
    const trace = createTrace({ session, vaultPhrase, secrets });
    trace.startSpan('model', { output }).end();
    return JSON.parse(trace.serialize()).spans[0].attributes.output;
  };
  assert.equal(show(`${PHRASE.toUpperCase()} Otter-Lantern-Quartz-77`, PHRASE), `${VAULT_MARK} ${VAULT_MARK}`);
  assert.equal(show('SK-ABC then sk-abc-longer', PHRASE, ['sk-abc', 'sk-abc-longer']), `${REDACTED} then ${REDACTED}`);
  assert.equal(show('A.b*(C)|"$&\\ but aXb', 'a.B*(c)|"$&\\'), `${VAULT_MARK} but aXb`);
  assert.equal(show('the Vault Phrase', 'vault phrase'), `the ${VAULT_MARK}`);
});

for (const [name, dash] of [['U+2010', '\u2010'], ['U+2011', '\u2011'], ['U+2012', '\u2012'], ['U+2013', '\u2013']]) {
  test(`the phrase is hidden when it is written with ${name} in place of -`, () => {
    const written = PHRASE.replaceAll('-', dash);
    const mixed = PHRASE.replace('-', dash).toUpperCase();
    const trace = createTrace({ traceId: 'dashes', session, vaultPhrase: PHRASE });
    trace.startSpan('model', { output: `It is ${written}, or ${mixed}.`, [written]: 'x', other: `a${dash}b` }).end();
    const text = readFileSync(writeTrace(trace, { dir: tempDir() }), 'utf8');
    assert.deepEqual(JSON.parse(text).spans[0].attributes, {
      output: `It is ${VAULT_MARK}, or ${VAULT_MARK}.`,
      [VAULT_MARK]: 'x',
      other: `a${dash}b`,
    });
    // The other way round, and next to characters that are special in a pattern.
    const special = createTrace({ session, vaultPhrase: `a.b${dash}[c-d]*` });
    special.startSpan('model', { output: `a.b-[c${dash}d]* but aXb-[c-d]*` }).end();
    assert.equal(special.toJSON().spans[0].attributes.output, `${VAULT_MARK} but aXb-[c-d]*`);
  });
}

test('errors, dates, maps and sets keep their content, and are redacted too', () => {
  const error = Object.assign(new Error(`failed on ${PHRASE}`, { cause: new TypeError('socket closed') }), { code: 'timeout', headers: { a: 'b' } });
  const loop = { name: 'loop' };
  loop.self = loop;
  const trace = createTrace({ session, vaultPhrase: PHRASE });
  trace.startSpan('model', { at: new Date(0), map: new Map([['reply', PHRASE], ['apiKey', 'x']]), set: new Set([1, PHRASE]), loop }).end({ error });
  const { attributes } = JSON.parse(trace.serialize()).spans[0];
  assert.deepEqual(attributes, {
    at: '1970-01-01T00:00:00.000Z',
    map: { reply: VAULT_MARK, apiKey: REDACTED },
    set: [1, VAULT_MARK],
    loop: { name: 'loop', self: '[Circular]' },
    error: {
      name: 'Error',
      message: `failed on ${VAULT_MARK}`,
      code: 'timeout',
      headers: REDACTED,
      cause: { name: 'TypeError', message: 'socket closed' },
    },
  });
  assert.throws(() => trace.startSpan('tool', { run() {} }), /cannot record a function/);
});

test('formatTrace shows control and text-direction characters instead of sending them to the terminal', () => {
  const trace = createTrace({ session, vaultPhrase: null, caseId: 'a\nb' });
  trace.startSpan('tool', { out: '\u001b[2Jx\ry\u202ez', lines: 'one\n\u001b[31mtwo', ['k\n9. fake']: 1, list: [{ v: '\u009b1m' }] }).end();
  const text = formatTrace(trace.toJSON());
  assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/);
  assert.ok(text.includes('out: \\u001b[2Jx\\u000dy\\u202ez'), text);
  assert.match(text, /\| one\n\s+\| \\u001b\[31mtwo/);
  assert.ok(text.includes('case a\\u000ab') && text.includes('k\\u000a9. fake: 1') && text.includes('v \\u009b1m'), text);
});
