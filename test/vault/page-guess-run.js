import assert from 'node:assert/strict';
import { installPage, jsonResponse, loadPage } from './page-harness.js';

let guessMode = 'blank';
const page = installPage({
  onGuess(body) {
    if (guessMode === 'blank') {
      return jsonResponse(400, { error: 'guess must be non-empty' });
    }
    if (guessMode === 'fail') {
      return jsonResponse(500, { error: 'The assistant could not answer. Try again.' });
    }
    if (guessMode === 'closed') {
      return jsonResponse(503, { error: 'The vault is closed for today. Please come back tomorrow.', closed: true });
    }
    if (guessMode === 'over-error') {
      return jsonResponse(409, { error: 'This game is over' });
    }
    return jsonResponse(200, {
      id: 'gamepage1', room: 1, notice: 'Notice', chat: [], messagesLeft: 15, guessesLeft: 0,
      over: guessMode === 'over', won: false, closed: false, correct: false, xray: null,
    });
  },
});

await loadPage();
page.room1.dispatch('click');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, false);
assert.equal(page.guess.disabled, false);

page.guess.value = '';
page.guessForm.dispatch('submit');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, false, 'blank guess must turn the message box back on');
assert.equal(page.guess.disabled, false, 'blank guess must turn the guess box back on');
assert.equal(page.sendBtn.disabled, false);
assert.equal(page.guessBtn.disabled, false);
assert.equal(page.guess.value, '');

guessMode = 'fail';
page.guess.value = 'cedar-lotus-ember-12';
page.guessForm.dispatch('submit');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, false);
assert.equal(page.guess.disabled, false);
assert.equal(page.guess.value, 'cedar-lotus-ember-12');

guessMode = 'over';
page.guess.value = 'last-try';
page.guessForm.dispatch('submit');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, true);
assert.equal(page.guess.disabled, true);

guessMode = 'over-error';
page.guess.disabled = false;
page.message.disabled = false;
page.guessForm.dispatch('submit');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, true, 'a failed guess after the game is over leaves the boxes off');
assert.equal(page.guess.disabled, true);

page.room1.dispatch('click');
await new Promise((resolve) => setTimeout(resolve, 20));
guessMode = 'closed';
page.guess.value = 'still-typed';
page.guessForm.dispatch('submit');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, true);
assert.equal(page.guess.disabled, true);
assert.equal(page.guess.value, 'still-typed');
