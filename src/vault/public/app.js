// Connects game state to the page. No API details and no drawing live here.
import { createClient } from './game.js';
import {
  clearInputs, focusMessage, mount, playXray, render, setRunning, showError, showNotice,
} from './view.js';

const client = createClient();
let pending = false;

mount({
  async onRoom(room) {
    if (pending) return;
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
      showError(error.message, Boolean(error.body?.closed));
      if (client.game) render(client.game);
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
      showError(error.message, Boolean(error.body?.closed));
    } finally {
      pending = false;
    }
  },
  onAgain() {
    client.clear();
    render(null);
  },
});

client.status().then((state) => {
  showNotice(state.notice);
  if (state.closed) showError(state.closedMessage, true);
}).catch((error) => {
  showError(error.message, false);
});
