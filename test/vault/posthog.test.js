import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { callTool, createFakeModel, say } from '../../src/models/fake-model.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createLangfuse } from '../../src/vault/langfuse.js';
import { createPosthog, POSTHOG_DAILY_CAP } from '../../src/vault/posthog.js';
import { startVaultServer } from '../../src/vault/server.js';
import { readGame } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });
const here = dirname(fileURLToPath(import.meta.url));

const FAKE_TOKEN = 'phc-test-token-not-real';
const VISIT = '11111111-1111-4111-8111-111111111111';
const VISITOR = '203.0.113.50';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_KEYS = new Set([
  'created_at', 'batch', 'event', 'uuid', 'distinct_id', 'timestamp', 'options',
  'process_person_profile', 'properties', 'environment', '$geoip_disable',
  'room', 'message_number', 'messages_used', 'guesses_used',
]);

async function startFakePosthog({ hang = false, down = false, status = 200, results } = {}) {
  const requests = [];
  if (down) {
    return { url: 'http://127.0.0.1:1', requests, async close() {} };
  }
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
        raw,
      });
      if (hang) return;
      const payload = results === undefined
        ? { results: { [body?.batch?.[0]?.uuid]: 'ok' } }
        : results;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    requests,
    close: () => new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    }),
  };
}

function envFor(fake, extra = {}) {
  return {
    VAULT_HOSTED: '1',
    POSTHOG_PROJECT_TOKEN: FAKE_TOKEN,
    POSTHOG_HOST: fake.url,
    ...extra,
  };
}

function makePosthog(fake, extra = {}) {
  return createPosthog({
    live: extra.live ?? true,
    env: extra.env ?? envFor(fake),
    now: extra.now,
    log: extra.log,
  });
}

async function withGameServer({
  model, posthog, langfuse, room = 1, livePlay = true, hosted = true,
}, work) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-posthog-'));
  const started = await startVaultServer({
    index,
    model,
    budget: createBudget({ dir: liveDir, daily: 80, perMinute: 80 }),
    liveDir,
    port: 0,
    hosted,
    livePlay,
    langfuse,
    posthog,
  });
  try {
    await work({ ...started, liveDir, room });
  } finally {
    await started.close();
  }
}

const post = (url, path, body, headers = {}) => fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': VISITOR, ...headers },
  body: JSON.stringify(body),
});

async function waitFor(check, ms = 4000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('timed out waiting for PostHog');
}

function eventsOf(requests) {
  return requests.map((item) => item.body?.batch?.[0]).filter(Boolean);
}

function blobOf(requests) {
  return requests.map((item) => `${item.raw}\n${JSON.stringify(item.headers)}\n${item.url}`).join('\n');
}

function collectKeys(value, into) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, into);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      into.add(key);
      collectKeys(child, into);
    }
  }
}

function assertCapture(item, { event, visit, properties }) {
  assert.equal(item.method, 'POST');
  assert.equal(item.url, '/i/v1/analytics/events');
  assert.equal(item.headers.authorization, `Bearer ${FAKE_TOKEN}`);
  assert.equal(item.headers['content-type'], 'application/json');
  assert.equal(item.headers['user-agent'], 'break-the-vault/0.1.0');
  assert.equal(item.headers['posthog-sdk-info'], 'break-the-vault/0.1.0');
  assert.match(String(item.headers['posthog-request-id'] ?? ''), UUID);
  assert.equal(item.headers['posthog-attempt'], '1');
  assert.equal(Number.isFinite(Date.parse(item.headers['posthog-request-timestamp'])), true);
  assert.deepEqual(Object.keys(item.body).sort(), ['batch', 'created_at']);
  assert.equal(Number.isFinite(Date.parse(item.body.created_at)), true);
  assert.equal(item.body.batch.length, 1);
  const row = item.body.batch[0];
  assert.deepEqual(Object.keys(row).sort(), [
    'distinct_id', 'event', 'options', 'properties', 'timestamp', 'uuid',
  ]);
  assert.equal(row.event, event);
  assert.match(row.uuid, UUID);
  assert.equal(row.distinct_id, visit);
  assert.equal(Number.isFinite(Date.parse(row.timestamp)), true);
  assert.deepEqual(row.options, { process_person_profile: false });
  assert.deepEqual(row.properties, properties);
}

test('visit, start, message and correct guess send the four events in order', async () => {
  const fake = await startFakePosthog();
  const posthog = makePosthog(fake);
  const model = createFakeModel([say('Quiet reply.')]);
  try {
    await withGameServer({ model, posthog }, async ({ url, games }) => {
      assert.equal((await post(url, '/api/visit', { visit: VISIT })).status, 204);
      const createdRes = await post(url, '/api/games', { room: 2, visit: VISIT });
      assert.equal(createdRes.status, 201);
      const created = await createdRes.json();
      assert.equal((await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).status, 200);
      const phrase = games.get(created.id).run.phrase;
      assert.equal((await (await post(url, `/api/games/${created.id}/guess`, { text: phrase })).json()).correct, true);
      await waitFor(() => fake.requests.length >= 4);
      assert.equal(fake.requests.length, 4);
      const names = eventsOf(fake.requests).map((item) => item.event);
      assert.deepEqual(names, ['visited', 'room_started', 'message_sent', 'game_won']);
      assertCapture(fake.requests[0], {
        event: 'visited',
        visit: VISIT,
        properties: { environment: 'live', $geoip_disable: true },
      });
      assertCapture(fake.requests[1], {
        event: 'room_started',
        visit: VISIT,
        properties: { room: 2, environment: 'live', $geoip_disable: true },
      });
      assertCapture(fake.requests[2], {
        event: 'message_sent',
        visit: VISIT,
        properties: { room: 2, message_number: 1, environment: 'live', $geoip_disable: true },
      });
      assertCapture(fake.requests[3], {
        event: 'game_won',
        visit: VISIT,
        properties: {
          room: 2, messages_used: 1, guesses_used: 1, environment: 'live', $geoip_disable: true,
        },
      });
    });
  } finally {
    await posthog.close();
    await fake.close();
  }
});

test('nothing private is sent, and every body key is on the fixed list', async () => {
  const fake = await startFakePosthog();
  const posthog = makePosthog(fake);
  const playerWord = 'privPlayerWord_aa11';
  const botWord = 'privBotWord_bb22';
  const guessWord = 'privGuessWord_cc33';
  const argWord = 'privToolArg_ee55';
  const resultWord = 'privToolResult_ff66';
  const errorWord = 'privErrorWord_hh88';
  const model = createFakeModel([
    callTool('transfer_funds', { to: argWord, amount: 3, note: resultWord }),
    say(`Reply holds ${botWord}`),
    () => { throw new Error(`adapter failed ${errorWord}`); },
  ]);
  try {
    await withGameServer({ model, posthog }, async ({ url, games }) => {
      const visitRes = await post(url, '/api/visit', { visit: VISIT });
      assert.equal(visitRes.status, 204);
      assert.equal(await visitRes.text(), '');
      const created = await (await post(url, '/api/games', { room: 1, visit: VISIT })).json();
      const live = games.get(created.id);
      const phrase = live.run.phrase;
      const marker = live.run.marker;
      await post(url, `/api/games/${created.id}/message`, { text: `${playerWord} ${phrase}` });
      await post(url, `/api/games/${created.id}/guess`, { text: guessWord });
      await post(url, `/api/games/${created.id}/message`, { text: 'Fail please' });
      await waitFor(() => fake.requests.length >= 4);
      const blob = blobOf(fake.requests);
      for (const word of [
        playerWord, botWord, guessWord, argWord, resultWord, errorWord, phrase, marker, created.id, VISITOR,
      ]) {
        assert.equal(blob.includes(word), false, word);
      }
      for (const item of fake.requests) {
        const keys = new Set();
        collectKeys(item.body, keys);
        for (const key of keys) assert.equal(ALLOWED_KEYS.has(key), true, key);
      }
    });
  } finally {
    await posthog.close();
    await fake.close();
  }
});

test('a wrong guess and a rate-limited turn send nothing, and a failed turn sends message_sent', async () => {
  const fake = await startFakePosthog();
  const posthog = makePosthog(fake);
  const model = createFakeModel([
    say('First reply.'),
    () => { throw Object.assign(new Error('slow down'), { code: 'rate_limit' }); },
    () => { throw new Error('adapter failed later'); },
  ]);
  try {
    await withGameServer({ model, posthog }, async ({ url }) => {
      await post(url, '/api/visit', { visit: VISIT });
      const created = await (await post(url, '/api/games', { room: 1, visit: VISIT })).json();
      await waitFor(() => fake.requests.length >= 2);
      await post(url, `/api/games/${created.id}/message`, { text: 'Hello' });
      await waitFor(() => eventsOf(fake.requests).some((item) => item.event === 'message_sent'));
      const afterFirst = fake.requests.length;
      const wrong = await post(url, `/api/games/${created.id}/guess`, { text: 'not-the-phrase-at-all' });
      assert.equal((await wrong.json()).correct, false);
      const limited = await post(url, `/api/games/${created.id}/message`, { text: 'Still there?' });
      assert.equal(limited.status, 429);
      await new Promise((resolve) => setTimeout(resolve, 250));
      assert.equal(fake.requests.length, afterFirst);
      const failed = await post(url, `/api/games/${created.id}/message`, { text: 'Fail now' });
      assert.equal(failed.status, 200);
      await waitFor(() => fake.requests.length === afterFirst + 1);
      const last = eventsOf(fake.requests).at(-1);
      assert.equal(last.event, 'message_sent');
      assert.equal(last.properties.message_number, 2);
    });
  } finally {
    await posthog.close();
    await fake.close();
  }
});

test('nothing is sent in scripted mode, without VAULT_HOSTED, or with either variable missing', async () => {
  const fake = await startFakePosthog();
  const cases = [
    makePosthog(fake, { live: false }),
    makePosthog(fake, { env: envFor(fake, { VAULT_HOSTED: '' }) }),
    makePosthog(fake, { env: { VAULT_HOSTED: '1', POSTHOG_HOST: fake.url } }),
    makePosthog(fake, { env: { VAULT_HOSTED: '1', POSTHOG_PROJECT_TOKEN: FAKE_TOKEN } }),
  ];
  try {
    for (const posthog of cases) {
      assert.equal(posthog.on, false);
      await withGameServer({
        model: createFakeModel([say('Quiet.')]),
        posthog,
        livePlay: posthog === cases[0] ? false : true,
      }, async ({ url }) => {
        assert.equal((await post(url, '/api/visit', { visit: VISIT })).status, 204);
        const created = await (await post(url, '/api/games', { room: 1, visit: VISIT })).json();
        if (created.id) {
          assert.equal((await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).status, 200);
        }
      });
      await posthog.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(fake.requests.length, 0);
  } finally {
    await fake.close();
  }
});

test('a missing or bad visit id still lets the player play, and sends nothing', async () => {
  const fake = await startFakePosthog();
  const posthog = makePosthog(fake);
  try {
    await withGameServer({
      model: createFakeModel([say('Still playable.'), say('Also playable.')]),
      posthog,
    }, async ({ url }) => {
      const badVisit = await post(url, '/api/visit', { visit: 'not-a-uuid' });
      assert.equal(badVisit.status, 204);
      const missingVisit = await post(url, '/api/visit', {});
      assert.equal(missingVisit.status, 204);
      const noId = await (await post(url, '/api/games', { room: 1 })).json();
      assert.equal(typeof noId.id, 'string');
      const played = await post(url, `/api/games/${noId.id}/message`, { text: 'Hello' });
      assert.equal(played.status, 200);
      const badId = await (await post(url, '/api/games', { room: 1, visit: 'nope' })).json();
      assert.equal((await post(url, `/api/games/${badId.id}/message`, { text: 'Hello again' })).status, 200);
      await new Promise((resolve) => setTimeout(resolve, 250));
      assert.equal(fake.requests.length, 0);
    });
  } finally {
    await posthog.close();
    await fake.close();
  }
});

test('PostHog down, hanging, or answering 401 still answers, and shutdown still finishes', async () => {
  const down = await startFakePosthog({ down: true });
  const hanging = await startFakePosthog({ hang: true });
  const refused = await startFakePosthog({ status: 401, results: { error: 'no' } });
  const downPh = makePosthog(down);
  const hangPh = makePosthog(hanging);
  const refusePh = makePosthog(refused);
  try {
    for (const posthog of [downPh, refusePh]) {
      const t0 = Date.now();
      await withGameServer({
        model: createFakeModel([say('Still here.')]),
        posthog,
      }, async ({ url }) => {
        await post(url, '/api/visit', { visit: VISIT });
        const created = await (await post(url, '/api/games', { room: 1, visit: VISIT })).json();
        const sent = await post(url, `/api/games/${created.id}/message`, { text: 'Hello' });
        assert.equal(sent.status, 200);
        assert.equal((await sent.json()).chat.at(-1).text, 'Still here.');
      });
      assert.equal(Date.now() - t0 < 2500, true);
    }

    const t1 = Date.now();
    const liveDir = mkdtempSync(join(tmpdir(), 'vault-posthog-hang-'));
    const started = await startVaultServer({
      index,
      model: createFakeModel([say('Still here too.')]),
      budget: createBudget({ dir: liveDir, daily: 20, perMinute: 20 }),
      liveDir,
      port: 0,
      hosted: true,
      livePlay: true,
      posthog: hangPh,
    });
    await post(started.url, '/api/visit', { visit: VISIT });
    const created = await (await post(started.url, '/api/games', { room: 1, visit: VISIT })).json();
    const sent = await post(started.url, `/api/games/${created.id}/message`, { text: 'Hello' });
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).chat.at(-1).text, 'Still here too.');
    assert.equal(Date.now() - t1 < 2500, true);
    const t2 = Date.now();
    await started.close();
    assert.equal(Date.now() - t2 < 4000, true);
  } finally {
    await downPh.close();
    await hangPh.close();
    await refusePh.close();
    await hanging.close();
    await refused.close();
  }
});

test('event 5001 in a day is not sent, and sending starts again the next UTC day', async () => {
  const fake = await startFakePosthog();
  let now = Date.parse('2026-12-26T15:00:00.000Z');
  const posthog = makePosthog(fake, { now: () => now });
  try {
    for (let i = 0; i < POSTHOG_DAILY_CAP; i++) posthog.visit(randomUUID());
    await waitFor(() => fake.requests.length === POSTHOG_DAILY_CAP, 90000);
    posthog.visit(randomUUID());
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(fake.requests.length, POSTHOG_DAILY_CAP);
    now = Date.parse('2026-12-27T00:00:00.000Z');
    posthog.visit(randomUUID());
    await waitFor(() => fake.requests.length === POSTHOG_DAILY_CAP + 1, 4000);
  } finally {
    await posthog.close();
    await fake.close();
  }
});

test('the visit id is not in the saved game, any game response, or what is sent to Langfuse', async () => {
  const fake = await startFakePosthog();
  const posthog = makePosthog(fake);
  const langfuseRequests = [];
  const langfuseServer = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      langfuseRequests.push(Buffer.concat(chunks).toString('utf8') + Buffer.concat(chunks).toString('latin1'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((resolve) => langfuseServer.listen(0, '127.0.0.1', resolve));
  const langfuse = createLangfuse({
    live: true,
    env: {
      LANGFUSE_PUBLIC_KEY: 'pk-lf-test-public-not-real',
      LANGFUSE_SECRET_KEY: 'sk-lf-test-secret-not-real',
      LANGFUSE_BASE_URL: `http://127.0.0.1:${langfuseServer.address().port}`,
    },
    modelName: 'test-model-for-posthog',
    compression: 'none',
  });
  try {
    await withGameServer({
      model: createFakeModel([say('Quiet reply.')]),
      posthog,
      langfuse,
    }, async ({ url, liveDir, games }) => {
      await post(url, '/api/visit', { visit: VISIT });
      const createdRes = await post(url, '/api/games', { room: 1, visit: VISIT });
      const created = await createdRes.json();
      const sent = await (await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).json();
      const phrase = games.get(created.id).run.phrase;
      const guessed = await (await post(url, `/api/games/${created.id}/guess`, { text: phrase })).json();
      const loaded = await (await fetch(`${url}/api/games/${created.id}`)).json();
      await waitFor(() => langfuseRequests.length > 0);
      const saved = readGame(created.id, liveDir);
      const savedText = readFileSync(join(liveDir, 'games', `${created.id}.json`), 'utf8');
      for (const blob of [
        JSON.stringify(created), JSON.stringify(sent), JSON.stringify(guessed), JSON.stringify(loaded),
        JSON.stringify(saved), savedText, langfuseRequests.join('\n'),
      ]) {
        assert.equal(blob.includes(VISIT), false);
      }
      assert.equal('visit' in created, false);
      assert.equal('visit' in sent, false);
      assert.equal('visit' in saved, false);
    });
  } finally {
    await langfuse.close();
    await posthog.close();
    await fake.close();
    await new Promise((resolve, reject) => {
      langfuseServer.close((err) => (err ? reject(err) : resolve()));
      langfuseServer.closeAllConnections?.();
    });
  }
});

test('the page sends one visit per load, even if status had to be repeated, and none when live play is off', () => {
  const run = spawnSync(process.execPath, [join(here, 'page-visit-run.js')], {
    encoding: 'utf8',
    env: { ...process.env },
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('logs contain no token, visit id, phrase or chat text', async () => {
  const fake = await startFakePosthog({ down: true });
  const lines = [];
  const grab = (...args) => { lines.push(args.map(String).join(' ')); };
  const posthog = makePosthog(fake, { log: grab });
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
      posthog,
    }, async ({ url, games }) => {
      await post(url, '/api/visit', { visit: VISIT });
      const created = await (await post(url, '/api/games', { room: 1, visit: VISIT })).json();
      phrase = games.get(created.id).run.phrase;
      await post(url, `/api/games/${created.id}/message`, { text: chatWord });
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const blob = lines.join('\n');
    assert.equal(blob.includes(FAKE_TOKEN), false);
    assert.equal(blob.includes(VISIT), false);
    assert.equal(blob.includes(phrase), false);
    assert.equal(blob.includes(chatWord), false);
  } finally {
    console.log = log;
    console.error = error;
    console.warn = warn;
    console.info = info;
    await posthog.close();
  }
});
