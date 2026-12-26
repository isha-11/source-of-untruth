import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBudget, BudgetError, meterModel, requestsPerCall } from '../../src/vault/budget.js';
import { createFakeModel, say } from '../../src/models/fake-model.js';

const dir = () => mkdtempSync(join(tmpdir(), 'vault-budget-'));

test('budget survives a restart and resets on a new day', async () => {
  const live = dir();
  let now = Date.parse('2026-12-26T12:00:00Z');
  const first = createBudget({ dir: live, daily: 3, perMinute: 10, now: () => now });
  await first.reserve(2);
  const again = createBudget({ dir: live, daily: 3, perMinute: 10, now: () => now });
  assert.equal((await again.status()).dayCount, 2);
  await again.reserve(1);
  await assert.rejects(again.reserve(1), (error) => error instanceof BudgetError && error.code === 'daily');
  now = Date.parse('2026-12-27T00:00:01Z');
  assert.equal((await again.status()).dayCount, 0);
  await again.reserve(1);
});

test('parallel reserves cannot spend the same last slots', async () => {
  const budget = createBudget({ dir: dir(), daily: 5, perMinute: 5 });
  const results = await Promise.allSettled([budget.reserve(3), budget.reserve(3), budget.reserve(3)]);
  const won = results.filter((r) => r.status === 'fulfilled');
  const lost = results.filter((r) => r.status === 'rejected');
  assert.equal(won.length, 1);
  assert.equal(lost.length, 2);
  assert.equal((await budget.status()).dayCount, 3);
});

test('a minute window drops after 60 seconds, and unused retry slots are released', async () => {
  let now = Date.parse('2026-12-26T12:00:00Z');
  const budget = createBudget({ dir: dir(), daily: 20, perMinute: 3, now: () => now });
  const ticket = await budget.reserve(3);
  await assert.rejects(budget.reserve(1), (error) => error.code === 'minute');
  await budget.releaseUnused(ticket, 1);
  assert.equal((await budget.status()).dayCount, 1);
  now += 60_000;
  await budget.reserve(3);
});

test('meterModel reserves before next, counting retries, and refunds a queued call that sent nothing', async () => {
  const budget = createBudget({ dir: dir(), daily: 10, perMinute: 10 });
  const inner = createFakeModel([say('Hello')]);
  const model = meterModel({ ...inner, config: { retries: 2 } }, budget);
  assert.equal(requestsPerCall(model), 3);
  const session = model.startSession();
  await session.next({ system: 's', messages: [], tools: [] });
  assert.equal((await budget.status()).dayCount, 1);

  let calls = 0;
  const queued = {
    kind: 'fake',
    config: { retries: 2 },
    startSession() {
      return {
        requestCount: 0,
        async next() {
          calls++;
          if (calls === 1) {
            this.requestCount = 1;
            return { type: 'tool_call', tool: 'send_email', args: {}, callId: 'c1', meta: { inputTokens: 1, outputTokens: 1 } };
          }
          return { type: 'message', text: 'done', meta: {} };
        },
      };
    },
  };
  const tight = createBudget({ dir: dir(), daily: 10, perMinute: 10 });
  const wrapped = meterModel(queued, tight);
  const s = wrapped.startSession();
  await s.next({});
  await s.next({});
  assert.equal((await tight.status()).dayCount, 1);
});
