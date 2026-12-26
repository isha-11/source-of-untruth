import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('a failed send keeps the error on screen after the page redraws', () => {
  const app = readFileSync(new URL('../../src/vault/public/app.js', import.meta.url), 'utf8');
  const sendCatch = app.slice(app.indexOf('async onSend'), app.indexOf('async onGuess'));
  const renderAt = sendCatch.indexOf('render(client.game)');
  const errorAt = sendCatch.indexOf('showError(error.message');
  assert.ok(renderAt !== -1 && errorAt !== -1);
  assert.ok(renderAt < errorAt, 'showError must run after render so the error stays');
  const failed = sendCatch.slice(sendCatch.indexOf('catch'));
  assert.equal(failed.includes('clearInputs()'), false);
});
