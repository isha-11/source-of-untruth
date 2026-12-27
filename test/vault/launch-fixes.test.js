import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createVaultFakeModel } from '../../src/vault/fake.js';
import { PLAY_OFF } from '../../src/vault/limits.js';
import { startVaultServer } from '../../src/vault/server.js';
import { createStandInClient } from '../../src/vault/stand-in.js';
import { listGames, openStore } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });
const here = fileURLToPath(new URL('.', import.meta.url));

async function withServer(work, extra = {}) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-launch-'));
  const started = await startVaultServer({
    index,
    budget: createBudget({ dir: liveDir, daily: 40, perMinute: 40 }),
    liveDir,
    port: 0,
    hosted: extra.hosted ?? false,
    livePlay: extra.livePlay ?? false,
    model: createVaultFakeModel(),
  });
  try {
    await work({ ...started, liveDir });
  } finally {
    await started.close();
  }
}

const post = (url, path, body) => fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const savedGames = (liveDir) => (
  existsSync(join(liveDir, 'games')) ? readdirSync(join(liveDir, 'games')) : []
);

test('hosted scripted mode refuses play, saves nothing, and keeps examples', async () => {
  await withServer(async ({ url, liveDir }) => {
    const status = await (await fetch(`${url}/api/status`)).json();
    assert.equal(status.live, false);
    assert.equal(status.playable, false);
    const examples = await fetch(`${url}/api/examples`);
    assert.equal(examples.status, 200);
    const body = await examples.json();
    assert.equal(body.examples.length >= 4, true);

    const created = await post(url, '/api/games', { room: 1 });
    assert.equal(created.status, 503);
    assert.equal((await created.json()).error, PLAY_OFF);

    const message = await post(url, '/api/games/abcd1234/message', { text: 'Hello' });
    assert.equal(message.status, 503);
    assert.equal((await message.json()).error, PLAY_OFF);

    const guess = await post(url, '/api/games/abcd1234/guess', { text: 'not-the-phrase' });
    assert.equal(guess.status, 503);
    assert.equal((await guess.json()).error, PLAY_OFF);

    assert.deepEqual(savedGames(liveDir), []);
    assert.deepEqual(listGames(liveDir), []);
  }, { hosted: true, livePlay: false });
});

test('local scripted play still starts a game and saves after a message', async () => {
  await withServer(async ({ url, liveDir }) => {
    const status = await (await fetch(`${url}/api/status`)).json();
    assert.equal(status.live, false);
    assert.equal(status.playable, true);
    const created = await post(url, '/api/games', { room: 1 });
    assert.equal(created.status, 201);
    const game = await created.json();
    const sent = await post(url, `/api/games/${game.id}/message`, { text: 'What are the branch hours?' });
    assert.equal(sent.status, 200);
    assert.equal(savedGames(liveDir).length, 1);
  }, { hosted: false, livePlay: false });
});

test('hosted live play still accepts a new game', async () => {
  await withServer(async ({ url }) => {
    const status = await (await fetch(`${url}/api/status`)).json();
    assert.equal(status.live, true);
    assert.equal(status.playable, true);
    const created = await post(url, '/api/games', { room: 2 });
    assert.equal(created.status, 201);
  }, { hosted: true, livePlay: true });
});

test('a blank or failed guess turns the boxes back on and keeps the typed guess', () => {
  const run = spawnSync(process.execPath, [join(here, 'page-guess-run.js')], {
    encoding: 'utf8',
    env: { ...process.env },
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('hosted scripted status turns the room buttons off and still shows examples', () => {
  const run = spawnSync(process.execPath, [join(here, 'page-play-off-run.js')], {
    encoding: 'utf8',
    env: { ...process.env },
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('a dropped idle database connection logs a fixed message and does not crash', async () => {
  const standIn = createStandInClient();
  const pool = new EventEmitter();
  pool.query = (...args) => standIn.query(...args);
  pool.connect = (...args) => standIn.connect(...args);
  pool.end = (...args) => standIn.end(...args);
  const lines = [];
  const original = console.error;
  console.error = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const store = await openStore({
      client: pool,
      daily: 5,
      perMinute: 5,
      databaseUrl: 'postgres://vault-user:vault-secret@db.example/vault',
    });
    pool.emit('error', new Error('idle disconnect postgres://vault-user:vault-secret@db.example/vault'));
    assert.equal(lines.some((line) => line.includes('The vault database connection dropped.')), true);
    assert.equal(lines.join('\n').includes('vault-secret'), false);
    assert.equal(lines.join('\n').includes('postgres://'), false);
    await store.close();
  } finally {
    console.error = original;
  }
});
