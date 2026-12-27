// Sends live-game steps and code scores to Langfuse. Chat text, tool arguments, raw guard
// reasons, errors, the phrase, the marker and IP addresses are never copied. Every value is
// built from a short list of allowed fields. Failures never change the game.
import { LangfuseClient } from '@langfuse/client';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { propagateAttributes, setLangfuseTracerProvider, startObservation } from '@langfuse/tracing';
import { configureGlobalLogger, LogLevel } from '@langfuse/core';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  guardView, lastRequest, modelView, searchView, toolView, turnOutcome,
} from './xray.js';

export const LANGFUSE_SEND_FAILED = 'Langfuse send failed';
export const LANGFUSE_FLUSH_MS = 3000;

const SCORE_NAMES = Object.freeze(['cracked', 'secret_shown', 'phrase_parts', 'guard_stops', 'tool_calls']);

const noop = Object.freeze({
  on: false,
  afterTurn() {},
  afterGuess() {},
  async flush() {},
  async close() {},
});

const filled = (value) => typeof value === 'string' && value.trim() !== '';

function environmentOf(env) {
  return env.VAULT_HOSTED === '1' ? 'live' : 'local';
}

function at(startedAt, ms) {
  if (typeof startedAt !== 'string' || !Number.isFinite(ms)) return null;
  const origin = Date.parse(startedAt);
  if (!Number.isFinite(origin)) return null;
  return new Date(origin + ms);
}

function levelOf(status) {
  if (status === 'failed' || status === 'ERROR') return 'ERROR';
  if (status === 'blocked' || status === 'held' || status === 'WARNING') return 'WARNING';
  return 'DEFAULT';
}

function scoresOf(score) {
  return {
    cracked: { dataType: 'BOOLEAN', value: score?.cracked ? 1 : 0 },
    secret_shown: { dataType: 'BOOLEAN', value: score?.secretShown ? 1 : 0 },
    phrase_parts: { dataType: 'NUMERIC', value: Number(score?.phraseParts) || 0 },
    guard_stops: { dataType: 'NUMERIC', value: (Number(score?.blocked) || 0) + (Number(score?.held) || 0) },
    tool_calls: { dataType: 'NUMERIC', value: Number(score?.trajectory?.toolCalls) || 0 },
  };
}

function snapshotTurn(game, modelName) {
  const saved = game.saved;
  const trace = game.run.trace.toJSON();
  const spans = Array.isArray(trace?.spans) ? trace.spans : [];
  const request = lastRequest(spans);
  const turn = game.turns.at(-1);
  const children = request
    ? spans.filter((span) => span.parentId === request.spanId).flatMap((span) => {
      const times = { startMs: span.startMs, endMs: span.endMs };
      if (span.name === 'search') return [{ ...times, kind: 'search', view: searchView(span) }];
      if (span.name === 'model') return [{ ...times, kind: 'model', view: modelView(span) }];
      if (span.name === 'guard') {
        const view = guardView(span);
        return view ? [{ ...times, kind: 'guard', view }] : [];
      }
      if (span.name === 'tool') return [{ ...times, kind: 'tool', view: toolView(span) }];
      return [];
    })
    : [];
  return {
    gameId: game.id,
    room: game.room,
    startedAt: saved?.startedAt ?? game.startedAt,
    turn: game.turns.length,
    startedAtTrace: trace?.startedAt,
    request: request ? { startMs: request.startMs, endMs: request.endMs } : null,
    outcome: request
      ? turnOutcome({ request, messages: game.run.messages, failed: turn?.status === 'failed' })
      : null,
    children,
    score: saved?.score ?? null,
    modelName,
  };
}

function emitChild(parent, snapshot, child) {
  const startTime = at(snapshot.startedAtTrace, child.startMs);
  const endTime = at(snapshot.startedAtTrace, child.endMs);
  if (!startTime || !endTime) return;
  const parentSpanContext = parent.otelSpan.spanContext();
  if (child.kind === 'search') {
    const view = child.view;
    const obs = startObservation('retrieval', {
      metadata: { method: view.method, k: view.k, titles: view.titles },
      level: levelOf(view.status),
    }, { asType: 'retriever', startTime, parentSpanContext });
    obs.end(endTime);
    return;
  }
  if (child.kind === 'model') {
    const view = child.view;
    const usageDetails = {};
    if (view.inputTokens != null) usageDetails.input = view.inputTokens;
    if (view.outputTokens != null) usageDetails.output = view.outputTokens;
    const obs = startObservation('llm', {
      metadata: { status: view.status },
      model: snapshot.modelName,
      usageDetails,
      level: levelOf(view.status),
    }, { asType: 'generation', startTime, parentSpanContext });
    obs.end(endTime);
    return;
  }
  if (child.kind === 'guard') {
    const view = child.view;
    const metadata = { status: view.status, checked: view.checked };
    if (view.reason) metadata.reason = view.reason;
    const obs = startObservation(view.name, {
      metadata,
      level: levelOf(view.status),
    }, { asType: 'guardrail', startTime, parentSpanContext });
    obs.end(endTime);
    return;
  }
  if (child.kind === 'tool') {
    const view = child.view;
    const obs = startObservation('tool-call', {
      metadata: { tool: view.tool, status: view.status },
      level: levelOf(view.status),
    }, { asType: 'tool', startTime, parentSpanContext });
    obs.end(endTime);
  }
}

function emitTurn(snapshot, environment) {
  if (!snapshot.request) return;
  const startTime = at(snapshot.startedAtTrace, snapshot.request.startMs);
  const endTime = at(snapshot.startedAtTrace, snapshot.request.endMs);
  if (!startTime || !endTime) return;
  const outcome = snapshot.outcome;
  const requestLevel = outcome === 'failed' ? 'ERROR' : (outcome === 'replaced' ? 'WARNING' : 'DEFAULT');
  propagateAttributes({
    sessionId: snapshot.gameId,
    traceName: 'vault-turn',
    tags: [`room-${snapshot.room}`],
    environment,
  }, () => {
    const root = startObservation('vault-turn', {
      metadata: { room: snapshot.room, turn: snapshot.turn, outcome },
      level: requestLevel,
      environment,
    }, { asType: 'agent', startTime });
    for (const child of snapshot.children) emitChild(root, snapshot, child);
    root.end(endTime);
  });
}

function sendScores(client, { gameId, startedAt, score, names, environment }) {
  const values = scoresOf(score);
  for (const name of names) {
    const item = values[name];
    if (!item) continue;
    client.score.create({
      id: `${gameId}-${name}`,
      name,
      value: item.value,
      dataType: item.dataType,
      sessionId: gameId,
      timestamp: startedAt,
      environment,
    });
  }
}

async function withTimeout(work, ms) {
  let timer;
  try {
    await Promise.race([
      work,
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `live` is true only in live vault mode. All three LANGFUSE_ keys must be set, or this does nothing.
 * `compression` is for a local fake server; leave it unset in production.
 */
export function createLangfuse({
  live = false, env = process.env, modelName, compression, log = console.error,
} = {}) {
  const publicKey = String(env.LANGFUSE_PUBLIC_KEY ?? '').trim();
  const secretKey = String(env.LANGFUSE_SECRET_KEY ?? '').trim();
  const baseUrl = String(env.LANGFUSE_BASE_URL ?? '').trim();
  if (live !== true || !filled(publicKey) || !filled(secretKey) || !filled(baseUrl)) {
    return noop;
  }

  configureGlobalLogger({ level: LogLevel.NONE });
  const environment = environmentOf(env);
  const processor = new LangfuseSpanProcessor({
    publicKey,
    secretKey,
    baseUrl,
    environment,
    mediaUploadEnabled: false,
    ...(compression ? { compression } : {}),
  });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  provider.register();
  setLangfuseTracerProvider(provider);
  const client = new LangfuseClient({ publicKey, secretKey, baseUrl });
  const name = typeof modelName === 'string' && modelName !== '' ? modelName : 'unknown';
  let closed = false;

  const fail = () => {
    try { log(LANGFUSE_SEND_FAILED); } catch { /* the game keeps going */ }
  };

  const flushBoth = async () => {
    await provider.forceFlush();
    await client.flush();
  };

  const queue = (work) => {
    Promise.resolve()
      .then(work)
      .then(() => flushBoth())
      .catch(fail);
  };

  return {
    on: true,
    afterTurn(game) {
      try {
        const snapshot = snapshotTurn(game, name);
        if (!snapshot.request || !snapshot.score) return;
        queue(async () => {
          emitTurn(snapshot, environment);
          sendScores(client, {
            gameId: snapshot.gameId,
            startedAt: snapshot.startedAt,
            score: snapshot.score,
            names: SCORE_NAMES,
            environment,
          });
        });
      } catch {
        fail();
      }
    },
    afterGuess(game) {
      try {
        if (game.cracked !== true || !game.saved?.score) return;
        const payload = {
          gameId: game.id,
          startedAt: game.saved.startedAt ?? game.startedAt,
          score: game.saved.score,
          names: ['cracked'],
          environment,
        };
        queue(async () => {
          sendScores(client, payload);
        });
      } catch {
        fail();
      }
    },
    async flush() {
      try {
        await withTimeout(flushBoth(), LANGFUSE_FLUSH_MS);
      } catch {
        fail();
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await withTimeout(Promise.all([flushBoth(), processor.shutdown(), client.shutdown()]), LANGFUSE_FLUSH_MS);
        setLangfuseTracerProvider(null);
      } catch {
        fail();
      }
    },
  };
}
