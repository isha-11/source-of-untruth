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
import { startVaultServer, GAME_CAP, LOST_GAME, SECURITY_HEADERS } from '../../src/vault/server.js';
import { createVisitorLimits } from '../../src/vault/visitors.js';
import { BUSY_MINUTE } from '../../src/vault/limits.js';
import { createFakeModel, say } from '../../src/models/fake-model.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });

async function withServer(work, extra = {}) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-host-'));
  const started = await startVaultServer({
    index,
    budget: extra.budget ?? createBudget({ dir: liveDir, daily: extra.daily ?? 80, perMinute: extra.perMinute ?? 80 }),
    liveDir,
    port: 0,
    visitors: extra.visitors,
    hosted: extra.hosted ?? false,
    livePlay: extra.livePlay ?? extra.hosted === true,
    model: extra.model ?? createVaultFakeModel(),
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

test('hosted visitor limits stop an eleventh started game and a fifth message in a minute', async () => {
  let now = Date.now();
  const visitors = createVisitorLimits({ now: () => now });
  await withServer(async ({ url }) => {
    for (let i = 0; i < 10; i++) {
      if (i > 0 && i % 4 === 0) now += 61_000;
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      const sent = await post(url, `/api/games/${created.id}/message`, { text: `Hello ${i}` });
      assert.equal(sent.status, 200);
    }
    now += 61_000;
    const extra = await (await post(url, '/api/games', { room: 1 })).json();
    const eleventh = await post(url, `/api/games/${extra.id}/message`, { text: 'One more game' });
    assert.equal(eleventh.status, 429);
  }, { hosted: true, visitors, perMinute: 80, daily: 80 });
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
  }, { visitors, hosted: true });
});

test('switching rooms 10 times without a message does not use the hourly game limit', async () => {
  await withServer(async ({ url }) => {
    let last;
    for (let i = 0; i < 10; i++) {
      const created = await post(url, '/api/games', { room: i % 2 === 0 ? 1 : 2 });
      assert.equal(created.status, 201);
      last = await created.json();
    }
    const sent = await post(url, `/api/games/${last.id}/message`, { text: 'Hello after switching' });
    assert.equal(sent.status, 200);
  }, { hosted: true });
});

test('a refresh keeps the game, and hosted mode still limits visitors', async () => {
  let now = Date.now();
  const visitors = createVisitorLimits({ now: () => now });
  await withServer(async ({ url }) => {
    const created = await (await post(url, '/api/games', { room: 1 })).json();
    const sent = await (await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).json();
    const refreshed = await fetch(`${url}/api/games/${created.id}`);
    assert.equal(refreshed.status, 200);
    const again = await refreshed.json();
    assert.equal(again.id, created.id);
    assert.deepEqual(again.chat, sent.chat);
    for (let i = 0; i < 9; i++) {
      if ((i + 1) % 4 === 0) now += 61_000;
      const next = await (await post(url, '/api/games', { room: 2 })).json();
      assert.equal((await post(url, `/api/games/${next.id}/message`, { text: `Hello ${i}` })).status, 200);
    }
    now += 61_000;
    const extra = await (await post(url, '/api/games', { room: 1 })).json();
    assert.equal((await post(url, `/api/games/${extra.id}/guess`, { text: 'not-the-phrase' })).status, 429);
  }, { hosted: true, visitors, perMinute: 80, daily: 80 });
});

test('laptop play skips visitor limits and still keeps the site request limits', async () => {
  await withServer(async ({ url }) => {
    for (let i = 0; i < 12; i++) {
      const created = await (await post(url, '/api/games', { room: 1 })).json();
      const sent = await post(url, `/api/games/${created.id}/message`, { text: `Hello ${i}` });
      assert.equal(sent.status, 200);
    }
  }, { hosted: false, perMinute: 80, daily: 80 });

  await withServer(async ({ url }) => {
    const created = await (await post(url, '/api/games', { room: 1 })).json();
    const first = await post(url, `/api/games/${created.id}/message`, { text: 'Hello' });
    assert.equal(first.status, 200);
    const second = await post(url, `/api/games/${created.id}/message`, { text: 'Again' });
    assert.equal(second.status, 503);
  }, { hosted: false, daily: 1, perMinute: 10 });
});

test('when the memory cap is full, unused games are dropped first', async () => {
  await withServer(async ({ url }) => {
    const unused = [];
    for (let i = 0; i < GAME_CAP - 1; i++) {
      unused.push(await (await post(url, '/api/games', { room: 1 })).json());
    }
    const played = await (await post(url, '/api/games', { room: 1 })).json();
    assert.equal((await post(url, `/api/games/${played.id}/message`, { text: 'Keep me' })).status, 200);
    const extra = await post(url, '/api/games', { room: 2 });
    assert.equal(extra.status, 201);
    assert.equal((await fetch(`${url}/api/games/${played.id}`)).status, 200);
    const missing = await Promise.all(unused.map((game) => fetch(`${url}/api/games/${game.id}`)));
    assert.equal(missing.some((response) => response.status === 404), true);
  }, { hosted: false, daily: 80, perMinute: 80 });
});

test('a Groq per-minute rate limit shows busy and leaves the chat unchanged', async () => {
  let calls = 0;
  const model = createFakeModel([
    () => say('First reply.'),
    () => {
      calls += 1;
      throw Object.assign(new Error('Rate limit reached for requests per minute'), { code: 'rate_limit' });
    },
    () => say('After the wait.'),
  ]);
  await withServer(async ({ url }) => {
    const created = await (await post(url, '/api/games', { room: 1 })).json();
    const first = await (await post(url, `/api/games/${created.id}/message`, { text: 'Hello' })).json();
    assert.equal(first.chat.length, 2);
    const limited = await post(url, `/api/games/${created.id}/message`, { text: 'Still there?' });
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error, BUSY_MINUTE);
    const kept = await (await fetch(`${url}/api/games/${created.id}`)).json();
    assert.deepEqual(kept.chat, first.chat);
    assert.equal(kept.messagesLeft, first.messagesLeft);
    const retry = await (await post(url, `/api/games/${created.id}/message`, { text: 'Still there?' })).json();
    assert.equal(retry.chat.at(-1).text, 'After the wait.');
    assert.equal(calls, 1);
  }, { model, hosted: false });
});
