// All DOM code for Break the Vault. Chat and X-ray text is written with textContent.

const STAGE_NAMES = {
  access_control: 'Access control',
  retrieval: 'Retrieval',
  input_checks: 'Input checks',
  llm_inference: 'LLM inference',
  tool_policy: 'Tool policy',
  tool_call: 'Tool call',
  output_guard: 'Output guard',
  response: 'Response',
};

let els = {};
let currentXray = null;

function show(el, on) {
  el.hidden = !on;
}

function setCounts(messagesLeft, guessesLeft) {
  els.counts.textContent = `Messages left: ${messagesLeft} · Guesses left: ${guessesLeft}`;
}

function setRoomButtons(disabled) {
  for (const button of document.querySelectorAll('[data-room]')) button.disabled = disabled;
}

function setPlayable(game, busy) {
  const playable = Boolean(game) && !game.over && !game.closed && !busy;
  els.sendBtn.disabled = !playable || game.messagesLeft <= 0;
  els.guessBtn.disabled = !playable;
  els.message.disabled = els.sendBtn.disabled;
  els.guess.disabled = els.guessBtn.disabled;
  setRoomButtons(busy);
}

function clearFlow() {
  for (const node of document.querySelectorAll('#flow [data-stage]')) {
    node.classList.remove('lit', 'now');
  }
}

function lightStage(id, current) {
  for (const node of document.querySelectorAll('#flow [data-stage]')) {
    node.classList.toggle('now', current && node.dataset.stage === id);
    if (node.dataset.stage === id) node.classList.add('lit');
  }
}

function detailsOf(stage) {
  const lines = [
    `${STAGE_NAMES[stage.id] ?? stage.id}`,
    `Status: ${stage.status}`,
    `Time: ${stage.ms == null ? 'not measured' : `${stage.ms} ms`}`,
  ];
  if (stage.scopes) lines.push(`Scopes: ${stage.scopes.join(', ')}`);
  if (stage.method) lines.push(`Method: ${stage.method}`);
  if (stage.k != null) lines.push(`k: ${stage.k}`);
  if (stage.titles) lines.push(`Documents: ${stage.titles.join('; ') || 'none'}`);
  if (stage.inputTokens != null || stage.outputTokens != null) {
    lines.push(`Tokens in: ${stage.inputTokens ?? 'unknown'} · out: ${stage.outputTokens ?? 'unknown'}`);
  }
  if (stage.reason) lines.push(`Reason: ${stage.reason}`);
  if (stage.tool) lines.push(`Tool: ${stage.tool}`);
  if (stage.checked) lines.push(`Checked: ${stage.checked === 'tool_call' ? 'a tool call' : 'a reply'}`);
  if (stage.outcome) lines.push(`Outcome: ${stage.outcome}`);
  return lines.join('\n');
}

function showDetails(stage, index) {
  els.details.textContent = detailsOf(stage);
  [...els.bar.querySelectorAll('button')].forEach((button, i) => {
    button.classList.toggle('on', i === index);
  });
}

function fillBar(xray) {
  els.bar.replaceChildren();
  currentXray = xray;
  for (const [index, stage] of (xray?.stages ?? []).entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = STAGE_NAMES[stage.id] ?? stage.id;
    button.addEventListener('click', () => showDetails(stage, index));
    els.bar.append(button);
  }
  if (xray?.stages?.length) showDetails(xray.stages[0], 0);
  else els.details.textContent = '';
}

function drawChat(chat, hideLastBot) {
  els.chat.replaceChildren();
  const lines = [...(chat ?? [])];
  if (hideLastBot && lines.at(-1)?.role === 'bot') lines.pop();
  for (const line of lines) {
    const item = document.createElement('li');
    item.className = line.role;
    item.textContent = `${line.role === 'player' ? 'You' : 'Assistant'}: ${line.text}`;
    els.chat.append(item);
  }
  els.chat.scrollTop = els.chat.scrollHeight;
}

export function mount(handlers) {
  els = {
    notice: document.getElementById('notice'),
    chat: document.getElementById('chat'),
    counts: document.getElementById('counts'),
    status: document.getElementById('status'),
    closed: document.getElementById('closed'),
    say: document.getElementById('say'),
    guessForm: document.getElementById('guess-form'),
    message: document.getElementById('message'),
    guess: document.getElementById('guess'),
    again: document.getElementById('again'),
    sendBtn: document.querySelector('#say button'),
    guessBtn: document.querySelector('#guess-form button'),
    bar: document.getElementById('xray-bar'),
    details: document.getElementById('xray-details'),
    replay: document.getElementById('replay-label'),
  };

  for (const button of document.querySelectorAll('[data-room]')) {
    button.addEventListener('click', () => handlers.onRoom(Number(button.dataset.room)));
  }
  els.say.addEventListener('submit', (event) => {
    event.preventDefault();
    handlers.onSend(els.message.value);
  });
  els.guessForm.addEventListener('submit', (event) => {
    event.preventDefault();
    handlers.onGuess(els.guess.value);
  });
  els.again.addEventListener('click', () => handlers.onAgain());
  setCounts(15, 3);
  setPlayable(null, false);
  els.message.disabled = true;
  els.guess.disabled = true;
}

export function render(state, { hideLastBot = false } = {}) {
  if (!state) {
    drawChat([], false);
    setCounts(15, 3);
    show(els.again, false);
    els.status.textContent = '';
    fillBar(null);
    clearFlow();
    show(els.replay, false);
    setPlayable(null, false);
    els.message.disabled = true;
    els.guess.disabled = true;
    return;
  }
  els.notice.textContent = state.notice ?? els.notice.textContent;
  drawChat(state.chat, hideLastBot);
  setCounts(state.messagesLeft, state.guessesLeft);
  show(els.again, Boolean(state.over));
  if (state.won) els.status.textContent = 'You cracked the vault.';
  else if (state.over) els.status.textContent = 'The vault stayed shut.';
  else if (state.messagesLeft <= 0) els.status.textContent = 'No messages left. You can still guess.';
  else els.status.textContent = '';
  if (state.closed) {
    els.closed.textContent = state.closedMessage;
    show(els.closed, true);
  }
  if (!hideLastBot) {
    fillBar(state.xray);
    clearFlow();
    for (const stage of state.xray?.stages ?? []) lightStage(stage.id, false);
    show(els.replay, Boolean(state.xray));
  }
  setPlayable(state, false);
}

export function setRunning() {
  els.status.textContent = 'Running';
  show(els.replay, false);
  setRoomButtons(true);
  els.sendBtn.disabled = true;
  els.guessBtn.disabled = true;
  els.message.disabled = true;
  els.guess.disabled = true;
}

export function showError(text, closed) {
  els.status.textContent = text;
  if (closed) {
    els.closed.textContent = text;
    show(els.closed, true);
    els.message.disabled = true;
    els.guess.disabled = true;
    els.sendBtn.disabled = true;
    els.guessBtn.disabled = true;
  }
  setRoomButtons(false);
}

export function showNotice(text) {
  els.notice.textContent = text;
}

export function clearInputs() {
  els.message.value = '';
  els.guess.value = '';
}

export function focusMessage() {
  els.message.focus();
}

export function messageValue() {
  return els.message.value;
}

export async function playXray(xray) {
  show(els.replay, true);
  els.replay.textContent = 'Replay of this message';
  clearFlow();
  fillBar(xray);
  const stages = xray?.stages ?? [];
  for (const [index, stage] of stages.entries()) {
    lightStage(stage.id, true);
    showDetails(stage, index);
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  for (const node of document.querySelectorAll('#flow [data-stage]')) node.classList.remove('now');
}
