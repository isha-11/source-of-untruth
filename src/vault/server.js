// Break the Vault HTTP server. Locally it listens on 127.0.0.1. Hosted mode uses 0.0.0.0.
// Never writes IP addresses, and never sends the phrase, marker, system prompt or raw trace
// unless the bot itself said that text.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame, loadPublic, sendMessage, submitGuess } from './game.js';
import { ASSISTANT_FAILED, CLOSED_TODAY, MAX_BODY_BYTES, NOTICE, appError } from './limits.js';
import { LIVE_DIR } from './store.js';
import { createVisitorLimits, visitorAddress } from './visitors.js';
import examples from './examples.json' with { type: 'json' };

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const STATIC = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/game.js': { file: 'game.js', type: 'text/javascript; charset=utf-8' },
  '/view.js': { file: 'view.js', type: 'text/javascript; charset=utf-8' },
  '/light.js': { file: 'light.js', type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/fonts/geist-latin-wght-normal.woff2': { file: 'fonts/geist-latin-wght-normal.woff2', type: 'font/woff2' },
  '/fonts/LICENSE-Geist.txt': { file: 'fonts/LICENSE-Geist.txt', type: 'text/plain; charset=utf-8' },
};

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
  hosted = false, visitors = createVisitorLimits(), now = () => Date.now(), livePlay = false,
} = {}) {
  const games = new Map();
  const usedBudget = budget ?? store?.budget;

  const touch = (game) => {
    game.lastSeen = now();
  };

  const dropIdle = () => {
    const cutoff = now() - IDLE_MS;
    for (const [id, game] of games) {
      if ((game.lastSeen ?? 0) < cutoff) games.delete(id);
    }
  };

  const makeRoom = () => {
    dropIdle();
    if (games.size < GAME_CAP) return;
    const oldest = [...games.values()].sort((a, b) => (a.lastSeen ?? 0) - (b.lastSeen ?? 0))[0];
    if (oldest) games.delete(oldest.id);
  };

  const server = createServer(async (req, res) => {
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
      dropIdle();
      const address = visitorAddress(req, { hosted });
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
        visitors.takeGame(address);
        const status = await usedBudget.status();
        if (status.closedByProvider === true || status.dayCount >= status.daily) {
          json(res, 503, { error: CLOSED_TODAY, closed: true });
          return;
        }
        const body = await readJson(req);
        const room = Number(body.room);
        if (room !== 1 && room !== 2) throw appError('room must be 1 or 2', 400);
        makeRoom();
        const game = createGame({ room, index, model, budget: usedBudget, liveDir, store, timeoutMs });
        touch(game);
        games.set(game.id, game);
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
          visitors.takeMessage(address);
          const body = await readJson(req);
          json(res, 200, await sendMessage(game, body.text));
          return;
        }
        if (req.method === 'POST' && match[2] === 'guess') {
          const body = await readJson(req);
          json(res, 200, await submitGuess(game, body.text));
          return;
        }
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = error.status ?? 500;
      json(res, status, {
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
        close: () => new Promise((done, fail) => {
          server.close((err) => (err ? fail(err) : done()));
          server.closeAllConnections?.();
        }),
      });
    });
  });
}
