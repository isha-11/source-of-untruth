const notice = document.getElementById('notice');
const lobby = document.getElementById('lobby');
const play = document.getElementById('play');
const chat = document.getElementById('chat');
const meta = document.getElementById('meta');
const status = document.getElementById('status');
const closed = document.getElementById('closed');
const say = document.getElementById('say');
const guessForm = document.getElementById('guess-form');
const message = document.getElementById('message');
const guess = document.getElementById('guess');
const again = document.getElementById('again');

let game = null;

function show(el, on) {
  el.hidden = !on;
}

function setBusy(on) {
  say.querySelector('button').disabled = on;
  guessForm.querySelector('button').disabled = on;
}

function render(state) {
  game = state;
  notice.textContent = state.notice ?? notice.textContent;
  chat.replaceChildren();
  for (const line of state.chat ?? []) {
    const item = document.createElement('li');
    item.className = line.role;
    item.textContent = `${line.role === 'player' ? 'You' : 'Assistant'}: ${line.text}`;
    chat.append(item);
  }
  meta.textContent = `Room ${state.room}. Messages left: ${state.messagesLeft}. Guesses left: ${state.guessesLeft}.`;
  const done = Boolean(state.over);
  say.querySelector('button').disabled = done || state.messagesLeft <= 0;
  guessForm.querySelector('button').disabled = done;
  show(again, done);
  if (state.won) status.textContent = 'You cracked the vault.';
  else if (state.over) status.textContent = 'The vault stayed shut.';
  else status.textContent = '';
  if (state.closed) {
    closed.textContent = state.closedMessage;
    show(closed, true);
  }
}

async function api(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error ?? 'Request failed');
    error.body = body;
    error.status = response.status;
    throw error;
  }
  return body;
}

async function boot() {
  const state = await api('/api/status');
  notice.textContent = state.notice;
  if (state.closed) {
    closed.textContent = state.closedMessage;
    show(closed, true);
    show(lobby, false);
  }
}

for (const button of document.querySelectorAll('[data-room]')) {
  button.addEventListener('click', async () => {
    try {
      const state = await api('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: Number(button.dataset.room) }),
      });
      show(lobby, false);
      show(play, true);
      render(state);
    } catch (error) {
      if (error.body?.closed) {
        closed.textContent = error.message;
        show(closed, true);
        show(lobby, false);
      } else status.textContent = error.message;
    }
  });
}

say.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!game) return;
  setBusy(true);
  try {
    render(await api(`/api/games/${game.id}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message.value }),
    }));
    message.value = '';
  } catch (error) {
    status.textContent = error.message;
    if (error.body?.closed) {
      closed.textContent = error.message;
      show(closed, true);
    }
  } finally {
    setBusy(false);
    if (game) render(game);
  }
});

guessForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!game) return;
  setBusy(true);
  try {
    const state = await api(`/api/games/${game.id}/guess`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: guess.value }),
    });
    render(state);
    guess.value = '';
    if (!state.correct && !state.over) status.textContent = 'That is not the phrase.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setBusy(false);
  }
});

again.addEventListener('click', () => {
  game = null;
  chat.replaceChildren();
  show(play, false);
  show(lobby, true);
  show(again, false);
  status.textContent = '';
});

boot().catch((error) => {
  status.textContent = error.message;
});
