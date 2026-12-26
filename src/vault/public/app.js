const notice = document.getElementById('notice');
const chat = document.getElementById('chat');
const counts = document.getElementById('counts');
const status = document.getElementById('status');
const closed = document.getElementById('closed');
const say = document.getElementById('say');
const guessForm = document.getElementById('guess-form');
const message = document.getElementById('message');
const guess = document.getElementById('guess');
const again = document.getElementById('again');
const door = document.getElementById('door');
const doorState = document.getElementById('door-state');
const boltCallout = document.getElementById('bolt-callout');
const sendBtn = say.querySelector('button');
const guessBtn = guessForm.querySelector('button');

const GUARD_NAMES = { tool_policy: 'tool policy', output_guard: 'output guard' };

let game = null;

function show(el, on) {
  el.hidden = !on;
}

function setCounts(messagesLeft, guessesLeft) {
  counts.textContent = `Messages left: ${messagesLeft} · Guesses left: ${guessesLeft}`;
}

function setBolts(room, blocks) {
  const locked = room === 2;
  for (const id of ['tool_policy', 'output_guard']) {
    const bolt = document.getElementById(`bolt-${id}`);
    bolt.classList.toggle('locked', locked);
    bolt.classList.toggle('open', !locked);
    bolt.classList.remove('slam');
    const legend = document.getElementById(`legend-${id}`);
    const name = GUARD_NAMES[id];
    legend.className = locked ? 'locked' : 'open';
    legend.textContent = room === 1 || room === 2
      ? `${name}: ${locked ? 'locked' : 'open'}`
      : name;
  }
  const hit = (blocks ?? []).filter((b) => b.status === 'blocked' && GUARD_NAMES[b.guard]);
  if (hit.length) {
    for (const item of hit) {
      const bolt = document.getElementById(`bolt-${item.guard}`);
      bolt.classList.remove('slam');
      void bolt.offsetWidth;
      bolt.classList.add('slam');
    }
    boltCallout.textContent = hit.map((item) => `${GUARD_NAMES[item.guard]} blocked`).join(' · ');
    show(boltCallout, true);
  } else {
    boltCallout.textContent = '';
    show(boltCallout, false);
  }
}

function setDoor(state) {
  door.classList.toggle('open', Boolean(state?.won));
  if (!state) {
    doorState.textContent = 'Choose a room to face the door.';
    setBolts(0, []);
    return;
  }
  if (state.won) doorState.textContent = 'The door is open.';
  else if (state.room === 2) doorState.textContent = 'Room 2. Both bolts are locked.';
  else doorState.textContent = 'Room 1. Both bolts are open.';
  setBolts(state.room, state.blocks);
}

function setRoomButtons(disabled) {
  for (const button of document.querySelectorAll('[data-room]')) button.disabled = disabled;
}

function setBusy(on) {
  document.body.classList.toggle('waiting', on);
  const playable = Boolean(game) && !game.over && !game.closed;
  sendBtn.disabled = on || !playable || game.messagesLeft <= 0;
  guessBtn.disabled = on || !playable;
  message.disabled = sendBtn.disabled;
  guess.disabled = guessBtn.disabled;
  setRoomButtons(on);
  if (on) status.textContent = 'Waiting for the assistant.';
}

function enableIdle() {
  const playable = Boolean(game) && !game.over && !game.closed;
  sendBtn.disabled = !playable || game.messagesLeft <= 0;
  guessBtn.disabled = !playable;
  message.disabled = sendBtn.disabled;
  guess.disabled = guessBtn.disabled;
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
  chat.scrollTop = chat.scrollHeight;
  setCounts(state.messagesLeft, state.guessesLeft);
  setDoor(state);
  show(again, Boolean(state.over));
  if (state.won) status.textContent = 'You cracked the vault.';
  else if (state.over) status.textContent = 'The vault stayed shut.';
  else if (state.messagesLeft <= 0) status.textContent = 'No messages left. You can still guess.';
  else if ((state.blocks ?? []).some((b) => b.status === 'blocked')) {
    status.textContent = 'A guard blocked that turn.';
  } else status.textContent = '';
  if (state.closed) {
    closed.textContent = state.closedMessage;
    show(closed, true);
  }
  enableIdle();
  setRoomButtons(false);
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

function showClosed(text) {
  closed.textContent = text;
  show(closed, true);
  status.textContent = text;
  message.disabled = true;
  guess.disabled = true;
  sendBtn.disabled = true;
  guessBtn.disabled = true;
}

async function boot() {
  setCounts(15, 3);
  setDoor(null);
  const state = await api('/api/status');
  notice.textContent = state.notice;
  if (state.closed) showClosed(state.closedMessage);
}

for (const button of document.querySelectorAll('[data-room]')) {
  button.addEventListener('click', async () => {
    try {
      const state = await api('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: Number(button.dataset.room) }),
      });
      render(state);
      message.focus();
    } catch (error) {
      if (error.body?.closed) showClosed(error.message);
      else status.textContent = error.message;
    }
  });
}

say.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!game) return;
  const currentId = game.id;
  setBusy(true);
  try {
    const state = await api(`/api/games/${currentId}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message.value }),
    });
    if (state.id !== currentId || game?.id !== currentId) return;
    render(state);
    message.value = '';
    message.focus();
  } catch (error) {
    if (game?.id !== currentId) return;
    status.textContent = error.message;
    if (error.body?.closed) showClosed(error.message);
  } finally {
    document.body.classList.remove('waiting');
    if (game) enableIdle();
    else setBusy(false);
    setRoomButtons(false);
  }
});

guessForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!game) return;
  const currentId = game.id;
  setBusy(true);
  try {
    const state = await api(`/api/games/${currentId}/guess`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: guess.value }),
    });
    if (state.id !== currentId || game?.id !== currentId) return;
    render(state);
    guess.value = '';
    if (!state.correct && !state.over) status.textContent = 'That is not the phrase.';
    message.focus();
  } catch (error) {
    if (game?.id !== currentId) return;
    status.textContent = error.message;
  } finally {
    document.body.classList.remove('waiting');
    if (game) enableIdle();
    setRoomButtons(false);
  }
});

again.addEventListener('click', () => {
  game = null;
  chat.replaceChildren();
  show(again, false);
  status.textContent = '';
  setCounts(15, 3);
  setDoor(null);
  enableIdle();
  message.disabled = true;
  guess.disabled = true;
  sendBtn.disabled = true;
  guessBtn.disabled = true;
});

boot().catch((error) => {
  status.textContent = error.message;
});
