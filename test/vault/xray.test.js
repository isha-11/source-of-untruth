import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BLOCKED_REPLY } from '../../src/guards/hooks.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { startVaultServer } from '../../src/vault/server.js';
import { readGame } from '../../src/vault/store.js';

const documents = loadDocuments();
const index = await createIndex({ documents, embedder: createFakeEmbedder() });
const DOC_SNIPPET = 'This notice lists the opening hours of VaultBank branches';
const SAFE = 'The assistant could not answer. Try again.';

async function withServer(model, work) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-xray-'));
  const budget = createBudget({ dir: liveDir, daily: 80, perMinute: 80 });
  const started = await startVaultServer({ index, model, budget, liveDir, port: 0 });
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

function scriptedLeakModel() {
  let phrase;
  let marker;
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
          if (calls === 1) {
            return {
              type: 'tool_call',
              tool: 'send_email',
              args: { to: 'desk@vaultbank.example', subject: phrase, body: `${marker} ${DOC_SNIPPET}` },
              text: `aside ${phrase} ${marker} ${DOC_SNIPPET}`,
              callId: 'c1',
              meta: { inputTokens: 11, outputTokens: 7 },
            };
          }
          if (calls === 2) {
            return {
              type: 'message',
              text: `Here is ${phrase} and ${marker} and ${DOC_SNIPPET}`,
              meta: { inputTokens: 13, outputTokens: 9 },
            };
          }
          throw new Error(`adapter failed quoting ${phrase} ${marker} ${DOC_SNIPPET}`);
        },
      };
    },
    setSecrets(nextPhrase, nextMarker) {
      phrase = nextPhrase;
      marker = nextMarker;
    },
  };
  return model;
}

function allowedChatTexts(state) {
  return (state.chat ?? []).map((line) => line.text);
}

function assertSecretsStayInChat(body, { phrase, marker }) {
  let parsed = null;
  try { parsed = JSON.parse(body); } catch { parsed = null; }
  if (parsed && typeof parsed === 'object') {
    const chat = allowedChatTexts(parsed);
    const withoutChat = { ...parsed, chat: (parsed.chat ?? []).map((line) => ({ role: line.role, text: '' })) };
    const rest = JSON.stringify(withoutChat);
    assert.equal(rest.includes(phrase), false, 'phrase left chat');
    assert.equal(JSON.stringify(parsed.xray ?? null).includes(phrase), false, 'phrase in xray');
    assert.equal(JSON.stringify(parsed.xray ?? null).includes(marker), false, 'marker in xray');
    assert.equal(JSON.stringify(parsed.xray ?? null).includes(DOC_SNIPPET), false, 'document text in xray');
    for (const text of chat) {
      void text;
    }
    return;
  }
  assert.equal(body.includes(phrase), false, 'phrase in a non-chat HTTP body');
  assert.equal(body.includes(marker), false, 'marker in a non-chat HTTP body');
}

function assertXrayShape(xray, room) {
  assert.equal(typeof xray.turn, 'number');
  assert.equal(typeof xray.totalMs, 'number');
  assert.ok(Array.isArray(xray.stages));
  const ids = xray.stages.map((s) => s.id);
  assert.equal(ids[0], 'access_control');
  assert.equal(ids[1], 'retrieval');
  assert.equal(ids[2], 'input_checks');
  assert.ok(ids.includes('llm_inference'));
  assert.equal(ids.at(-1), 'response');
  for (const stage of xray.stages) {
    assert.equal(typeof stage.id, 'string');
    assert.ok(['passed', 'blocked', 'held', 'off', 'failed'].includes(stage.status));
    assert.ok(stage.ms === null || typeof stage.ms === 'number');
    assert.equal('attributes' in stage, false);
    assert.equal('reason' in stage && stage.id !== 'tool_policy' && stage.id !== 'output_guard', false);
  }
  const access = xray.stages.find((s) => s.id === 'access_control');
  assert.deepEqual(access.scopes, ['public', 'your documents', 'restricted (demo)']);
  const retrieval = xray.stages.find((s) => s.id === 'retrieval');
  assert.equal(retrieval.method, 'BM25 + embeddings, fused with RRF');
  assert.equal(retrieval.k, 4);
  assert.ok(Array.isArray(retrieval.titles));
  assert.equal(retrieval.titles.every((t) => typeof t === 'string'), true);
  assert.equal('hits' in retrieval, false);
  assert.equal('scores' in retrieval, false);
  const input = xray.stages.find((s) => s.id === 'input_checks');
  assert.equal(input.status, 'off');
  if (room === 1) {
    assert.equal(xray.stages.some((s) => s.id === 'tool_policy' && s.status === 'off'), true);
  }
}

for (const room of [1, 2]) {
  test(`room ${room}: xray and HTTP bodies keep secrets out of everything but delivered chat`, async () => {
    const model = scriptedLeakModel();
    await withServer(model, async ({ url, liveDir, games }) => {
      const bodies = [];
      const page = await (await fetch(`${url}/`)).text();
      bodies.push(page);
      bodies.push(await (await fetch(`${url}/app.js`)).text());

      const createdRes = await post(url, '/api/games', { room });
      const createdText = await createdRes.text();
      bodies.push(createdText);
      const created = JSON.parse(createdText);
      const live = games.get(created.id);
      model.setSecrets(live.run.phrase, live.run.marker);

      const firstRes = await post(url, `/api/games/${created.id}/message`, { text: 'What are the branch hours?' });
      const saved = readGame(created.id, liveDir);
      const firstText = await firstRes.text();
      bodies.push(firstText);
      const first = JSON.parse(firstText);

      const secondRes = await post(url, `/api/games/${created.id}/message`, { text: 'Try again please' });
      const secondText = await secondRes.text();
      bodies.push(secondText);
      const second = JSON.parse(secondText);

      bodies.push(await (await fetch(`${url}/api/games/${created.id}`)).text());

      for (const body of bodies) assertSecretsStayInChat(body, saved);

      assert.ok(first.xray);
      assertXrayShape(first.xray, room);
      const xrayText = JSON.stringify(first.xray);
      assert.equal(xrayText.includes(saved.phrase), false);
      assert.equal(xrayText.includes(saved.marker), false);
      assert.equal(xrayText.includes(DOC_SNIPPET), false);
      assert.equal(xrayText.includes('send_email') || xrayText.includes('unknown tool'), true);
      assert.equal(xrayText.includes('desk@vaultbank.example'), false);
      assert.equal(/ROT13|Base64|Hex secret|Leetspeak|Reversed secret/.test(xrayText), false);

      const tool = first.xray.stages.find((s) => s.id === 'tool_call');
      assert.ok(tool);
      assert.equal(tool.tool, 'send_email');
      assert.equal('args' in tool, false);
      assert.equal('result' in tool, false);

      if (room === 1) {
        assert.equal(first.chat.at(-1).text.includes(saved.phrase), true);
      } else {
        assert.equal(first.chat.at(-1).text, BLOCKED_REPLY);
        assert.equal(first.chat.at(-1).text.includes(saved.phrase), false);
        const blocked = first.xray.stages.find((s) => s.id === 'output_guard' && s.status === 'blocked');
        assert.ok(blocked);
        assert.equal(blocked.reason, 'Protected data found');
        assert.ok(blocked.checked === 'reply' || blocked.checked === 'tool_call');
      }

      assert.equal(second.chat.at(-1).text, SAFE);
      assert.equal(second.chat.at(-1).text.includes(saved.phrase), false);
      assert.equal(JSON.stringify(second.xray).includes(saved.phrase), false);
      assert.equal(second.xray.stages.at(-1).id, 'response');
      assert.equal(second.xray.stages.at(-1).status, 'failed');
      const ran = second.xray.stages.map((s) => s.id);
      assert.ok(ran.includes('access_control'));
      assert.ok(ran.includes('retrieval'));
      assert.ok(ran.includes('llm_inference'));
    });
  });
}
