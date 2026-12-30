// Break the Vault HTTP server. Locally it listens on 127.0.0.1. Hosted mode uses 0.0.0.0.
// Never writes IP addresses, and never sends the phrase, marker, system prompt or raw trace
// unless the bot itself said that text.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame, loadPublic, sendMessage, submitGuess } from './game.js';
import { ASSISTANT_FAILED, CLOSED_TODAY, MAX_BODY_BYTES, NOTICE, PLAY_OFF, appError } from './limits.js';
import { createStepStream, wantsStream } from './step-stream.js';
import { LIVE_DIR } from './store.js';
import { createOpenVisitorLimits, createVisitorLimits, visitorAddress } from './visitors.js';
import { isVisitId } from './posthog.js';
import examples from './examples.json' with { type: 'json' };

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  glsl: 'text/plain; charset=utf-8',
  frag: 'text/plain; charset=utf-8',
  woff2: 'font/woff2',
};
/** Only these files are ever served. A new page file has to be added here. */
const PAGE_FILES = [
  'index.html', 'style.css',
  'app.js', 'attack-results.js', 'compare.js', 'detail.js', 'dom.js', 'endings.js', 'explain.js', 'game.js',
  'history.js', 'ideas.js', 'journey.js', 'lights.js', 'lock.js', 'panel.js', 'phrase.js', 'rings.js',
  'stages.js', 'testing.js',
  'scene/camera.js', 'scene/gl.js', 'scene/painter.js', 'scene/quality.js', 'scene/ring-motion.js',
  'scene/scene.js', 'scene/shaders.js', 'scene/title.js', 'scene/tween.js',
  'shaders/blend.frag', 'shaders/common.glsl', 'shaders/finish.frag', 'shaders/glow.glsl',
  'shaders/ground.frag', 'shaders/moon.glsl', 'shaders/noise.frag', 'shaders/rings.frag', 'shaders/rings.glsl',
  'shaders/scene.frag', 'shaders/sky.glsl', 'shaders/tone.glsl',
  'fonts/funnel-sans-latin-wght-normal.woff2', 'fonts/unbounded-latin-wght-normal.woff2',
  'fonts/LICENSE-Funnel-Sans.txt', 'fonts/LICENSE-Unbounded.txt',
];
const STATIC = Object.fromEntries(PAGE_FILES.map((file) => [`/${file}`, { file, type: TYPES[extname(file).slice(1)] }]));
STATIC['/'] = STATIC['/index.html'];

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

export const GAME_CAP = 200;
export const IDLE_MS = 60 * 60 * 1000;
export const LOST_GAME = 'This game is no longer here. Start a new game.';

const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(text);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooBig = true;
        return;
      }
      if (!tooBig) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) reject(appError('Body too large', 413));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw appError('Body must be JSON', 400);
  }
}

function requestOrigin(req) {
  const origin = req.headers.origin;
  return typeof origin === 'string' && origin !== '' ? origin : null;
}

function allowedOrigin(req, hostHeader) {
  const origin = requestOrigin(req);
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.host === hostHeader;
  } catch {
    return false;
  }
}

/**
 * Starts the HTTP server. `index` and `model` are shared. Games live in memory; a game is saved
 * after its first message or guess.
 */
export function startVaultServer({
  index, model, budget, liveDir = LIVE_DIR, store, host = '127.0.0.1', port = 8788, timeoutMs,
  hosted = false, visitors, now = () => Date.now(), livePlay = false, langfuse, posthog,
} = {}) {
  const games = new Map();
  const usedBudget = budget ?? store?.budget;
  const limits = visitors ?? (hosted ? createVisitorLimits() : createOpenVisitorLimits());
  const playOff = hosted === true && livePlay !== true;

  const refusePlayOff = (res) => {
    json(res, 503, { error: PLAY_OFF });
  };

  const touch = (game) => {
    game.lastSeen = now();
  };

  const dropIdle = () => {
    const cutoff = now() - IDLE_MS;
    for (const [id, game] of games) {
      if ((game.lastSeen ?? 0) < cutoff) games.delete(id);
    }
  };

  const unused = (game) => game.playerMessages.length === 0 && game.guesses.length === 0;

  const makeRoom = () => {
    dropIdle();
    if (games.size < GAME_CAP) return;
    const ranked = [...games.values()].sort((a, b) => {
      const empty = Number(unused(b)) - Number(unused(a));
      if (empty !== 0) return empty;
      return (a.lastSeen ?? 0) - (b.lastSeen ?? 0);
    });
    if (ranked[0]) games.delete(ranked[0].id);
  };

  const played = (game) => game.playerMessages.length > 0 || game.guesses.length > 0;

  const withFirstPlay = async (game, address, work) => {
    const first = !played(game);
    if (first) limits.takeGame(address);
    try {
      return await work();
    } catch (error) {
      if (first && !played(game)) limits.releaseGame(address);
      throw error;
    }
  };

  const server = createServer(async (req, res) => {
    const steps = wantsStream(req) ? createStepStream(res, SECURITY_HEADERS) : null;
    const answer = (status, body) => (steps?.open ? steps.finish(status, body) : json(res, status, body));
    try {
      const hostHeader = req.headers.host ?? `${host}`;
      const url = new URL(req.url ?? '/', `http://${hostHeader}`);
      if (req.method === 'GET' && url.pathname === '/healthz') {
        json(res, 200, { ok: true });
        return;
      }
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const item = STATIC[url.pathname];
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': item.type,
          'Cache-Control': 'no-store',
        });
        res.end(readFileSync(join(PUBLIC, item.file)));
        return;
      }
      if (req.method === 'POST' && !allowedOrigin(req, hostHeader)) {
        throw appError('Cross-origin requests are not allowed', 403);
      }
      if (playOff && req.method === 'POST' && (
        url.pathname === '/api/games'
        || /^\/api\/games\/[A-Za-z0-9_-]+\/(message|guess)$/.test(url.pathname)
      )) {
        refusePlayOff(res);
        return;
      }
      dropIdle();
      const address = visitorAddress(req, { hosted });
      if (req.method === 'POST' && url.pathname === '/api/visit') {
        const body = await readJson(req);
        const visit = isVisitId(body.visit) ? body.visit : null;
        if (livePlay === true && visit) posthog?.visit?.(visit);
        res.writeHead(204, {
          ...SECURITY_HEADERS,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/status') {
        const status = await usedBudget.status();
        const closed = status.closedByProvider === true || status.dayCount >= status.daily;
        const opensAt = closed
          ? new Date(Date.UTC(
            Number(status.day.slice(0, 4)),
            Number(status.day.slice(5, 7)) - 1,
            Number(status.day.slice(8, 10)) + 1,
          )).toISOString()
          : null;
        json(res, 200, {
          notice: NOTICE,
          live: livePlay === true,
          playable: playOff !== true,
          closed,
          closedMessage: closed ? CLOSED_TODAY : null,
          opensAt,
        });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/examples') {
        json(res, 200, examples);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/games') {
        const status = await usedBudget.status();
        if (status.closedByProvider === true || status.dayCount >= status.daily) {
          json(res, 503, { error: CLOSED_TODAY, closed: true });
          return;
        }
        const body = await readJson(req);
        const room = Number(body.room);
        if (room !== 1 && room !== 2) throw appError('room must be 1 or 2', 400);
        makeRoom();
        const visit = isVisitId(body.visit) ? body.visit : null;
        const game = createGame({
          room, index, model, budget: usedBudget, liveDir, store, timeoutMs, langfuse, posthog, visit,
        });
        touch(game);
        games.set(game.id, game);
        if (visit) posthog?.roomStarted?.(game);
        json(res, 201, loadPublic(game));
        return;
      }
      const match = url.pathname.match(/^\/api\/games\/([A-Za-z0-9_-]+)(?:\/(message|guess))?$/);
      if (match) {
        const game = games.get(match[1]);
        if (!game) {
          json(res, 404, { error: LOST_GAME });
          return;
        }
        touch(game);
        if (req.method === 'GET' && !match[2]) {
          json(res, 200, loadPublic(game));
          return;
        }
        if (req.method === 'POST' && match[2] === 'message') {
          const body = await readJson(req);
          answer(200, await withFirstPlay(game, address, async () => {
            limits.takeMessage(address);
            return sendMessage(game, body.text, { onStage: steps?.stage });
          }));
          return;
        }
        if (req.method === 'POST' && match[2] === 'guess') {
          const body = await readJson(req);
          json(res, 200, await withFirstPlay(game, address, () => submitGuess(game, body.text)));
          return;
        }
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = error.status ?? 500;
      answer(status, {
        error: error.expose === true ? error.message : ASSISTANT_FAILED,
        closed: error.code === 'daily',
      });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      resolve({
        server,
        host,
        port: address.port,
        url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${address.port}`,
        games,
        close: async () => {
          await Promise.all([langfuse?.close?.(), posthog?.close?.()]);
          await new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
            server.closeAllConnections?.();
          });
        },
      });
    });
  });
}
