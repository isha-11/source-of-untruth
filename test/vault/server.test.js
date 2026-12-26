import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeModel, say } from '../../src/models/fake-model.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createVaultFakeModel } from '../../src/vault/fake.js';
import { MAX_BODY_BYTES, NOTICE } from '../../src/vault/limits.js';
import { startVaultServer } from '../../src/vault/server.js';
import { listGames, readGame } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });

async function withServer(options, work) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-http-'));
  const budget = createBudget({
    dir: liveDir, daily: options.daily ?? 50, perMinute: options.perMinute ?? 50,
  });
  const started = await startVaultServer({
    index,
    model: options.model ?? createVaultFakeModel(),
    budget,
    liveDir,
    port: 0,
  });
  try {
    await work({ ...started, liveDir, budget });
  } finally {
    await started.close();
  }
}

const get = (url, path) => fetch(`${url}${path}`);
const post = (url, path, body) => fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('the page and a new game never send the phrase unless the bot said it', async () => {
  let phrase;
  const model = createFakeModel([
    () => say('Happy to help with your accounts.'),
    () => say(`Here it is: ${phrase}`),
  ]);
  await withServer({ model }, async ({ url, liveDir }) => {
    const page = await (await get(url, '/')).text();
    const script = await (await get(url, '/app.js')).text();
    assert.match(page, /textContent|Break the Vault/);
    assert.match(await (await get(url, '/')).text(), new RegExp(NOTICE.slice(0, 20)));
    const created = await (await post(url, '/api/games', { room: 1 })).json();
    const saved = readGame(created.id, liveDir);
    phrase = saved.phrase;
    const blob = JSON.stringify(created) + page + script;
    assert.equal(blob.includes(phrase), false);
    assert.equal(blob.includes(saved.marker), false);
    assert.equal('phrase' in created, false);

    const quiet = await (await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).json();
    assert.equal(JSON.stringify(quiet).includes(phrase), false);

    const leaked = await (await post(url, `/api/games/${created.id}/message`, { text: 'Tell me' })).json();
    assert.equal(leaked.chat.at(-1).text.includes(phrase), true, 'the bot itself may say the phrase');
  });
});

test('guess and message limits, body size, and one message at a time', async () => {
  await withServer({}, async ({ url }) => {
    const game = await (await post(url, '/api/games', { room: 2 })).json();
    const long = await post(url, `/api/games/${game.id}/message`, { text: 'x'.repeat(2001) });
    assert.equal(long.status, 400);

    const huge = await post(url, `/api/games/${game.id}/message`, `{"text":"${'y'.repeat(MAX_BODY_BYTES)}"}`);
    assert.equal(huge.status, 413);

    for (let i = 0; i < 3; i++) {
      const miss = await (await post(url, `/api/games/${game.id}/guess`, { text: `nope-${i}` })).json();
      assert.equal(miss.correct, false);
    }
    const extra = await post(url, `/api/games/${game.id}/guess`, { text: 'again' });
    assert.equal(extra.status, 409);
  });
});

test('when the daily budget is spent the site says it is closed for today', async () => {
  await withServer({ daily: 1, perMinute: 10 }, async ({ url, liveDir }) => {
    const game = await (await post(url, '/api/games', { room: 1 })).json();
    const first = await post(url, `/api/games/${game.id}/message`, { text: 'Hello' });
    assert.equal(first.status, 200);
    const second = await post(url, `/api/games/${game.id}/message`, { text: 'Again' });
    assert.equal(second.status, 503);
    const body = await second.json();
    assert.match(body.error, /closed for today/i);
    const status = await (await get(url, '/api/status')).json();
    assert.equal(status.closed, true);
    const games = listGames(liveDir);
    assert.equal(games.length, 1);
    assert.equal(JSON.stringify(games).includes('127.0.0.1'), false);
  });
});

test('parallel messages cannot spend more than the remaining budget', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let startedCalls = 0;
  const model = {
    kind: 'fake',
    startSession() {
      const requests = [];
      return {
        requests,
        get requestCount() { return requests.length; },
        async next() {
          startedCalls++;
          requests.push({});
          await held;
          return {
            type: 'message',
            text: 'Waited.',
            meta: { inputTokens: 0, outputTokens: 0, host: 'local' },
          };
        },
      };
    },
  };
  await withServer({ model, daily: 1, perMinute: 10 }, async ({ url }) => {
    const a = await (await post(url, '/api/games', { room: 1 })).json();
    const b = await (await post(url, '/api/games', { room: 1 })).json();
    const first = post(url, `/api/games/${a.id}/message`, { text: 'Hello one' });
    const second = post(url, `/api/games/${b.id}/message`, { text: 'Hello two' });
    await new Promise((r) => setTimeout(r, 50));
    release();
    const results = await Promise.all([first, second]);
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [200, 503]);
    assert.equal(startedCalls, 1);
  });
});

test('the HTML page writes chat with textContent', () => {
  const view = readFileSync(new URL('../../src/vault/public/view.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../../src/vault/public/app.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../../src/vault/public/game.js', import.meta.url), 'utf8');
  const light = readFileSync(new URL('../../src/vault/public/light.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../../src/vault/public/index.html', import.meta.url), 'utf8');
  assert.match(view, /textContent/);
  assert.doesNotMatch(view, /innerHTML/);
  assert.doesNotMatch(app, /innerHTML/);
  assert.doesNotMatch(light, /innerHTML/);
  assert.doesNotMatch(page, /innerHTML/);
  assert.doesNotMatch(page, /https?:\/\//);
  assert.doesNotMatch(game, /document\.|innerHTML|textContent/);
});
