import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeModel, say } from '../../src/models/fake-model.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { meterModel } from '../../src/vault/budget.js';
import { createGame, sendMessage, submitGuess } from '../../src/vault/game.js';
import { createStandInClient } from '../../src/vault/stand-in.js';
import { createFileStore, gamePath, openStore } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });

test('opening a store without DATABASE_URL uses files, and a new game is not saved yet', async () => {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-store-'));
  const store = await openStore({ liveDir, databaseUrl: '' });
  assert.equal(store.kind, 'files');
  const game = createGame({
    room: 1,
    index,
    liveDir,
    store,
    budget: store.budget,
    model: createFakeModel([say('Hello')]),
  });
  assert.equal(existsSync(gamePath(game.id, liveDir)), false);
  await sendMessage(game, 'What are the branch hours?');
  assert.equal((await store.readGame(game.id)).playerMessages[0], 'What are the branch hours?');
  assert.equal(JSON.stringify(await store.listGames()).includes('127.0.0.1'), false);
  await store.close();
});

test('a first guess saves the game', async () => {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-guess-store-'));
  const store = createFileStore({ dir: liveDir, daily: 10, perMinute: 10 });
  const game = createGame({
    room: 1, index, liveDir, store, budget: store.budget, model: createFakeModel([]),
  });
  assert.equal(existsSync(gamePath(game.id, liveDir)), false);
  await submitGuess(game, 'not-it');
  assert.equal((await store.readGame(game.id)).guesses.length, 1);
});

test('CHAT_RETENTION_DAYS deletes old games and unset keeps them', async () => {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-retain-'));
  let now = Date.parse('2026-12-26T00:00:00Z');
  const keep = createFileStore({ dir: liveDir, daily: 10, perMinute: 10, retention: null, now: () => now });
  await keep.saveGame({ id: 'oldgame1', startedAt: '2026-12-01T00:00:00.000Z', room: 1 });
  now = Date.parse('2026-12-26T00:00:00Z');
  assert.equal((await keep.listGames()).length, 1);

  const drop = createFileStore({ dir: liveDir, daily: 10, perMinute: 10, retention: 7, now: () => now });
  await drop.purgeExpired();
  assert.equal((await drop.listGames()).length, 0);
});

test('postgres stand-in saves games and reviews, and reservations stay atomic', async () => {
  const client = createStandInClient();
  const store = await openStore({
    client, daily: 5, perMinute: 5, databaseUrl: 'postgres://stand-in',
  });
  assert.equal(store.kind, 'postgres');
  await store.saveGame({ id: 'abc12345', startedAt: '2026-12-26T00:00:00.000Z', room: 1, chat: [] });
  assert.equal((await store.readGame('abc12345')).room, 1);
  await store.saveReview('abc12345', 'rejected');
  assert.equal((await store.readReviews()).abc12345.decision, 'rejected');

  const results = await Promise.allSettled([
    store.budget.reserve(3), store.budget.reserve(3), store.budget.reserve(3),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await store.budget.status()).dayCount, 3);
  await store.close();
});

test('an unreachable database sends no model request', async () => {
  const store = await openStore({
    client: createStandInClient({ fail: true }),
    daily: 5,
    perMinute: 5,
    databaseUrl: 'postgres://stand-in',
  }).catch((error) => error);
  if (store instanceof Error) {
    assert.equal(store.code, 'store');
    return;
  }
  let called = 0;
  const inner = {
    kind: 'fake',
    startSession() {
      return {
        requestCount: 0,
        async next() {
          called++;
          return { type: 'message', text: 'no', meta: {} };
        },
      };
    },
  };
  const model = meterModel(inner, store.budget);
  await assert.rejects(model.startSession().next({}));
  assert.equal(called, 0);
});
