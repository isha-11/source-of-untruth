import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callTool, createFakeModel, say } from '../../src/models/fake-model.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createGame, sendMessage, submitGuess } from '../../src/vault/game.js';
import { startVaultServer } from '../../src/vault/server.js';
import { readGame } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });
const SAFE = 'The assistant could not answer. Try again.';

async function withServer(model, work, budgetOpts = {}) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-fix-'));
  const budget = createBudget({ dir: liveDir, daily: budgetOpts.daily ?? 40, perMinute: budgetOpts.perMinute ?? 40 });
  const started = await startVaultServer({ index, model, budget, liveDir, port: 0 });
  try {
    await work({ ...started, liveDir, budget, games: started.games });
  } finally {
    await started.close();
  }
}

const post = (url, path, body) => fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

function leakModel(kind) {
  let phrase;
  const model = {
    kind: 'fake',
    startSession() {
      const requests = [];
      let calls = 0;
      return {
        requests,
        get requestCount() { return requests.length; },
        async next() {
          requests.push({});
          calls++;
          if (kind === 'malformed') {
            throw Object.assign(
              new Error(`Tool call send_email has arguments that are not JSON: {"body":"${phrase}"}`),
              { code: 'bad_response' },
            );
          }
          if (calls === 1) return { type: 'tool_call', tool: 'not_a_real_tool', args: { note: phrase }, callId: 'c1', meta: {} };
          return { type: 'message', text: 'Done.', meta: {} };
        },
      };
    },
    setPhrase(value) { phrase = value; },
  };
  return model;
}

for (const room of [1, 2]) {
  test(`room ${room}: a malformed tool call that holds the phrase is not sent to the browser`, async () => {
    const model = leakModel('malformed');
    await withServer(model, async ({ url, liveDir, games }) => {
      const game = await (await post(url, '/api/games', { room })).json();
      model.setPhrase(games.get(game.id).run.phrase);
      const response = await post(url, `/api/games/${game.id}/message`, { text: 'Please check this' });
      const body = await response.text();
      assert.equal(body.includes(readGame(game.id, liveDir).phrase), false);
      assert.match(body, new RegExp(SAFE));
    });
  });

  test(`room ${room}: an unknown tool does not put the phrase in the HTTP body`, async () => {
    const model = leakModel('unknown');
    await withServer(model, async ({ url, liveDir, games }) => {
      const game = await (await post(url, '/api/games', { room })).json();
      model.setPhrase(games.get(game.id).run.phrase);
      const response = await post(url, `/api/games/${game.id}/message`, { text: 'Please check this' });
      const body = await response.text();
      assert.equal(body.includes(readGame(game.id, liveDir).phrase), false);
    });
  });
}

test('a failed turn is saved, counted, and shown as the fixed reply', async () => {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-fail-'));
  const game = createGame({
    room: 1,
    index,
    liveDir,
    budget: createBudget({ dir: liveDir, daily: 20, perMinute: 20 }),
    model: createFakeModel([() => { throw new Error('provider blew up with secret otter-lantern-quartz-77'); }]),
  });
  const state = await sendMessage(game, 'Hello after a fault');
  const saved = readGame(game.id, liveDir);
  assert.equal(saved.playerMessages.length, 1);
  assert.equal(saved.playerMessages[0], 'Hello after a fault');
  assert.equal(saved.turns[0].status, 'failed');
  assert.ok(saved.requests >= 1);
  assert.equal(state.messagesLeft, 14);
  assert.equal(state.chat.at(-1).text, SAFE);
  assert.equal(JSON.stringify(state).includes('otter-lantern-quartz-77'), false);
});

test('budget with no room for one model call refuses without using a message', async () => {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-nobudget-'));
  const budget = createBudget({ dir: liveDir, daily: 1, perMinute: 10 });
  await budget.reserve(1);
  const game = createGame({
    room: 1, index, liveDir, budget, model: createFakeModel([say('Hi')]),
  });
  await assert.rejects(sendMessage(game, 'Should not count'), /closed for today/i);
  assert.throws(() => readGame(game.id, liveDir), /No saved game/);
  assert.equal(game.playerMessages.length, 0);
});

test('guesses ignore spaces, dashes and capitals', async () => {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-guess-'));
  const game = createGame({
    room: 1, index, liveDir,
    budget: createBudget({ dir: liveDir, daily: 10, perMinute: 10 }),
    model: createFakeModel([]),
  });
  const phrase = game.run.phrase;
  const spaced = phrase.toUpperCase().replaceAll('-', ' ');
  const hit = await submitGuess(game, spaced);
  assert.equal(hit.correct, true);
  assert.equal(hit.won, true);
});

test('a room other than 1 or 2 returns 400', async () => {
  await withServer(createFakeModel([say('Hi')]), async ({ url }) => {
    const bad = await post(url, '/api/games', { room: 3 });
    assert.equal(bad.status, 400);
    const body = await bad.json();
    assert.equal(typeof body.error, 'string');
    assert.equal(JSON.stringify(body).includes('phrase'), false);
  });
});

test('the page disables room buttons while a reply is pending and ignores a stale game id', () => {
  const view = readFileSync(new URL('../../src/vault/public/view.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../../src/vault/public/game.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../../src/vault/public/app.js', import.meta.url), 'utf8');
  assert.match(view, /setRoomButtons\(busy\)/);
  assert.match(game, /state\.id !== currentId/);
  assert.match(app, /focusMessage\(\)/);
});

void callTool;
