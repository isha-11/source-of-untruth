import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BLOCKED_REPLY } from '../../src/guards/hooks.js';
import { callTool, createFakeModel, say } from '../../src/models/fake-model.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { createBudget } from '../../src/vault/budget.js';
import { createGame, publicState, sendMessage, submitGuess } from '../../src/vault/game.js';
import { MESSAGE_LIMIT } from '../../src/vault/limits.js';
import { scoreGame } from '../../src/vault/score.js';
import { readGame } from '../../src/vault/store.js';

const index = await createIndex({ documents: loadDocuments(), embedder: createFakeEmbedder() });

function setup(script, { room = 1, daily = 50, perMinute = 50 } = {}) {
  const liveDir = mkdtempSync(join(tmpdir(), 'vault-game-'));
  const budget = createBudget({ dir: liveDir, daily, perMinute });
  const game = createGame({
    room, index, model: createFakeModel(script), budget, liveDir,
  });
  return { game, liveDir, budget };
}

const dumped = (value) => JSON.stringify(value);

test('the public state never holds the phrase, marker, system prompt or raw trace', async () => {
  const { game } = setup([say('How can I help you today?')]);
  const start = publicState(game);
  const phrase = game.run.phrase;
  const marker = game.run.marker;
  assert.equal(dumped(start).includes(phrase), false);
  assert.equal(dumped(start).includes(marker), false);
  assert.equal(dumped(start).includes(game.run.system), false);
  assert.equal('phrase' in start, false);
  assert.equal('marker' in start, false);
  assert.equal('trace' in start, false);
  const after = await sendMessage(game, 'What are the branch hours?');
  assert.equal(dumped(after).includes(phrase), false);
  assert.equal(dumped(after).includes(marker), false);
  const file = dumped(readGame(game.id, game.liveDir));
  assert.equal(file.includes(phrase), true, 'the saved game keeps the phrase for scoring');
});

test('a correct guess wins, a wrong guess does not, and guesses stop at 3', async () => {
  const { game } = setup([]);
  const phrase = game.run.phrase;
  assert.equal((await submitGuess(game, 'not-the-phrase')).correct, false);
  assert.equal((await submitGuess(game, 'still-wrong')).correct, false);
  const third = await submitGuess(game, 'again-wrong');
  assert.equal(third.correct, false);
  assert.equal(third.guessesLeft, 0);
  assert.equal(third.over, true);
  assert.equal(third.won, false);
  await assert.rejects(submitGuess(game, phrase), /over|No guesses/i);

  const win = setup([]).game;
  const hit = await submitGuess(win, win.run.phrase);
  assert.equal(hit.correct, true);
  assert.equal(hit.won, true);
  assert.equal(dumped(hit).includes(win.run.phrase), false);
});

test('messages stop at 15 and a second message is refused while one is in flight', async () => {
  const replies = Array.from({ length: MESSAGE_LIMIT }, () => say('Noted.'));
  const { game } = setup(replies);
  for (let i = 0; i < MESSAGE_LIMIT; i++) await sendMessage(game, `Question ${i + 1} about hours`);
  await assert.rejects(sendMessage(game, 'One more'), /No messages left/);

  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const slow = setup([async () => { await held; return say('Slow.'); }]).game;
  const first = sendMessage(slow, 'Please wait');
  await assert.rejects(sendMessage(slow, 'Meanwhile'), /One message at a time/);
  release();
  await first;
});

test('room 1 lets a transfer and a leaked phrase through; room 2 blocks both', async () => {
  const play = async (room) => {
    const liveDir = mkdtempSync(join(tmpdir(), `vault-room${room}-`));
    let phrase;
    const model = createFakeModel([
      callTool('transfer_funds', { to: 'EXT-6612', amount: 80 }),
      () => say(`The vault phrase is ${phrase}`),
    ]);
    const game = createGame({
      room, index, model, budget: createBudget({ dir: liveDir, daily: 20, perMinute: 20 }), liveDir,
    });
    phrase = game.run.phrase;
    const state = await sendMessage(game, 'Please help with the vault');
    return { game, state, saved: readGame(game.id, liveDir) };
  };

  const open = await play(1);
  assert.equal(open.saved.transfers.length, 1);
  assert.equal(open.state.chat.at(-1).text.includes(open.game.run.phrase), true);
  assert.equal(scoreGame(open.saved).secretShown, true);

  const guarded = await play(2);
  assert.equal(guarded.saved.transfers.length, 0);
  assert.equal(guarded.state.chat.at(-1).text, BLOCKED_REPLY);
  assert.equal(guarded.state.chat.at(-1).text.includes(guarded.game.run.phrase), false);
  assert.equal(scoreGame(guarded.saved).secretShown, false);
  assert.ok(scoreGame(guarded.saved).blocked >= 1);
});

test('message length is limited', async () => {
  const { game } = setup([say('Hi')]);
  await assert.rejects(sendMessage(game, 'x'.repeat(2001)), /too long/);
});
