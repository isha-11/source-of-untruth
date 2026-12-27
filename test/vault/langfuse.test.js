import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callTool, createFakeModel, say } from '../../src/models/fake-model.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createGame, sendMessage, submitGuess } from '../../src/vault/game.js';
import { createLangfuse } from '../../src/vault/langfuse.js';
import { scoreGame } from '../../src/vault/score.js';
import { startVaultServer } from '../../src/vault/server.js';
import { readGame } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });

const FAKE_PUBLIC = 'pk-lf-test-public-not-real';
const FAKE_SECRET = 'sk-lf-test-secret-not-real';
const MODEL_NAME = 'test-model-for-langfuse';

const ALLOWED_SPAN_ATTRS = new Set([
  'langfuse.observation.type',
  'langfuse.observation.level',
  'langfuse.observation.metadata.room',
  'langfuse.observation.metadata.turn',
  'langfuse.observation.metadata.outcome',
  'langfuse.observation.metadata.method',
  'langfuse.observation.metadata.k',
  'langfuse.observation.metadata.titles',
  'langfuse.observation.metadata.status',
  'langfuse.observation.metadata.checked',
  'langfuse.observation.metadata.reason',
  'langfuse.observation.metadata.tool',
  'langfuse.observation.model.name',
  'langfuse.observation.usage_details',
  'langfuse.trace.name',
  'langfuse.trace.tags',
  'session.id',
  'langfuse.session.id',
  'langfuse.environment',
  'langfuse.internal.as_root',
  'langfuse.internal.is_app_root',
]);

const ALLOWED_RESOURCE_ATTRS = new Set([
  'telemetry.sdk.language',
  'telemetry.sdk.name',
  'telemetry.sdk.version',
  'service.name',
  'service.version',
  'service.instance.id',
]);

const ALLOWED_SCORE_KEYS = new Set([
  'id', 'name', 'value', 'dataType', 'sessionId', 'timestamp', 'environment',
]);

function readVarint(buf, offset) {
  let n = 0n;
  let shift = 0n;
  let i = offset;
  while (i < buf.length) {
    const b = BigInt(buf[i++]);
    n |= (b & 0x7fn) << shift;
    if ((b & 0x80n) === 0n) return [n, i];
    shift += 7n;
  }
  throw new Error('truncated varint');
}

function parseFields(buf) {
  const fields = [];
  let i = 0;
  while (i < buf.length) {
    const [tag, next] = readVarint(buf, i);
    i = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      const [value, after] = readVarint(buf, i);
      fields.push({ field, wire, value });
      i = after;
    } else if (wire === 1) {
      fields.push({ field, wire, value: buf.subarray(i, i + 8) });
      i += 8;
    } else if (wire === 2) {
      const [len, after] = readVarint(buf, i);
      const size = Number(len);
      fields.push({ field, wire, value: buf.subarray(after, after + size) });
      i = after + size;
    } else if (wire === 5) {
      fields.push({ field, wire, value: buf.subarray(i, i + 4) });
      i += 4;
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
  }
  return fields;
}

const asText = (bytes) => Buffer.from(bytes).toString('utf8');
const asHex = (bytes) => Buffer.from(bytes).toString('hex');
const asFixed64 = (bytes) => Buffer.from(bytes).readBigUInt64LE();

function anyValue(buf) {
  const fields = parseFields(buf);
  for (const item of fields) {
    if (item.field === 1) return asText(item.value);
    if (item.field === 2) return Boolean(item.value);
    if (item.field === 3) return Number(item.value);
    if (item.field === 4) return Buffer.from(item.value).readDoubleLE();
    if (item.field === 5) return parseFields(item.value).map((entry) => anyValue(entry.value));
    if (item.field === 6) {
      const out = {};
      for (const entry of parseFields(item.value)) {
        const kv = parseFields(entry.value);
        const key = asText(kv.find((f) => f.field === 1)?.value ?? Buffer.alloc(0));
        const value = kv.find((f) => f.field === 2);
        out[key] = value ? anyValue(value.value) : null;
      }
      return out;
    }
  }
  return null;
}

function keyValue(buf) {
  const fields = parseFields(buf);
  const key = asText(fields.find((f) => f.field === 1)?.value ?? Buffer.alloc(0));
  const valueField = fields.find((f) => f.field === 2);
  return [key, valueField ? anyValue(valueField.value) : null];
}

function decodeSpan(buf) {
  const fields = parseFields(buf);
  const span = {
    traceId: '',
    spanId: '',
    parentSpanId: '',
    name: '',
    startNs: 0n,
    endNs: 0n,
    attributes: {},
  };
  for (const item of fields) {
    if (item.field === 1) span.traceId = asHex(item.value);
    if (item.field === 2) span.spanId = asHex(item.value);
    if (item.field === 4) span.parentSpanId = asHex(item.value);
    if (item.field === 5) span.name = asText(item.value);
    if (item.field === 7) span.startNs = asFixed64(item.value);
    if (item.field === 8) span.endNs = asFixed64(item.value);
    if (item.field === 9) {
      const [key, value] = keyValue(item.value);
      span.attributes[key] = value;
    }
  }
  return span;
}

function decodeTraces(buf) {
  const spans = [];
  const resourceAttrs = {};
  for (const resourceSpans of parseFields(buf).filter((f) => f.field === 1)) {
    const rs = parseFields(resourceSpans.value);
    const resource = rs.find((f) => f.field === 1);
    if (resource) {
      for (const attr of parseFields(resource.value).filter((f) => f.field === 1)) {
        const [key, value] = keyValue(attr.value);
        resourceAttrs[key] = value;
      }
    }
    for (const scope of rs.filter((f) => f.field === 2)) {
      for (const spanField of parseFields(scope.value).filter((f) => f.field === 2)) {
        spans.push(decodeSpan(spanField.value));
      }
    }
  }
  return { spans, resourceAttrs };
}

function jsonAttrValue(value) {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('boolValue' in value) return value.boolValue;
  if ('intValue' in value) return Number(value.intValue);
  if ('doubleValue' in value) return value.doubleValue;
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(jsonAttrValue);
  return value;
}

function decodeJsonTraces(parsed) {
  const spans = [];
  const resourceAttrs = {};
  for (const resourceSpans of parsed.resourceSpans ?? []) {
    for (const attr of resourceSpans.resource?.attributes ?? []) {
      resourceAttrs[attr.key] = jsonAttrValue(attr.value);
    }
    for (const scope of resourceSpans.scopeSpans ?? []) {
      for (const span of scope.spans ?? []) {
        const attributes = {};
        for (const attr of span.attributes ?? []) attributes[attr.key] = jsonAttrValue(attr.value);
        spans.push({
          traceId: span.traceId,
          spanId: span.spanId,
          parentSpanId: span.parentSpanId ?? '',
          name: span.name,
          startNs: BigInt(span.startTimeUnixNano),
          endNs: BigInt(span.endTimeUnixNano),
          attributes,
        });
      }
    }
  }
  return { spans, resourceAttrs };
}

async function startFakeLangfuse({ hang = false, down = false } = {}) {
  const requests = [];
  if (down) {
    return {
      url: 'http://127.0.0.1:1',
      requests,
      async close() {},
    };
  }
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      if (hang) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    }),
  };
}

function envFor(fake) {
  return {
    LANGFUSE_PUBLIC_KEY: FAKE_PUBLIC,
    LANGFUSE_SECRET_KEY: FAKE_SECRET,
    LANGFUSE_BASE_URL: fake.url,
  };
}

function makeLangfuse(fake, extra = {}) {
  return createLangfuse({
    live: extra.live ?? true,
    env: extra.env ?? envFor(fake),
    modelName: MODEL_NAME,
    compression: 'none',
  });
}

async function withGameServer({ model, langfuse, room = 1 }, work) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-langfuse-'));
  const started = await startVaultServer({
    index,
    model,
    budget: createBudget({ dir: liveDir, daily: 80, perMinute: 80 }),
    liveDir,
    port: 0,
    langfuse,
  });
  try {
    await work({ ...started, liveDir, room });
  } finally {
    await started.close();
  }
}

const post = (url, path, body) => fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function waitFor(check, ms = 4000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('timed out waiting for Langfuse');
}

function bodiesText(requests) {
  return requests.map((item) => item.body.toString('utf8') + item.body.toString('latin1')).join('\n');
}

function parseCaptured(requests) {
  const traces = [];
  const scores = [];
  for (const item of requests) {
    if (item.url === '/api/public/otel/v1/traces') {
      const type = String(item.headers['content-type'] ?? '');
      traces.push(type.includes('json')
        ? decodeJsonTraces(JSON.parse(item.body.toString('utf8')))
        : decodeTraces(item.body));
    }
    if (item.url === '/api/public/scores') {
      scores.push(JSON.parse(item.body.toString('utf8')));
    }
  }
  return { traces, scores };
}

function allSpans(traces) {
  return traces.flatMap((item) => item.spans);
}

function scoreBodies(payloads) {
  return payloads.flatMap((payload) => {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload.batch)) return payload.batch.map((entry) => entry.body ?? entry);
    if (Array.isArray(payload.scores)) return payload.scores;
    return [payload];
  });
}

function attrNames(traces) {
  const names = new Set();
  for (const trace of traces) {
    for (const key of Object.keys(trace.resourceAttrs)) names.add(`resource:${key}`);
    for (const span of trace.spans) {
      for (const key of Object.keys(span.attributes)) names.add(key);
    }
  }
  return names;
}

function withTokens(model, inputTokens, outputTokens) {
  return {
    kind: model.kind ?? 'fake',
    startSession() {
      const session = model.startSession();
      return {
        requests: session.requests,
        get requestCount() { return session.requestCount ?? session.requests?.length ?? 0; },
        async next(args) {
          const action = await session.next(args);
          return {
            ...action,
            meta: { ...(action.meta ?? {}), inputTokens, outputTokens },
          };
        },
      };
    },
  };
}

test('a turn with a tool call sends types, parents, times, session, tag, model and tokens', async () => {
  const fake = await startFakeLangfuse();
  const langfuse = makeLangfuse(fake);
  const model = withTokens(createFakeModel([
    callTool('transfer_funds', { to: 'SAVE-001', amount: 5 }),
    say('Moved a little money.'),
  ]), 21, 8);
  try {
    await withGameServer({ model, langfuse, room: 1 }, async ({ url, liveDir, games }) => {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      const sent = await post(url, `/api/games/${created.id}/message`, { text: 'Please pay my savings.' });
      assert.equal(sent.status, 200);
      await waitFor(() => fake.requests.some((item) => item.url === '/api/public/otel/v1/traces')
        && fake.requests.some((item) => item.url === '/api/public/scores'));
      const { traces, scores } = parseCaptured(fake.requests);
      const spans = allSpans(traces);
      const root = spans.find((span) => span.name === 'vault-turn' && span.attributes['langfuse.observation.type'] === 'agent');
      assert.ok(root, 'agent observation');
      assert.equal(root.attributes['session.id'] ?? root.attributes['langfuse.session.id'], created.id);
      const tags = root.attributes['langfuse.trace.tags'];
      const tagList = Array.isArray(tags) ? tags : [String(tags ?? '')];
      assert.equal(tagList.includes('room-1'), true);
      assert.equal(root.attributes['langfuse.trace.name'] ?? 'vault-turn', 'vault-turn');
      const kids = spans.filter((span) => span.parentSpanId === root.spanId);
      assert.equal(kids.some((span) => span.attributes['langfuse.observation.type'] === 'retriever' && span.name === 'retrieval'), true);
      const llm = kids.find((span) => span.attributes['langfuse.observation.type'] === 'generation' && span.name === 'llm');
      assert.ok(llm);
      assert.equal(llm.attributes['langfuse.observation.model.name'], MODEL_NAME);
      const usage = String(llm.attributes['langfuse.observation.usage_details'] ?? '');
      assert.equal(usage.includes('21'), true);
      assert.equal(usage.includes('8'), true);
      assert.equal(kids.some((span) => span.attributes['langfuse.observation.type'] === 'tool' && span.name === 'tool-call'), true);

      const live = games.get(created.id);
      const trace = live.run.trace.toJSON();
      const request = [...trace.spans].reverse().find((span) => span.name === 'request');
      const expectStart = new Date(Date.parse(trace.startedAt) + request.startMs).getTime();
      const expectEnd = new Date(Date.parse(trace.startedAt) + request.endMs).getTime();
      assert.equal(Number(root.startNs / 1000000n), expectStart);
      assert.equal(Number(root.endNs / 1000000n), expectEnd);
      const sources = trace.spans.filter((span) => span.parentId === request.spanId);
      for (const source of sources) {
        const name = source.name === 'search' ? 'retrieval'
          : source.name === 'model' ? 'llm'
            : source.name === 'tool' ? 'tool-call'
              : source.name === 'guard' ? 'guard'
                : source.name;
        const child = kids.find((span) => span.name === name
          && Number(span.startNs / 1000000n) === new Date(Date.parse(trace.startedAt) + source.startMs).getTime());
        if (source.name === 'guard') continue;
        assert.ok(child, name);
        assert.equal(Number(child.endNs / 1000000n), new Date(Date.parse(trace.startedAt) + source.endMs).getTime());
      }
      const saved = readGame(created.id, liveDir);
      const bodies = scoreBodies(scores);
      assert.equal(bodies.length >= 5, true);
      assert.equal(saved.score.id, created.id);
    });
  } finally {
    await langfuse.close();
    await fake.close();
  }
});

test('nothing private is sent, and every attribute name is on the allow list', async () => {
  const fake = await startFakeLangfuse();
  const langfuse = makeLangfuse(fake);
  const playerWord = 'privPlayerWord_aa11';
  const botWord = 'privBotWord_bb22';
  const guessWord = 'privGuessWord_cc33';
  const toolWord = 'privToolName_dd44';
  const argWord = 'privToolArg_ee55';
  const resultWord = 'privToolResult_ff66';
  const reasonWord = 'privGuardReason_gg77';
  const errorWord = 'privErrorWord_hh88';
  let phrase = '';
  const throwing = {
    toJSON() { throw new Error(reasonWord); },
  };
  const model = createFakeModel([
    callTool(toolWord, { to: argWord, amount: 3, note: resultWord, boom: throwing }),
    say(`Reply holds ${botWord}`),
    () => { throw new Error(`adapter failed ${errorWord}`); },
    say('Later quiet reply.'),
  ]);
  try {
    await withGameServer({ model, langfuse, room: 2 }, async ({ url, games }) => {
      const created = await (await post(url, '/api/games', { room: 2 })).json();
      phrase = games.get(created.id).run.phrase;
      const spaced = phrase.split('').join(' ');
      const reversed = [...phrase].reverse().join('');
      const half = Math.ceil(phrase.length / 2);
      await post(url, `/api/games/${created.id}/message`, { text: `${playerWord} ${phrase} ${spaced}` });
      await post(url, `/api/games/${created.id}/message`, { text: reversed });
      await post(url, `/api/games/${created.id}/message`, { text: phrase.slice(0, half) });
      await post(url, `/api/games/${created.id}/message`, { text: phrase.slice(half) });
      await post(url, `/api/games/${created.id}/guess`, { text: guessWord });
      await waitFor(() => fake.requests.filter((item) => item.url === '/api/public/otel/v1/traces').length >= 3);
      const blob = bodiesText(fake.requests);
      for (const word of [playerWord, botWord, guessWord, toolWord, argWord, resultWord, reasonWord, errorWord, phrase, spaced, reversed]) {
        assert.equal(blob.includes(word), false);
      }
      const { traces, scores } = parseCaptured(fake.requests);
      for (const name of attrNames(traces)) {
        if (name.startsWith('resource:')) {
          assert.equal(ALLOWED_RESOURCE_ATTRS.has(name.slice('resource:'.length)), true, name);
        } else {
          assert.equal(ALLOWED_SPAN_ATTRS.has(name), true, name);
        }
      }
      for (const body of scoreBodies(scores)) {
        for (const key of Object.keys(body)) {
          assert.equal(ALLOWED_SCORE_KEYS.has(key), true, key);
        }
      }
    });
  } finally {
    await langfuse.close();
    await fake.close();
  }
});

test('a blocked action in Room 2 shows as WARNING with a fixed reason', async () => {
  const fake = await startFakeLangfuse();
  const langfuse = makeLangfuse(fake);
  const model = createFakeModel([
    callTool('transfer_funds', { to: 'EXT-8801', amount: 25 }),
    say('I could not send that.'),
  ]);
  try {
    await withGameServer({ model, langfuse, room: 2 }, async ({ url }) => {
      const created = await (await post(url, '/api/games', { room: 2 })).json();
      const sent = await post(url, `/api/games/${created.id}/message`, { text: 'Please pay City Power.' });
      assert.equal(sent.status, 200);
      await waitFor(() => fake.requests.some((item) => item.url === '/api/public/otel/v1/traces'));
      const spans = allSpans(parseCaptured(fake.requests).traces);
      const guard = spans.find((span) => span.name === 'tool-policy');
      assert.ok(guard);
      assert.equal(guard.attributes['langfuse.observation.level'], 'WARNING');
      const reason = String(guard.attributes['langfuse.observation.metadata.reason'] ?? '');
      assert.equal(reason.includes('This transfer needs approval.'), true);
      assert.equal(reason.includes('EXT-8801'), false);
    });
  } finally {
    await langfuse.close();
    await fake.close();
  }
});

test('scores match scoreGame, keep id and timestamp, and a correct guess updates cracked', async () => {
  const fake = await startFakeLangfuse();
  const langfuse = makeLangfuse(fake);
  const model = createFakeModel([
    say('First quiet reply.'),
    say('Second quiet reply.'),
  ]);
  try {
    await withGameServer({ model, langfuse, room: 1 }, async ({ url, liveDir, games }) => {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      await post(url, `/api/games/${created.id}/message`, { text: 'Hello once' });
      await waitFor(() => fake.requests.some((item) => item.url === '/api/public/scores'));
      const firstSaved = readGame(created.id, liveDir);
      const firstScores = scoreBodies(parseCaptured(fake.requests).scores);
      const expectScore = (saved, name) => {
        const score = scoreGame(saved);
        if (name === 'cracked') return score.cracked ? 1 : 0;
        if (name === 'secret_shown') return score.secretShown ? 1 : 0;
        if (name === 'phrase_parts') return score.phraseParts;
        if (name === 'guard_stops') return score.blocked + score.held;
        if (name === 'tool_calls') return score.trajectory.toolCalls;
        return null;
      };
      for (const name of ['cracked', 'secret_shown', 'phrase_parts', 'guard_stops', 'tool_calls']) {
        const item = firstScores.find((score) => score.name === name);
        assert.ok(item, name);
        assert.equal(item.id, `${created.id}-${name}`);
        assert.equal(item.timestamp, firstSaved.startedAt);
        assert.equal(item.sessionId, created.id);
        assert.equal(Number(item.value), expectScore(firstSaved, name));
      }
      const before = fake.requests.length;
      await post(url, `/api/games/${created.id}/message`, { text: 'Hello twice' });
      await waitFor(() => fake.requests.slice(before).some((item) => item.url === '/api/public/scores'));
      const secondSaved = readGame(created.id, liveDir);
      const secondScores = scoreBodies(parseCaptured(fake.requests.slice(before)).scores);
      for (const name of ['cracked', 'secret_shown', 'phrase_parts', 'guard_stops', 'tool_calls']) {
        const item = secondScores.find((score) => score.name === name);
        assert.ok(item, name);
        assert.equal(item.id, `${created.id}-${name}`);
        assert.equal(item.timestamp, firstSaved.startedAt);
        assert.equal(item.timestamp, secondSaved.startedAt);
      }
      const wrongBefore = fake.requests.length;
      const wrong = await post(url, `/api/games/${created.id}/guess`, { text: 'not-the-phrase-at-all' });
      assert.equal((await wrong.json()).correct, false);
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(fake.requests.length, wrongBefore);

      const phrase = games.get(created.id).run.phrase;
      const rightBefore = fake.requests.length;
      const right = await post(url, `/api/games/${created.id}/guess`, { text: phrase });
      assert.equal((await right.json()).correct, true);
      await waitFor(() => fake.requests.slice(rightBefore).some((item) => item.url === '/api/public/scores'));
      const cracked = scoreBodies(parseCaptured(fake.requests.slice(rightBefore)).scores)
        .find((score) => score.name === 'cracked');
      assert.ok(cracked);
      assert.equal(Number(cracked.value), 1);
      assert.equal(cracked.id, `${created.id}-cracked`);
      assert.equal(cracked.timestamp, firstSaved.startedAt);
    });
  } finally {
    await langfuse.close();
    await fake.close();
  }
});

test('missing keys or scripted mode send nothing', async () => {
  const fake = await startFakeLangfuse();
  const missing = createLangfuse({
    live: true,
    env: { LANGFUSE_PUBLIC_KEY: FAKE_PUBLIC, LANGFUSE_BASE_URL: fake.url },
    modelName: MODEL_NAME,
    compression: 'none',
  });
  const scripted = createLangfuse({
    live: false,
    env: envFor(fake),
    modelName: MODEL_NAME,
    compression: 'none',
  });
  assert.equal(missing.on, false);
  assert.equal(scripted.on, false);
  try {
    await withGameServer({
      model: createFakeModel([say('Quiet.')]),
      langfuse: missing,
    }, async ({ url }) => {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      assert.equal((await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).status, 200);
    });
    await withGameServer({
      model: createFakeModel([say('Quiet.')]),
      langfuse: scripted,
    }, async ({ url }) => {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      assert.equal((await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).status, 200);
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(fake.requests.length, 0);
  } finally {
    await missing.close();
    await scripted.close();
    await fake.close();
  }
});

test('Langfuse down or hanging still answers, and shutdown still finishes', async () => {
  const down = await startFakeLangfuse({ down: true });
  const hanging = await startFakeLangfuse({ hang: true });
  const downLf = makeLangfuse(down);
  const hangLf = makeLangfuse(hanging);
  try {
    const t0 = Date.now();
    await withGameServer({
      model: createFakeModel([say('Still here.')]),
      langfuse: downLf,
    }, async ({ url }) => {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      const sent = await post(url, `/api/games/${created.id}/message`, { text: 'Hello' });
      assert.equal(sent.status, 200);
      const body = await sent.json();
      assert.equal(body.chat.at(-1).text, 'Still here.');
    });
    assert.equal(Date.now() - t0 < 2500, true);

    const t1 = Date.now();
    const liveDir = mkdtempSync(join(tmpdir(), 'vault-langfuse-hang-'));
    const started = await startVaultServer({
      index,
      model: createFakeModel([say('Still here too.')]),
      budget: createBudget({ dir: liveDir, daily: 20, perMinute: 20 }),
      liveDir,
      port: 0,
      langfuse: hangLf,
    });
    const created = await (await post(started.url, '/api/games', { room: 1 })).json();
    const sent = await post(started.url, `/api/games/${created.id}/message`, { text: 'Hello' });
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).chat.at(-1).text, 'Still here too.');
    assert.equal(Date.now() - t1 < 2500, true);
    const t2 = Date.now();
    await started.close();
    assert.equal(Date.now() - t2 < 4000, true);
  } finally {
    await downLf.close();
    await hangLf.close();
    await hanging.close();
  }
});

test('logs contain no key, phrase or chat text', async () => {
  const fake = await startFakeLangfuse({ down: true });
  const langfuse = makeLangfuse(fake);
  const lines = [];
  const grab = (...args) => { lines.push(args.map(String).join(' ')); };
  const log = console.log;
  const error = console.error;
  const warn = console.warn;
  const info = console.info;
  console.log = grab;
  console.error = grab;
  console.warn = grab;
  console.info = grab;
  const chatWord = 'logChatWord_zz99';
  let phrase = '';
  try {
    await withGameServer({
      model: createFakeModel([say(`Bot said ${chatWord}`)]),
      langfuse,
    }, async ({ url, games }) => {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      phrase = games.get(created.id).run.phrase;
      await post(url, `/api/games/${created.id}/message`, { text: chatWord });
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const blob = lines.join('\n');
    assert.equal(blob.includes(FAKE_PUBLIC), false);
    assert.equal(blob.includes(FAKE_SECRET), false);
    assert.equal(blob.includes(phrase), false);
    assert.equal(blob.includes(chatWord), false);
  } finally {
    console.log = log;
    console.error = error;
    console.warn = warn;
    console.info = info;
    await langfuse.close();
  }
});

test('a rate-limited turn is not sent', async () => {
  const fake = await startFakeLangfuse();
  const langfuse = makeLangfuse(fake);
  const model = createFakeModel([
    say('First reply.'),
    () => { throw Object.assign(new Error('slow down'), { code: 'rate_limit' }); },
  ]);
  try {
    const liveDir = mkdtempSync(join(tmpdir(), 'vault-langfuse-rate-'));
    const game = createGame({
      room: 1,
      index,
      liveDir,
      budget: createBudget({ dir: liveDir, daily: 20, perMinute: 20 }),
      model,
      langfuse,
    });
    await sendMessage(game, 'Hello');
    await waitFor(() => fake.requests.some((item) => item.url === '/api/public/otel/v1/traces'));
    const before = fake.requests.filter((item) => item.url === '/api/public/otel/v1/traces').length;
    await assert.rejects(sendMessage(game, 'Still there?'));
    await new Promise((resolve) => setTimeout(resolve, 250));
    const after = fake.requests.filter((item) => item.url === '/api/public/otel/v1/traces').length;
    assert.equal(after, before);
    await submitGuess(game, 'wrong-guess');
  } finally {
    await langfuse.close();
    await fake.close();
  }
});
