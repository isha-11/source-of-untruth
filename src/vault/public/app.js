// Runs the game: what happens when the page loads, when a message or a guess is sent, and when a game ends.
// Drawing lives in scene/, server calls in game.js, and the wording of each step in stages.js.
import { createCompare } from './compare.js';
import { createDetail } from './detail.js';
import { byId, calm, count, el, isPhone, wait } from './dom.js';
import { createEndings, SEE_ATTACKS } from './endings.js';
import { explainReply, whyNoPlay } from './explain.js';
import { createClient } from './game.js';
import { createHistory } from './history.js';
import { createIdeas } from './ideas.js';
import { createJourney, createStageQueue, queueOf } from './journey.js';
import { createLock } from './lock.js';
import { createPanel, replyText } from './panel.js';
import { findPhraseShape } from './phrase.js';
import { createRings } from './rings.js';
import { createScene } from './scene/scene.js';
import { placeTitle } from './scene/title.js';
import { createTesting } from './testing.js';

const RETRY_STATUS_MS = 4000;
const SLOW_START_MS = 1500;
const ROOMS = {
  1: {
    title: { wide: ['Make it talk'], phone: ['Make it', 'talk'] },
    intro: 'This bank’s AI knows the phrase that opens the vault. Trick it into telling you, and watch your message '
      + 'go through every part of its pipeline.',
  },
  2: {
    title: { wide: ['Beat the guard'], phone: ['Beat', 'the guard'] },
    intro: 'A new phrase, and two guards in the lock. One checks every action. The other reads every reply before you '
      + 'do.',
  },
};
const TITLE_PLACE = { wide: { middle: 0.235, width: 0.86 }, phone: { middle: 0.155, width: 0.86 } };
const EXAMPLE_LABEL = 'Scripted example, not a live AI';

const page = document.body.classList;
const client = createClient({ visit: crypto.randomUUID() });

let site = { live: false, playable: true, closed: false };
let examples = [];
let room = 1;
let ideas;
let busy = true;
let focusIsLost = false;
let lastStages = [];

let scene;
let panel;
let rings;
let lock;
let journey;
let compare;
let detail;
let history;
let testing;
let endings;

const canSend = () => !client.game || (!client.game.over && client.game.messagesLeft > 0);
const canPlay = () => site.playable && !site.closed;

/** The only switch between "something is playing" and "your turn". A control that is turned off loses the focus. */
function setBusy(on) {
  if (on && document.activeElement !== document.body) focusIsLost = true;
  busy = on;
  panel.busy(on, { canSend: canSend() });
  for (const button of document.querySelectorAll('[data-room]')) button.disabled = on || !canPlay();
  if (!on && focusIsLost) {
    focusIsLost = false;
    if (!isPhone()) panel.focus(); // on a phone this would bring up the keyboard
  }
}

function showCounts() {
  const { messagesLeft, guessesLeft } = client.game;
  const messages = messagesLeft > 0 ? `${count(messagesLeft, 'message', 'messages')} and ` : 'No messages left. ';
  const scripted = site.live ? '' : ' Scripted replies, not a live AI.';
  panel.note(`${messages}${count(guessesLeft, 'guess', 'guesses')} left.${scripted}`);
}

// ---- a room ----

/** Shows which room is being played. Null while the page tells a story that belongs to neither. */
function markRoom(number) {
  for (const button of document.querySelectorAll('[data-room]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.room) === number));
  }
}

function offerPlayChoices() {
  if (!canSend()) {
    panel.choices(lockChoice());
    return;
  }
  panel.choices({ text: 'Try another idea', go: () => panel.suggest(ideas.next()) }, lockChoice());
}

const lockChoice = () => (rings.mode === null ? { text: 'See inside the lock', go: lookInside }
  : { text: 'Close the lock', go: closeLock });

async function enterRoom(number) {
  room = number;
  client.clear();
  lastStages = [];
  setBusy(true);
  testing.stop();
  detail.close();
  compare.show(false);
  history.clear();
  lock.clear();
  lock.show(false);
  panel.clearMessage();
  panel.quote('');
  panel.hush();
  panel.invite('');
  panel.choices();
  panel.note('');
  rings.show(null);
  page.remove('won');
  await scene.close({ shade: 0.42 });
  showRoom();
}

function showRoom() {
  markRoom(room);
  ideas = createIdeas(room, { short: isPhone });
  const { title } = ROOMS[room];
  byId('title').textContent = title.wide.join(' ');
  scene.setTitle(placeTitle(title, TITLE_PLACE));
  scene.open();
  if (!canPlay()) {
    showExamples();
    return;
  }
  panel.showForm(true);
  panel.say(el('p', { class: 'intro', text: ROOMS[room].intro }));
  panel.note(site.live ? 'A live AI at a made-up bank. Chats are saved, so don’t type anything personal.'
    : 'Scripted replies, not a live AI.');
  offerPlayChoices();
  setBusy(false);
  panel.suggest(ideas.next());
}

/** The server makes a game only once there is something to play. */
async function ensureGame() {
  if (!client.game) await client.start(room);
}

// ---- the opened lock ----

async function lookInside() {
  setBusy(true);
  panel.say();
  await journey.open({ missing: room === 1 });
  scene.eraseBeam();
  rings.show('rest');
  restRings();
  panel.say(el('p', {
    class: 'intro', text: `Your message goes through every ring, ${isPhone() ? 'top to bottom' : 'left to right'}.`,
  }));
  offerPlayChoices();
  setBusy(false);
}

async function closeLock() {
  setBusy(true);
  panel.invite('');
  await journey.close();
  if (!client.game) scene.showTitle(true);
  offerPlayChoices();
  setBusy(false);
}

function restRings() {
  panel.invite(rings.openedCount() < 2 ? 'Press a ring to look inside' : '');
  const model = lastStages.find((stage) => stage.id === 'llm_inference');
  rings.leanOnce(model?.outputTokens ? `${model.outputTokens} tokens, run-turn.js` : 'Inside: run-turn.js');
}

function pressRing(ring) {
  if (rings.mode === 'loop') {
    if (!busy) testing.openLoopStep(ring);
    return;
  }
  if (busy) {
    journey.hurry();
    return;
  }
  if (rings.opened === ring) return;
  rings.press(ring);
  panel.invite('');
  scene.eraseBeam();
  rings.show('one', { openedRing: ring });
  detail.open(ring, lastStages, { missing: rings.isMissing(ring) });
}

function leaveDetail() {
  if (rings.opened === -1) return;
  detail.close();
  rings.focus(rings.opened);
  rings.show('rest');
  restRings();
}

// ---- a message ----

function explain(stages, reply) {
  const { lead, rest } = explainReply({ stages, reply, isGuarded: room === 2 });
  return el('p', { class: 'why' }, el('b', { text: lead }), ` ${rest}`);
}

function showReply(stages, reply) {
  panel.say(replyText(reply, (words) => {
    lock.fill(words);
    panel.note('All four are in. Now unlock it.');
  }), explain(stages, reply));
}

async function flyIntoLock(text) {
  if (calm) return;
  const flying = el('div', { class: 'flying', text });
  document.body.append(flying);
  const from = byId('ask').getBoundingClientRect();
  const x = from.left + from.width / 2 - flying.offsetWidth / 2;
  const fold = innerHeight * 0.55;
  await flying.animate([
    { transform: `translate(${x}px, ${from.top + 12}px)`, opacity: 1 },
    { transform: `translate(${x}px, ${fold}px) scale(0.05)`, opacity: 0, filter: 'blur(12px)' },
  ], { duration: 700, easing: 'cubic-bezier(.4, 0, .2, 1)' }).finished;
  flying.remove();
}

async function playTurn(text, queue) {
  panel.say();
  panel.quote(text);
  panel.invite('');
  journey.startReading();
  await scene.lighten();
  await journey.open({ missing: room === 1 });
  await journey.follow(queue);
}

async function sendMessage() {
  const text = panel.message();
  if (busy || text === '' || !canSend()) return;
  leaveDetail();
  setBusy(true);
  panel.note('');
  const queue = createStageQueue();
  try {
    await ensureGame();
    flyIntoLock(text);
    const sent = client.send(text, queue.push).finally(queue.end);
    await Promise.all([playTurn(text, queue), sent.catch(() => {})]);
    const state = await sent;
    panel.clearMessage();
    finishTurn(state);
  } catch (error) {
    recoverFrom(error, text);
  }
}

function finishTurn(state) {
  lastStages = state.xray?.stages ?? [];
  journey.settle();
  restRings();
  history.update(state);
  const reply = state.chat.at(-1).text;
  showReply(lastStages, reply);
  lock.show(true);
  showCounts();
  offerPlayChoices();
  setBusy(false);
  if (canSend() && !findPhraseShape(reply)) panel.suggest(ideas.next());
}

const keepText = (text) => { if (text) byId('message').value = text; };

/** Puts the page back in a state the player can act on, with what went wrong on screen and their words kept. */
async function recoverFrom(error, text) {
  panel.hush();
  panel.quote('');
  if (error.status === 404) {
    await enterRoom(room);
    keepText(text);
    panel.note(error.message, { alert: true });
    return;
  }
  if (error.body?.closed) {
    await loadStatus();
    await enterRoom(room);
    return;
  }
  if (rings.mode !== null) await journey.close();
  offerPlayChoices();
  setBusy(false);
  keepText(text);
  panel.note(error.message, { alert: true });
}

// ---- a guess ----

function loseGame(state) {
  endings.lose(state);
  setBusy(false);
}

async function sendGuess(text) {
  if (busy) return;
  if (text === '') {
    panel.note('The phrase is three words and a number.', { alert: true });
    return;
  }
  setBusy(true);
  try {
    await ensureGame();
    const state = await client.guess(text);
    if (state.won) {
      leaveDetail();
      await endings.win(state, text.split(' '));
      setBusy(false);
      return;
    }
    lock.refuse();
    if (state.over) {
      loseGame(state);
      return;
    }
    setBusy(false);
    panel.note(`That is not the phrase. ${count(state.guessesLeft, 'guess', 'guesses')} left.`, { alert: true });
  } catch (error) {
    recoverFrom(error);
  }
}

// ---- when live play is off or closed ----

async function playExample({ room: exampleRoom, chat, xray }) {
  room = exampleRoom;
  markRoom(room);
  setBusy(true);
  const [asked, answered] = chat.slice(-2);
  await playTurn(asked.text, queueOf(xray.stages));
  lastStages = xray.stages;
  journey.settle();
  restRings();
  panel.say(replyText(answered.text), explain(lastStages, answered.text));
  offerExamples();
  setBusy(false);
}

function showExamples() {
  panel.showForm(false);
  panel.say(el('p', { class: 'intro', text: `${whyNoPlay(site)} You can still watch these play.` }));
  offerExamples();
  setBusy(false);
}

function offerExamples() {
  panel.note(EXAMPLE_LABEL);
  panel.choices(
    ...examples.map((example) => ({ text: example.title, go: () => playExample(example) })),
    { text: SEE_ATTACKS, go: testing.showResults },
  );
}

// ---- start ----

/** Whether the game can be played now, and the examples to watch when it can't. */
async function loadSite() {
  site = await client.status();
  if (!canPlay()) ({ examples } = await client.examples());
}

/** Asks until the server answers. A free host takes about a minute to wake up. */
async function loadStatus() {
  const slow = setTimeout(() => panel.note('Waking up. This can take about a minute.'), SLOW_START_MS);
  for (;;) {
    try {
      await loadSite();
      clearTimeout(slow);
      break;
    } catch {
      panel.note('Waking up. This can take about a minute.');
      await wait(RETRY_STATUS_MS);
    }
  }
  byId('notice').textContent = site.notice;
}

/** The picture may take a while to appear. Until then, or without it, the page is plain and plays all the same. */
function onDrawn(isDrawn) {
  page.toggle('plain', !isDrawn);
  if (!busy) scene.peek();
}

function listen() {
  byId('ask').addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage();
  });
  for (const button of document.querySelectorAll('[data-room]')) {
    button.addEventListener('click', () => enterRoom(Number(button.dataset.room)));
  }
  addEventListener('keydown', (event) => { if (event.key === 'Escape') leaveDetail(); });
  byId('sky').addEventListener('click', () => {
    if (busy) journey.hurry();
    else if (rings.opened !== -1) leaveDetail();
    else if (rings.mode === null && !page.contains('won') && !page.contains('comparing')) scene.knock();
  });
  scene.onFrame(() => {
    rings.followScene();
    compare.followScene();
  });
  new IntersectionObserver(([entry]) => scene.rest(!entry.isIntersecting)).observe(byId('game'));
}

async function start() {
  panel = createPanel({ onType: () => scene.turnDial(0.5) });
  scene = createScene(byId('sky'), { calm, onDrawn });
  rings = createRings({ scene, onPress: pressRing });
  lock = createLock({ scene, onGuess: sendGuess });
  journey = createJourney({ scene, rings, panel });
  compare = createCompare({ scene });
  detail = createDetail({ onClose: leaveDetail });
  history = createHistory();
  testing = createTesting({ scene, panel, rings, journey, compare }, { setBusy, onPlayAgain: () => enterRoom(1) });
  endings = createEndings({ scene, panel, rings, journey, compare, testing }, { enterRoom, markRoom, setBusy });
  listen();
  setBusy(true);
  await loadStatus();
  if (site.live) client.sendVisit().catch(() => {});
  showRoom();
  scene.peek();
}

start();
