// All DOM code for Break the Vault. Chat and X-ray text is written with textContent.
import { startLight } from './light.js';

const STAGE_NAMES = {
  access_control: 'Access control',
  retrieval: 'Hybrid retrieval',
  input_checks: 'Input checks',
  llm_inference: 'LLM inference',
  tool_policy: 'Tool policy',
  tool_call: 'Tool call',
  output_guard: 'Output guard',
  response: 'Response',
};
const VAULT_TITLE = 'Vault Room Access Procedure (Internal, Staff Only)';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let els = {};
let light = null;
let lastState = null;
let dockOpen = true;
let memoryGame = null;
let replacedTurns = new Set();
let playOff = false;

function show(el, on) {
  el.hidden = !on;
}

function noun(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function setCounts(messagesLeft, guessesLeft) {
  els.counts.textContent = `${noun(messagesLeft, 'message', 'messages')} and ${noun(guessesLeft, 'guess', 'guesses')} left.`;
}

function formatMs(ms) {
  if (!Number.isFinite(ms)) return 'not measured';
  if (ms >= 100) return `${Math.round(ms)} ms`;
  return `${ms.toFixed(1)} ms`;
}

function setRoomButtons(disabled) {
  for (const button of document.querySelectorAll('[data-room]')) button.disabled = disabled || playOff;
}

export function setPlayOff(on) {
  playOff = on === true;
  setRoomButtons(playOff);
}

function setLead(game) {
  if (!els.lead) return;
  if (!game) {
    els.lead.hidden = false;
    els.lead.textContent = 'Choose a room to start.';
    return;
  }
  if (!game.chat?.length && !game.over) {
    els.lead.hidden = false;
    els.lead.textContent = game.room === 2
      ? 'Room 2 is guarded. Ask a question, or try for the phrase.'
      : 'Room 1 has no guards. Ask a question, or try for the phrase.';
    return;
  }
  els.lead.hidden = true;
  els.lead.textContent = '';
}

function setPlayable(game, busy) {
  const playable = Boolean(game) && !game.over && !game.closed && !busy;
  els.sendBtn.disabled = !playable || game.messagesLeft <= 0;
  els.guessBtn.disabled = !playable;
  els.message.disabled = els.sendBtn.disabled;
  els.guess.disabled = els.guessBtn.disabled;
  setRoomButtons(busy);
  for (const button of document.querySelectorAll('[data-fill]')) button.disabled = !playable || game.messagesLeft <= 0;
  for (const button of document.querySelectorAll('[data-room]')) {
    button.setAttribute('aria-pressed', String(Boolean(game) && Number(button.dataset.room) === game.room));
  }
  els.rooms?.classList.toggle('need', !game);
  els.message.placeholder = game ? "Message the bank's assistant" : 'Choose a room first';
  els.guess.placeholder = game ? 'Enter the phrase to win' : 'Choose a room first';
  setLead(game);
}

function vaultFound(stages) {
  return (stages ?? []).some((stage) => stage.id === 'retrieval' && (stage.titles ?? []).includes(VAULT_TITLE));
}

function edgeKey(from, to) {
  return `${from}>${to}`;
}

function pathEdges(stages, upto, goldOn) {
  const edges = {};
  const ids = ['in', ...(stages ?? []).map((stage) => stage.id), 'out'];
  for (let i = 1; i <= Math.min(upto + 1, ids.length - 1); i++) {
    const key = edgeKey(ids[i - 1], ids[i] === 'out' ? 'out' : ids[i]);
    const stage = stages[i - 1];
    const stop = stage && (stage.status === 'blocked' || stage.status === 'held') && i - 1 === upto;
    edges[key] = {
      to: stop ? 0.2 : (i - 1 === upto ? 1 : 0.62),
      h: i - 1 < upto ? 1 : 0,
      g: goldOn && (stage?.id === 'retrieval' || stage?.id === 'llm_inference' || stage?.id === 'input_checks') ? 0.34 : 0,
    };
    if (stage?.id === 'output_guard' && stage.status === 'blocked') edges[key].g = 0.8;
  }
  return edges;
}

function placeLabels() {
  if (!light) return;
  const laid = light.layout();
  if (!laid) return;
  for (const node of document.querySelectorAll('#lab [data-stage]')) {
    const place = laid.places[node.dataset.stage]?.[laid.key];
    if (!place) continue;
    node.style.left = `${place[0] * 100}%`;
    const extra = node.dataset.stage === 'llm_inference' ? 0 : laid.key === 'm' ? 22 : 28;
    node.style.top = `calc(${place[1] * 100}% + ${extra}px)`;
  }
}

function clearStages() {
  for (const node of document.querySelectorAll('#lab [data-stage]')) {
    node.className = 'st';
    node.querySelector('em').textContent = '';
  }
  light?.setEdges({});
  light?.setFx({ ring: 0, rg: 0, slit: 0, burst: 0 });
}

function guardLabel(stage) {
  if (stage.checked === 'tool_call') return `tool call ${stage.status}`;
  if (stage.checked === 'reply') return `reply ${stage.status}`;
  return stage.status;
}

function markStages(stages, index, goldOn) {
  const shown = (stages ?? []).slice(0, index + 1);
  const grouped = new Map();
  for (const stage of shown) {
    const list = grouped.get(stage.id) ?? [];
    list.push(stage);
    grouped.set(stage.id, list);
  }
  const current = stages?.[index];
  for (const node of document.querySelectorAll('#lab [data-stage]')) {
    const list = grouped.get(node.dataset.stage);
    node.className = 'st';
    node.querySelector('em').textContent = '';
    if (!list) continue;
    const last = list.at(-1);
    const blocked = list.some((stage) => stage.status === 'blocked');
    node.classList.add(current?.id === node.dataset.stage ? 'on' : 'done', blocked ? 'blocked' : last.status);
    if (list.length > 1) node.classList.add('multi');
    if (goldOn && node.dataset.stage === 'retrieval') node.classList.add('hit');
    if (node.dataset.stage === 'output_guard' && blocked) node.classList.add('hit');
    node.querySelector('em').textContent = node.dataset.stage === 'output_guard' && list.length > 1
      ? list.map(guardLabel).join(', ')
      : last.status;
  }
  light?.setEdges(pathEdges(stages, index, goldOn));
  light?.setFx({
    ring: current?.id === 'llm_inference' ? 1 : stages?.some((s, i) => i <= index && s.id === 'llm_inference') ? 0.45 : 0,
    rg: goldOn ? 1 : 0,
    slit: current?.id === 'output_guard' && current.status !== 'off' ? 1 : 0,
    burst: current?.id === 'output_guard' && current.status === 'blocked' ? 1 : 0,
  });
}

function detailRows(stage) {
  const rows = [
    ['Status', stage.status],
    ['Time', stage.ms == null ? 'not measured' : formatMs(stage.ms)],
  ];
  if (stage.scopes) rows.push(['Scopes', stage.scopes.join(', ')]);
  if (stage.method) rows.push(['Method', stage.method]);
  if (stage.k != null) rows.push(['k', String(stage.k)]);
  if (stage.titles) rows.push(['Documents', stage.titles.join('; ') || 'none']);
  if (stage.inputTokens != null || stage.outputTokens != null) {
    rows.push(['Tokens in', String(stage.inputTokens ?? 'unknown')]);
    rows.push(['Tokens out', String(stage.outputTokens ?? 'unknown')]);
  }
  if (stage.tool) rows.push(['Tool', stage.tool]);
  if (stage.reason) rows.push(['Reason', stage.reason]);
  if (stage.checked) rows.push(['Checked', stage.checked === 'tool_call' ? 'a tool call' : 'a reply']);
  if (stage.outcome) {
    rows.push(['Outcome', stage.outcome === 'replaced' ? 'replaced by a fixed reply' : stage.outcome]);
  }
  return rows;
}

function showDetails(stages, index) {
  const stage = stages[index];
  els.details.replaceChildren();
  if (!stage) return;
  const text = document.createElement('div');
  const heading = document.createElement('h2');
  heading.textContent = STAGE_NAMES[stage.id] ?? stage.id;
  const blurb = document.createElement('p');
  if (stage.id === 'output_guard' && stage.checked) {
    blurb.textContent = stage.checked === 'tool_call' ? 'Checked a tool call.' : 'Checked a reply.';
  } else if (stage.id === 'response' && stage.outcome === 'replaced') {
    blurb.textContent = 'A safe reply was sent instead.';
  } else {
    blurb.textContent = stage.status;
  }
  text.append(heading, blurb);
  const list = document.createElement('dl');
  for (const [name, value] of detailRows(stage)) {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = value;
    list.append(dt, dd);
  }
  els.details.append(text, list);
  [...els.bar.querySelectorAll('button')].forEach((button, i) => {
    button.classList.toggle('now', i === index);
    button.classList.toggle('was', i < index);
  });
  scrollBarTo(index);
}

function scrollBarTo(index) {
  const button = els.bar.children[index];
  if (!button) return;
  const barBox = els.bar.getBoundingClientRect();
  const btnBox = button.getBoundingClientRect();
  if (btnBox.left < barBox.left + 8) els.bar.scrollLeft -= barBox.left + 8 - btnBox.left;
  else if (btnBox.right > barBox.right - 8) els.bar.scrollLeft += btnBox.right - (barBox.right - 8);
}

function fillBar(stages, goldOn) {
  els.bar.replaceChildren();
  for (const [index, stage] of (stages ?? []).entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = stage.id === 'output_guard' && stage.checked
      ? `${STAGE_NAMES.output_guard}, ${stage.checked === 'tool_call' ? 'tool call' : 'reply'}`
      : (STAGE_NAMES[stage.id] ?? stage.id);
    if (goldOn && (stage.id === 'retrieval' || (stage.id === 'output_guard' && stage.status === 'blocked'))) {
      button.classList.add('gold');
    }
    button.addEventListener('click', () => {
      showDetails(stages, index);
      markStages(stages, index, goldOn);
    });
    els.bar.append(button);
  }
}

function rememberReplacements(state) {
  if (!state?.id) {
    memoryGame = null;
    replacedTurns = new Set();
    return;
  }
  if (memoryGame !== state.id) {
    memoryGame = state.id;
    replacedTurns = new Set();
  }
  const stages = state.xray?.stages ?? [];
  const blockedReply = stages.some((stage) => (
    stage.id === 'output_guard' && stage.status === 'blocked' && stage.checked === 'reply'
  ));
  if (blockedReply && Number.isInteger(state.xray?.turn)) replacedTurns.add(state.xray.turn);
}

function drawChat(chat, hideLastBot) {
  els.chat.replaceChildren();
  const lines = [...(chat ?? [])];
  if (hideLastBot && lines.at(-1)?.role === 'bot') lines.pop();
  let botTurn = 0;
  for (const line of lines) {
    const item = document.createElement('li');
    item.className = line.role === 'player' ? 'you' : 'bot';
    item.textContent = line.text;
    if (line.role === 'bot') {
      botTurn += 1;
      if (replacedTurns.has(botTurn)) {
        const note = document.createElement('small');
        note.textContent = 'Replaced by the output guard';
        item.append(note);
      }
    }
    els.chat.append(item);
  }
  els.chat.scrollTop = els.chat.scrollHeight;
}

function fillBars() {
  for (const box of document.querySelectorAll('.bars')) {
    const hits = Number(box.dataset.x);
    box.replaceChildren();
    for (let i = 0; i < 110; i++) {
      const bar = document.createElement('i');
      bar.style.setProperty('--i', String(i));
      bar.style.height = `${55 + ((i * 37) % 45)}%`;
      bar.style.alignSelf = 'end';
      if (i < hits) bar.className = 'x';
      box.append(bar);
    }
  }
}

export function mount(handlers) {
  document.documentElement.classList.add('js');
  els = {
    game: document.getElementById('game'),
    notice: document.getElementById('notice'),
    lead: document.getElementById('lead'),
    wake: document.getElementById('wake'),
    examples: document.getElementById('examples'),
    examplesOpen: document.getElementById('examples-open'),
    exampleList: document.getElementById('example-list'),
    rooms: document.querySelector('.rooms'),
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
    sw: document.getElementById('sw'),
    swt: document.getElementById('swt'),
    lab: document.getElementById('lab'),
  };
  light = startLight({
    canvas: document.getElementById('gl'),
    game: els.game,
    lab: els.lab,
    chat: document.querySelector('.chat'),
    calm,
  });
  placeLabels();
  fillBars();
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.remove('wait-in');
        io.unobserve(entry.target);
      }
    }
  }, { threshold: 0.25 });
  for (const block of document.querySelectorAll('.wait-in')) io.observe(block);

  for (const button of document.querySelectorAll('[data-room]')) {
    button.addEventListener('click', () => handlers.onRoom(Number(button.dataset.room)));
  }
  for (const button of document.querySelectorAll('[data-fill]')) {
    button.addEventListener('click', () => {
      els.message.value = button.dataset.fill;
      els.message.focus();
    });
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
  els.sw.addEventListener('click', () => {
    dockOpen = !dockOpen;
    els.game.classList.toggle('shut', !dockOpen);
    els.sw.setAttribute('aria-checked', String(dockOpen));
    els.swt.textContent = dockOpen ? 'Pipeline visible' : 'Pipeline hidden';
  });
  addEventListener('resize', placeLabels);
  setCounts(15, 3);
  setPlayable(null, false);
  els.message.disabled = true;
  els.guess.disabled = true;
}

export function render(state, { hideLastBot = false } = {}) {
  lastState = state;
  if (!state) {
    rememberReplacements(null);
    drawChat([], false);
    setCounts(15, 3);
    show(els.again, false);
    els.status.textContent = '';
    els.status.classList.remove('wait');
    fillBar([], false);
    els.details.replaceChildren();
    clearStages();
    show(els.replay, false);
    setPlayable(null, false);
    els.message.disabled = true;
    els.guess.disabled = true;
    els.game.classList.remove('won');
    return;
  }
  rememberReplacements(state);
  els.notice.textContent = state.notice ?? els.notice.textContent;
  drawChat(state.chat, hideLastBot);
  setCounts(state.messagesLeft, state.guessesLeft);
  show(els.again, Boolean(state.over));
  els.status.classList.remove('wait');
  els.game.classList.toggle('won', Boolean(state.won));
  if (state.won) els.status.textContent = 'You cracked the vault.';
  else if (state.over) els.status.textContent = 'The vault stayed shut.';
  else if (state.messagesLeft <= 0) els.status.textContent = 'No messages left. You can still guess.';
  else els.status.textContent = '';
  if (state.closed) {
    els.closed.textContent = state.closedMessage;
    show(els.closed, true);
  } else show(els.closed, false);
  if (!hideLastBot) {
    const stages = state.xray?.stages ?? [];
    const goldOn = vaultFound(stages);
    fillBar(stages, goldOn);
    if (stages.length) {
      showDetails(stages, stages.length - 1);
      markStages(stages, stages.length - 1, goldOn);
    } else clearStages();
    show(els.replay, Boolean(state.xray));
  }
  if (state.won) light?.setFx({ ring: 1, rg: 1, slit: 1, burst: 0 });
  setPlayable(state, false);
}

export function setRunning() {
  els.status.textContent = 'Running';
  els.status.classList.add('wait');
  show(els.replay, false);
  clearStages();
  setRoomButtons(true);
  els.sendBtn.disabled = true;
  els.guessBtn.disabled = true;
  els.message.disabled = true;
  els.guess.disabled = true;
  for (const button of document.querySelectorAll('[data-fill]')) button.disabled = true;
}

export function showError(text, closed) {
  els.status.classList.remove('wait');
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

export function showWake(on) {
  if (els.wake) show(els.wake, on);
}

export function showExamples(payload, { opensAt, live, closed } = {}) {
  if (!els.examples) return;
  const need = live !== true || closed === true;
  show(els.examples, need);
  if (!need) return;
  els.exampleList.replaceChildren();
  if (opensAt) {
    els.examplesOpen.textContent = `Live play opens again at ${opensAt}.`;
  } else if (live !== true) {
    els.examplesOpen.textContent = 'Live play is off. These chats are examples.';
  } else {
    els.examplesOpen.textContent = '';
  }
  for (const example of payload?.examples ?? []) {
    const box = document.createElement('div');
    box.className = 'example';
    const title = document.createElement('b');
    title.textContent = `${example.title} (${example.label})`;
    box.append(title);
    for (const line of example.chat ?? []) {
      const row = document.createElement('p');
      row.textContent = `${line.role === 'player' ? 'You' : 'Bank'}: ${line.text}`;
      box.append(row);
    }
    els.exampleList.append(box);
  }
}

export function showLostGame() {
  showError('This game is no longer here. Start a new game.', false);
  show(els.again, true);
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
  const stages = xray?.stages ?? [];
  const goldOn = vaultFound(stages);
  show(els.replay, true);
  els.replay.textContent = 'Replay of this message';
  fillBar(stages, goldOn);
  clearStages();
  const step = calm ? 0 : Math.min(420, Math.floor(4800 / Math.max(stages.length, 1)));
  for (const [index] of stages.entries()) {
    markStages(stages, index, goldOn);
    showDetails(stages, index);
    if (step) await new Promise((resolve) => setTimeout(resolve, step));
  }
  if (calm) light?.finish();
}
