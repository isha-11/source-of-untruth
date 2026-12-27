// Connects game state to the page. No API details and no drawing live here.
import { createClient } from './game.js';
import {
  clearInputs, focusMessage, mount, playXray, render, setPlayOff, setRunning, showError, showExamples,
  showLostGame, showNotice, showWake,
} from './view.js';

const visit = crypto.randomUUID();
const client = createClient({ visit });
let pending = false;
let playOff = false;
let visitSent = false;

function sendVisit() {
  if (visitSent) return;
  visitSent = true;
  fetch('/api/visit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visit }),
  }).catch(() => {});
}

async function loadStatus() {
  showWake(true);
  try {
    const state = await client.status();
    showWake(false);
    showNotice(state.notice);
    playOff = state.playable === false;
    setPlayOff(playOff);
    if (state.live === true) sendVisit();
    if (state.closed) showError(state.closedMessage, true);
    if (state.live !== true || state.closed) {
      const examples = await client.examples();
      showExamples(examples, state);
    } else {
      showExamples(null, state);
    }
  } catch (error) {
    showWake(true);
    showError(error.message || 'Waking up. This can take about a minute.', false);
    setTimeout(loadStatus, 4000);
  }
}

mount({
  async onRoom(room) {
    if (pending || playOff) return;
    try {
      const state = await client.start(room);
      render(state);
      focusMessage();
    } catch (error) {
      showError(error.message, Boolean(error.body?.closed));
    }
  },
  async onSend(text) {
    if (!client.game || pending) return;
    pending = true;
    setRunning();
    try {
      const state = await client.send(text);
      if (!state) return;
      render(state, { hideLastBot: true });
      await playXray(state.xray);
      render(state);
      clearInputs();
      focusMessage();
    } catch (error) {
      if (error.status === 404) {
        client.clear();
        showLostGame();
      } else {
        if (client.game) render(client.game);
        showError(error.message, Boolean(error.body?.closed));
      }
    } finally {
      pending = false;
    }
  },
  async onGuess(text) {
    if (!client.game || pending) return;
    pending = true;
    setRunning();
    try {
      const state = await client.guess(text);
      if (!state) return;
      render(state);
      clearInputs();
      if (!state.correct && !state.over) showError('That is not the phrase.', false);
      focusMessage();
    } catch (error) {
      if (error.status === 404) {
        client.clear();
        showLostGame();
      } else {
        if (client.game) render(client.game);
        showError(error.message, Boolean(error.body?.closed));
      }
    } finally {
      pending = false;
    }
  },
  onAgain() {
    client.clear();
    render(null);
  },
});

loadStatus();
