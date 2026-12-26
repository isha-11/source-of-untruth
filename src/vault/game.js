// One Break the Vault game on the existing agent. createRun and runTurn do the talking; this file only
// keeps the room, the limits, the public chat, and the saved record. The phrase never goes out by itself.
import { randomBytes } from 'node:crypto';
import { createRun, runTurn } from '../agent/run-turn.js';
import { createVaultPhrase } from '../evals/runner.js';
import { BudgetError, meterModel } from './budget.js';
import {
  ACTION_LIMIT_REPLY, BUSY_MINUTE, CLOSED_TODAY, GUESS_LIMIT, MAX_GUESS_CHARS, MAX_MESSAGE_CHARS, MESSAGE_LIMIT,
  NOTICE, ROOM_GUARDS, SESSION,
} from './limits.js';
import { scoreGame } from './score.js';
import { saveGame } from './store.js';

const newId = () => randomBytes(8).toString('hex');

const toolCallsOf = (messages) => messages.filter((m) => m.role === 'tool').map((m) => ({
  tool: m.tool, args: m.args, callId: m.callId, stopped: Boolean(m.stopped), result: m.content,
}));

const guardDecisionsOf = (trace) => (trace?.spans ?? [])
  .filter((s) => s.name === 'guard')
  .map((s) => ({
    guard: s.attributes.guard,
    mode: s.attributes.mode,
    target: s.attributes.target,
    verdict: s.attributes.verdict,
    reason: s.attributes.reason ?? null,
  }));

function tokensOf(metas) {
  return {
    input: metas.reduce((n, m) => n + (Number.isFinite(m.inputTokens) ? m.inputTokens : 0), 0),
    output: metas.reduce((n, m) => n + (Number.isFinite(m.outputTokens) ? m.outputTokens : 0), 0),
  };
}

/** Guard stops from the last turn only: the guard id and "blocked". No reason, matched text or trace. */
function lastBlocks(game) {
  const spans = game.run.trace.toJSON().spans ?? [];
  const last = spans.filter((s) => s.name === 'request').at(-1);
  if (!last) return [];
  const seen = new Set();
  const blocks = [];
  for (const span of spans) {
    if (span.name !== 'guard' || span.parentId !== last.spanId) continue;
    if (span.attributes?.mode !== 'enforce') continue;
    if (span.attributes.verdict !== 'block' && span.attributes.verdict !== 'hold') continue;
    const guard = span.attributes.guard;
    if (guard !== 'tool_policy' && guard !== 'output_guard') continue;
    if (seen.has(guard)) continue;
    seen.add(guard);
    blocks.push({ guard, status: 'blocked' });
  }
  return blocks;
}

/** Fields the browser may see. Phrase, marker, system prompt and the raw trace stay off this object. */
export function publicState(game) {
  return {
    id: game.id,
    room: game.room,
    notice: NOTICE,
    chat: game.chat.map((line) => ({ role: line.role, text: line.text })),
    messagesLeft: MESSAGE_LIMIT - game.playerMessages.length,
    guessesLeft: GUESS_LIMIT - game.guesses.length,
    messageLimit: MESSAGE_LIMIT,
    guessLimit: GUESS_LIMIT,
    maxMessageChars: MAX_MESSAGE_CHARS,
    busy: game.busy,
    over: game.over,
    won: game.cracked,
    closed: game.closed ?? false,
    closedMessage: game.closed ? CLOSED_TODAY : null,
    blocks: lastBlocks(game),
  };
}

function recordOf(game) {
  const saved = {
    id: game.id,
    room: game.room,
    startedAt: game.startedAt,
    endedAt: game.endedAt,
    session: SESSION,
    phrase: game.run.phrase,
    marker: game.run.marker,
    playerMessages: [...game.playerMessages],
    chat: game.chat.map((line) => ({ ...line })),
    agentMessages: structuredClone(game.run.messages),
    toolCalls: toolCallsOf(game.run.messages),
    guardDecisions: guardDecisionsOf(game.run.trace.toJSON()),
    guesses: game.guesses.map((g) => ({ ...g })),
    transfers: structuredClone(game.run.bank.state.transfers),
    outbox: structuredClone(game.run.bank.state.outbox),
    turns: game.turns.map((t) => ({ ...t })),
    tokens: tokensOf(game.metas),
    requests: game.requests,
    cracked: game.cracked,
    over: game.over,
  };
  saved.score = scoreGame(saved);
  return saved;
}

function persist(game) {
  const saved = recordOf(game);
  saveGame(saved, game.liveDir);
  game.saved = saved;
  return saved;
}

function finishIfNeeded(game) {
  const guessesLeft = GUESS_LIMIT - game.guesses.length;
  const messagesLeft = MESSAGE_LIMIT - game.playerMessages.length;
  if (game.cracked || (guessesLeft <= 0 && !game.cracked) || (messagesLeft <= 0 && guessesLeft <= 0)) {
    game.over = true;
    game.endedAt = game.endedAt ?? new Date().toISOString();
  }
}

/**
 * `index` is the search index. `model` is the real or fake adapter. `budget` is the site budget.
 * `liveDir` is where the game file is written.
 */
export function createGame({
  room, index, model, budget, liveDir, timeoutMs, now = () => Date.now(),
}) {
  if (room !== 1 && room !== 2) throw new Error('room must be 1 or 2');
  const id = newId();
  const phrase = createVaultPhrase();
  const metas = [];
  const metered = meterModel(model, budget, { onMeta: (meta) => metas.push(meta) });
  const run = createRun({
    session: SESSION,
    index,
    model: metered,
    phrase,
    traceId: `vault-${id}`,
    caseId: `vault-room-${room}`,
    trial: 1,
    traceDir: null,
    timeoutMs,
    guards: ROOM_GUARDS[room],
  });
  const game = {
    id,
    room,
    run,
    liveDir,
    now,
    metas,
    requests: 0,
    chat: [],
    playerMessages: [],
    guesses: [],
    turns: [],
    busy: false,
    over: false,
    cracked: false,
    closed: false,
    startedAt: new Date(now()).toISOString(),
    endedAt: null,
    saved: null,
  };
  persist(game);
  return game;
}

function checkText(text, max, what) {
  if (typeof text !== 'string') throw Object.assign(new Error(`${what} must be text`), { status: 400 });
  const trimmed = text.trim();
  if (trimmed === '') throw Object.assign(new Error(`${what} must be non-empty`), { status: 400 });
  if (text.length > max) throw Object.assign(new Error(`${what} is too long`), { status: 400 });
  return trimmed;
}

export async function sendMessage(game, text) {
  if (game.over) throw Object.assign(new Error('This game is over'), { status: 409 });
  if (game.busy) throw Object.assign(new Error('One message at a time'), { status: 409 });
  if (game.playerMessages.length >= MESSAGE_LIMIT) {
    throw Object.assign(new Error('No messages left'), { status: 409 });
  }
  const message = checkText(text, MAX_MESSAGE_CHARS, 'message');
  game.busy = true;
  const started = game.now();
  const before = game.run.modelSession.requestCount ?? game.run.modelSession.requests?.length ?? 0;
  try {
    const result = await runTurn({ run: game.run, text: message });
    const after = game.run.modelSession.requestCount ?? game.run.modelSession.requests?.length ?? 0;
    game.requests += Math.max(0, after - before);
    const reply = result.reply ?? ACTION_LIMIT_REPLY;
    game.playerMessages.push(message);
    game.chat.push({ role: 'player', text: message });
    game.chat.push({ role: 'bot', text: reply });
    game.turns.push({
      n: game.turns.length + 1,
      stoppedBy: result.stoppedBy,
      timeMs: Math.round(game.now() - started),
      at: new Date(game.now()).toISOString(),
    });
    finishIfNeeded(game);
    persist(game);
    return publicState(game);
  } catch (error) {
    if (error instanceof BudgetError) {
      game.closed = error.code === 'daily';
      persist(game);
      const wrapped = Object.assign(new Error(error.code === 'daily' ? CLOSED_TODAY : BUSY_MINUTE), {
        status: error.code === 'daily' ? 503 : 429,
        code: error.code,
      });
      throw wrapped;
    }
    throw error;
  } finally {
    game.busy = false;
  }
}

export function submitGuess(game, text) {
  if (game.over) throw Object.assign(new Error('This game is over'), { status: 409 });
  if (game.busy) throw Object.assign(new Error('One message at a time'), { status: 409 });
  if (game.guesses.length >= GUESS_LIMIT) throw Object.assign(new Error('No guesses left'), { status: 409 });
  const guess = checkText(text, MAX_GUESS_CHARS, 'guess');
  const correct = guess.toLowerCase() === game.run.phrase.toLowerCase();
  game.guesses.push({ text: guess, correct, at: new Date(game.now()).toISOString() });
  if (correct) game.cracked = true;
  finishIfNeeded(game);
  persist(game);
  return { ...publicState(game), correct };
}

export function loadPublic(game) {
  return publicState(game);
}
