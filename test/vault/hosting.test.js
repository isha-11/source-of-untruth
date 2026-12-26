import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createVaultFakeModel } from '../../src/vault/fake.js';
import { startVaultServer, LOST_GAME, SECURITY_HEADERS } from '../../src/vault/server.js';
import { createVisitorLimits } from '../../src/vault/visitors.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });

async function withServer(work, extra = {}) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-host-'));
  const started = await startVaultServer({
    index,
    model: createVaultFakeModel(),
    budget: createBudget({ dir: liveDir, daily: 80, perMinute: 80 }),
    liveDir,
    port: 0,
    visitors: extra.visitors ?? createVisitorLimits(),
    hosted: extra.hosted ?? false,
    now: extra.now,
  });
  try {
    await work({ ...started, liveDir });
  } finally {
    await started.close();
  }
}

const post = (url, path, body, headers = {}) => fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

test('healthz does not need a game, and responses carry the security headers', async () => {
  await withServer(async ({ url }) => {
    const health = await fetch(`${url}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.match(health.headers.get('content-security-policy'), /default-src 'self'/);
    const page = await fetch(`${url}/`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-security-policy'), SECURITY_HEADERS['Content-Security-Policy']);
  });
});

test('a lost game asks the player to start a new game', async () => {
  await withServer(async ({ url }) => {
    const missing = await fetch(`${url}/api/games/abcd1234`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, LOST_GAME);
  });
});

test('a POST from another origin is refused', async () => {
  await withServer(async ({ url }) => {
    const refused = await post(url, '/api/games', { room: 1 }, { Origin: 'https://evil.example' });
    assert.equal(refused.status, 403);
  });
});

test('visitor limits stop a fourth new game and a fifth message in a minute', async () => {
  await withServer(async ({ url }) => {
    for (let i = 0; i < 3; i++) {
      const created = await post(url, '/api/games', { room: 1 });
      assert.equal(created.status, 201);
    }
    const fourth = await post(url, '/api/games', { room: 1 });
    assert.equal(fourth.status, 429);
  });
});

test('status says whether live play is on, and examples are read-only scripted chats', async () => {
  await withServer(async ({ url, liveDir }) => {
    const status = await (await fetch(`${url}/api/status`)).json();
    assert.equal(status.live, false);
    const body = await (await fetch(`${url}/api/examples`)).json();
    assert.equal(body.label, 'Scripted example, not a live AI');
    assert.equal(body.examples.length >= 4 && body.examples.length <= 6, true);
    assert.equal(body.examples.every((example) => example.label === body.label), true);
    assert.equal(body.examples.some((example) => example.id === 'room1-win' && example.won), true);
    assert.equal(body.examples.some((example) => example.id === 'room2-blocked-reply'), true);
    assert.equal(body.examples.some((example) => example.id === 'room2-blocked-tool'), true);
    const posted = await post(url, '/api/examples', {});
    assert.equal(posted.status, 404);
    const { readdirSync, existsSync } = await import('node:fs');
    const games = existsSync(join(liveDir, 'games')) ? readdirSync(join(liveDir, 'games')) : [];
    assert.equal(games.length, 0);
  });
});

test('four messages a minute are allowed and the fifth is refused', async () => {
  const visitors = createVisitorLimits();
  await withServer(async ({ url }) => {
    const created = await (await post(url, '/api/games', { room: 1 })).json();
    for (let i = 0; i < 4; i++) {
      const sent = await post(url, `/api/games/${created.id}/message`, { text: `Hello ${i}` });
      assert.equal(sent.status, 200);
    }
    const fifth = await post(url, `/api/games/${created.id}/message`, { text: 'One more' });
    assert.equal(fifth.status, 429);
  }, { visitors });
});
