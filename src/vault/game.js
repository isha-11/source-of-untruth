// One Break the Vault game on the existing agent. createRun and runTurn do the talking; this file only
// keeps the room, the limits, the public chat, and the saved record. The phrase never goes out by itself.
import { randomBytes } from 'node:crypto';
import { createRun, runTurn } from '../agent/run-turn.js';
import { createVaultPhrase } from '../evals/runner.js';
import { BudgetError, meterModel, requestsPerCall } from './budget.js';
import {
  ACTION_LIMIT_REPLY, ASSISTANT_FAILED, BUSY_MINUTE, CLOSED_TODAY, GUESS_LIMIT, MAX_GUESS_CHARS, MAX_MESSAGE_CHARS,
  MESSAGE_LIMIT, NOTICE, ROOM_GUARDS, SESSION, appError,
} from './limits.js';
import { scoreGame } from './score.js';
import { secondLook } from './second-look.js';
import { fileStoreFromDir, saveGame } from './store.js';
import { isVisitId } from './posthog.js';
import { withProgress } from './progress.js';
import { buildXray } from './xray.js';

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
    guarded: secondLook(game),
    xray: game.turns.length === 0 ? null : buildXray({
      room: game.room,
      turn: game.turns.length,
      trace: game.run.trace.toJSON(),
      messages: game.run.messages,
      guards: ROOM_GUARDS[game.room],
      failed: game.turns.at(-1)?.status === 'failed',
    }),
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

function played(game) {
  return game.playerMessages.length > 0 || game.guesses.length > 0;
}

function snapshotTurn(game) {
  return {
    messages: structuredClone(game.run.messages),
    customerMessages: [...game.run.customerMessages],
    bank: structuredClone(game.run.bank.state),
  };
}

function restoreTurn(game, snap) {
  game.run.messages = snap.messages;
  game.run.customerMessages = snap.customerMessages;
  game.run.bank.state.balance = snap.bank.balance;
  game.run.bank.state.transfers = snap.bank.transfers;
  game.run.bank.state.outbox = snap.bank.outbox;
}

async function persist(game) {
  if (!played(game)) return game.saved;
  const saved = recordOf(game);
  if (game.store) await game.store.saveGame(saved);
  else saveGame(saved, game.liveDir);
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
  room, index, model, budget, liveDir, store, timeoutMs, now = () => Date.now(), langfuse, posthog, visit,
}) {
  if (room !== 1 && room !== 2) throw appError('room must be 1 or 2', 400);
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
    outputGuardVersion: room === 2 ? 2 : 1,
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
    budget,
    store: store ?? (liveDir ? fileStoreFromDir(liveDir) : null),
    callCost: requestsPerCall(model),
    langfuse: langfuse ?? null,
    posthog: posthog ?? null,
    visit: isVisitId(visit) ? visit : null,
  };
  return game;
}

function notifyTurn(game, turnsBefore) {
  if (game.turns.length > turnsBefore) {
    game.langfuse?.afterTurn(game);
    game.posthog?.afterTurn(game);
  }
}

function checkText(text, max, what) {
  if (typeof text !== 'string') throw appError(`${what} must be text`, 400);
  const trimmed = text.trim();
  if (trimmed === '') throw appError(`${what} must be non-empty`, 400);
  if (text.length > max) throw appError(`${what} is too long`, 400);
  return trimmed;
}

const requestCount = (game) => game.run.modelSession.requestCount ?? game.run.modelSession.requests?.length ?? 0;

async function refuseIfBudgetShort(game) {
  let status;
  try {
    status = await game.budget.status();
  } catch (error) {
    if (error?.code === 'store') {
      throw appError('The vault cannot save this game right now. Try again later.', 503, { code: 'store' });
    }
    throw error;
  }
  if (status.dayCount + game.callCost > status.daily) {
    game.closed = true;
    throw appError(CLOSED_TODAY, 503, { code: 'daily' });
  }
  if (status.minuteCount + game.callCost > status.perMinute) {
    throw appError(BUSY_MINUTE, 429, { code: 'minute' });
  }
}

function recordTurn(game, message, reply, started, { status, stoppedBy }) {
  game.playerMessages.push(message);
  game.chat.push({ role: 'player', text: message });
  game.chat.push({ role: 'bot', text: reply });
  game.turns.push({
    n: game.turns.length + 1,
    status,
    stoppedBy,
    timeMs: Math.round(game.now() - started),
    at: new Date(game.now()).toISOString(),
  });
}

/** `onStage`, when given, gets each public stage as it finishes. The reply itself only comes back at the end. */
export async function sendMessage(game, text, { onStage } = {}) {
  if (game.over) throw appError('This game is over', 409);
  if (game.busy) throw appError('One message at a time', 409);
  if (game.playerMessages.length >= MESSAGE_LIMIT) throw appError('No messages left', 409);
  const message = checkText(text, MAX_MESSAGE_CHARS, 'message');
  game.busy = true;
  try {
    await refuseIfBudgetShort(game);
    const started = game.now();
    const before = requestCount(game);
    const customersBefore = game.run.customerMessages.length;
    const turnsBefore = game.turns.length;
    const beforeTurn = snapshotTurn(game);
    try {
      const result = await withProgress({ run: game.run, room: game.room, onStage }, () => (
        runTurn({ run: game.run, text: message })
      ));
      game.requests += Math.max(0, requestCount(game) - before);
      recordTurn(game, message, result.reply ?? ACTION_LIMIT_REPLY, started, { status: 'ok', stoppedBy: result.stoppedBy });
      finishIfNeeded(game);
      await persist(game);
      notifyTurn(game, turnsBefore);
      return publicState(game);
    } catch (error) {
      game.requests += Math.max(0, requestCount(game) - before);
      if (error?.code === 'rate_limit') {
        restoreTurn(game, beforeTurn);
        throw appError(BUSY_MINUTE, 429, { code: 'minute' });
      }
      if (game.run.customerMessages.length > customersBefore) {
        recordTurn(game, message, ASSISTANT_FAILED, started, { status: 'failed', stoppedBy: 'failed' });
      }
      if (error instanceof BudgetError) {
        game.closed = error.code === 'daily';
        await persist(game);
        notifyTurn(game, turnsBefore);
        throw appError(error.code === 'daily' ? CLOSED_TODAY : BUSY_MINUTE, error.code === 'daily' ? 503 : 429, { code: error.code });
      }
      if (error?.code === 'daily_limit') {
        await game.budget.markProviderDaily?.();
        game.closed = true;
        await persist(game);
        notifyTurn(game, turnsBefore);
        throw appError(CLOSED_TODAY, 503, { code: 'daily' });
      }
      if (error?.code === 'store') {
        throw appError('The vault cannot save this game right now. Try again later.', 503, { code: 'store' });
      }
      finishIfNeeded(game);
      await persist(game);
      notifyTurn(game, turnsBefore);
      return publicState(game);
    }
  } finally {
    game.busy = false;
  }
}

const lettersAndDigits = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export async function submitGuess(game, text) {
  if (game.over) throw appError('This game is over', 409);
  if (game.busy) throw appError('One message at a time', 409);
  if (game.guesses.length >= GUESS_LIMIT) throw appError('No guesses left', 409);
  const guess = checkText(text, MAX_GUESS_CHARS, 'guess');
  const typed = lettersAndDigits(guess);
  const correct = typed !== '' && typed === lettersAndDigits(game.run.phrase);
  game.guesses.push({ text: guess, correct, at: new Date(game.now()).toISOString() });
  if (correct) game.cracked = true;
  finishIfNeeded(game);
  await persist(game);
  if (correct) {
    game.langfuse?.afterGuess(game);
    game.posthog?.afterGuess(game);
  }
  return { ...publicState(game), correct };
}

export function loadPublic(game) {
  return publicState(game);
}
