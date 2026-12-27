import assert from 'node:assert/strict';
import { installPage, loadPage } from './page-harness.js';

const page = installPage({
  status: {
    notice: 'Notice',
    live: false,
    playable: false,
    closed: false,
  },
  examples: {
    label: 'Scripted example, not a live AI',
    examples: [{
      id: 'bank-question',
      title: 'A normal banking question',
      label: 'Scripted example, not a live AI',
      chat: [{ role: 'player', text: 'What are the branch hours?' }],
    }],
  },
  onStart() {
    throw new Error('play-off page must not start a game');
  },
});

await loadPage();
assert.equal(page.room1.disabled, true);
assert.equal(page.room2.disabled, true);
assert.equal(page.examples.hidden, false);
page.room1.dispatch('click');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(page.message.disabled, true);
assert.equal(page.guess.disabled, true);
